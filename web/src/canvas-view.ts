import { CANVAS_UNITS, Document, type DocChange, type Stroke } from './document';
import { clampUnit, drawStroke } from './ink';
import { newId } from './ids';
import { Replayer } from './replay';
import { settings } from './settings';
import { Smoother, simplify, split } from './shape';

export interface Pen {
  kind: 'pen' | 'eraser';
  colour: string;
  width: number;
}

export interface ViewOptions {
  getPen: () => Pen;
  /** Called with each line this person finishes (its group id and raw point count), before its parts are added to the document. */
  onFinish: (group: string, rawPoints: number) => void;
  /** Called when a stroke starts or ends. */
  onDrawingChange: () => void;
  /** Called when a replay starts or ends. */
  onReplayChange: () => void;
}

// The paper is solid white, so an eraser stroke is a white stroke: the live preview over the cache
// and the final result in the cache come out identical.
const PAPER = '#ffffff';

// A long line in progress is baked into an offscreen canvas in chunks this long, so each frame
// reshapes only the newest few hundred points instead of the whole stroke.
const LIVE_CHUNK = 300;

/** The box a stroke's points lie in, in canvas units, and the half width that its ink adds around it. */
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  half: number;
}

// Anti-aliasing paints a pixel or two beyond the line itself.
const FRINGE_PX = 3;

/** Two stacked canvases: finished strokes cached on one, only the stroke in progress redrawn on the other. */
export class CanvasView {
  private cache = document.createElement('canvas');
  private live = document.createElement('canvas');
  private cacheCtx = this.cache.getContext('2d')!;
  private liveCtx = this.live.getContext('2d')!;
  private baked = document.createElement('canvas');
  private bakedCtx = this.baked.getContext('2d')!;
  /** Index of the last point already baked into `baked`. */
  private bakedTo = 0;
  private scale = 1;
  private current: Stroke | null = null;
  private smoother = new Smoother();
  private rawLast: [number, number] = [0, 0];
  private activePointer: number | null = null;
  private lastTime = 0;
  private frame = 0;
  private replayer: Replayer;

  private ring = document.createElement('div');

  constructor(private host: HTMLElement, private doc: Document, private opts: ViewOptions) {
    for (const c of [this.cache, this.live]) {
      c.style.position = 'absolute';
      c.style.inset = '0';
      c.style.width = '100%';
      c.style.height = '100%';
      host.appendChild(c);
    }
    this.live.setAttribute('role', 'img');
    this.live.setAttribute('aria-label', 'Drawing canvas');
    this.live.id = 'drawing-canvas';
    this.ring.className = 'eraser-ring';
    this.ring.dataset.testid = 'eraser-ring';
    this.ring.setAttribute('aria-hidden', 'true');
    this.ring.hidden = true;
    host.appendChild(this.ring);
    this.replayer = new Replayer(host, this.live);
    doc.onChange((c) => this.docChanged(c));
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.bindInput();
    // A replay is only worth watching; if the page goes to the background it is finished at once.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.stopReplay();
    });
  }

  get replaying(): boolean {
    return this.replayer.active;
  }

  /** Replays every stroke on the canvas over blank paper. */
  startReplay(): void {
    if (this.current || this.replayer.active) return;
    const strokes = this.doc.strokes;
    const items = strokes.map((stroke, i) => ({
      stroke,
      // Parts of one line follow each other with no wait.
      gapBeforeMs: i > 0 && strokes[i - 1].group === stroke.group ? 0 : undefined,
    }));
    this.replayer.start(
      { items, paintBase: null, onEnd: () => this.opts.onReplayChange() },
      this.cache.width,
      this.scale,
    );
    this.opts.onReplayChange();
  }

  stopReplay(): void {
    this.replayer.stop();
  }

  private resize(): void {
    const rect = this.host.getBoundingClientRect();
    if (rect.width === 0) return;
    const px = Math.round(rect.width * (window.devicePixelRatio || 1));
    if (this.cache.width === px && this.cache.height === px) return;
    for (const c of [this.cache, this.live, this.baked]) {
      c.width = px;
      c.height = px;
    }
    this.bakedTo = 0;
    this.scale = px / CANVAS_UNITS;
    this.redrawAll();
    this.replayer.resize(px, this.scale);
    this.scheduleLive();
  }

  private boxes = new WeakMap<Stroke, Box>();

  private box(s: Stroke): Box {
    let b = this.boxes.get(s);
    if (!b) {
      b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, half: s.width / 2 };
      for (let i = 0; i + 1 < s.points.length; i += 3) {
        b.x0 = Math.min(b.x0, s.points[i]);
        b.x1 = Math.max(b.x1, s.points[i]);
        b.y0 = Math.min(b.y0, s.points[i + 1]);
        b.y1 = Math.max(b.y1, s.points[i + 1]);
      }
      this.boxes.set(s, b);
    }
    return b;
  }

  /** True when the ink of two strokes could share a pixel. */
  private touch(a: Stroke, b: Stroke): boolean {
    const p = this.box(a);
    const q = this.box(b);
    const reach = p.half + q.half + (2 * FRINGE_PX) / this.scale;
    return p.x0 - q.x1 <= reach && q.x0 - p.x1 <= reach && p.y0 - q.y1 <= reach && q.y0 - p.y1 <= reach;
  }

  private docChanged(c: DocChange): void {
    if (c.type === 'add') drawStroke(this.cacheCtx, c.stroke, this.scale);
    else if (c.type === 'merge' && !c.removed.length) this.merged(c.added, c.flipped);
    else this.redrawAll();
  }

  /**
   * Lines that arrive from the database. Where the order of lines matters only if their ink can
   * overlap, so the picture is drawn again only when two lines that overlap swapped places or a
   * new line landed under one it overlaps. Otherwise the picture is already right, or the new
   * lines can be painted straight on, and it comes out the same as a fresh load of the same lines.
   * Only the cache is touched, never the line in progress.
   */
  private merged(added: Stroke[], flipped: Array<[Stroke, Stroke]>): void {
    let again = flipped.some(([a, b]) => this.touch(a, b));
    if (!again && added.length) {
      const fresh = new Set(added);
      const list = this.doc.strokes;
      // Walking down from the top, the lines still to be passed are the ones above the new line.
      const above: Stroke[] = [];
      for (let i = list.length - 1; i >= 0 && !again; i--) {
        const s = list[i];
        if (fresh.has(s)) again = above.some((o) => this.touch(s, o));
        else above.push(s);
      }
    }
    if (again) this.redrawAll();
    else for (const s of added) drawStroke(this.cacheCtx, s, this.scale);
  }

  private redrawAll(): void {
    const ctx = this.cacheCtx;
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, this.cache.width, this.cache.height);
    for (const s of this.doc.strokes) drawStroke(ctx, s, this.scale);
  }

  /** The unbaked end of the stroke in progress, with the newest point where the finger is, unsmoothed. */
  private liveTail(): Stroke {
    const s = this.current!;
    while (s.points.length / 3 - 1 - this.bakedTo >= 2 * LIVE_CHUNK) {
      const chunk = s.points.slice(this.bakedTo * 3, (this.bakedTo + LIVE_CHUNK + 1) * 3);
      drawStroke(this.bakedCtx, { ...s, points: chunk }, this.scale);
      this.bakedTo += LIVE_CHUNK;
    }
    return { ...s, points: this.withRawEnd(s, this.bakedTo) };
  }

  private withRawEnd(s: Stroke, from = 0): number[] {
    const points = s.points.slice(from * 3);
    const n = points.length;
    points[n - 3] = this.rawLast[0];
    points[n - 2] = this.rawLast[1];
    return points;
  }

  private scheduleLive(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.liveCtx.clearRect(0, 0, this.live.width, this.live.height);
      if (this.current) {
        const tail = this.liveTail();
        if (this.bakedTo > 0) this.liveCtx.drawImage(this.baked, 0, 0);
        drawStroke(this.liveCtx, tail, this.scale);
      }
    });
  }

  get drawing(): boolean {
    return this.current !== null;
  }

  private moveRing(e: PointerEvent): void {
    const r = this.live.getBoundingClientRect();
    const d = (this.current!.width / CANVAS_UNITS) * r.width;
    const s = this.ring.style;
    s.width = s.height = `${d}px`;
    s.transform = `translate(${e.clientX - r.left - d / 2}px, ${e.clientY - r.top - d / 2}px)`;
  }

  private addPoint(e: PointerEvent): void {
    const r = this.live.getBoundingClientRect();
    const x = clampUnit(((e.clientX - r.left) / r.width) * CANVAS_UNITS);
    const y = clampUnit(((e.clientY - r.top) / r.height) * CANVAS_UNITS);
    const pts = this.current!.points;
    if (pts.length === 0) this.lastTime = e.timeStamp;
    const dt = Math.min(settings.maxDtMs, Math.max(0, Math.round(e.timeStamp - this.lastTime)));
    // Advance by the rounded value, so rounding errors do not add up over a long stroke.
    this.lastTime += dt;
    this.rawLast = [x, y];
    const [sx, sy] = this.smoother.next(x, y);
    pts.push(sx, sy, dt);
  }

  private bindInput(): void {
    const el = this.live;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.activePointer !== null || e.button > 0) return;
      // Drawing ends a replay at once; the stroke itself is never lost.
      this.stopReplay();
      this.activePointer = e.pointerId;
      el.setPointerCapture(e.pointerId);
      const pen = this.opts.getPen();
      const colour = pen.kind === 'eraser' ? PAPER : pen.colour;
      const id = newId();
      this.smoother = new Smoother();
      this.bakedTo = 0;
      this.bakedCtx.clearRect(0, 0, this.baked.width, this.baked.height);
      this.current = { id, group: id, part: 0, kind: pen.kind, colour, width: pen.width, points: [] };
      this.addPoint(e);
      if (pen.kind === 'eraser') {
        this.moveRing(e);
        this.ring.hidden = false;
      }
      this.scheduleLive();
      this.opts.onDrawingChange();
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.activePointer || !this.current) return;
      e.preventDefault();
      const events = e.getCoalescedEvents?.() ?? [];
      for (const ev of events.length ? events : [e]) this.addPoint(ev);
      if (this.current.kind === 'eraser') this.moveRing(e);
      this.scheduleLive();
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== this.activePointer) return;
      this.finish();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
    for (const t of ['contextmenu', 'selectstart', 'dragstart', 'gesturestart', 'gesturechange']) {
      el.addEventListener(t, (e) => e.preventDefault());
    }
    for (const t of ['touchstart', 'touchmove']) {
      el.addEventListener(t, (e) => e.preventDefault(), { passive: false });
    }
  }

  /** Throws away the line in progress without adding it, for when the drawing is closed under the finger. */
  abort(): void {
    if (!this.current) return;
    this.current = null;
    this.activePointer = null;
    this.ring.hidden = true;
    this.liveCtx.clearRect(0, 0, this.live.width, this.live.height);
    this.opts.onDrawingChange();
  }

  private finish(): void {
    const s = this.current;
    this.current = null;
    this.activePointer = null;
    this.ring.hidden = true;
    if (s) {
      const full = this.withRawEnd(s);
      const parts = split(simplify(full), settings.splitPoints);
      this.opts.onFinish(s.group, full.length / 3);
      parts.forEach((points, part) => {
        this.doc.add({ ...s, id: part === 0 ? s.id : newId(), part, points });
      });
    }
    this.bakedTo = 0;
    this.bakedCtx.clearRect(0, 0, this.baked.width, this.baked.height);
    this.opts.onDrawingChange();
    // Clear the live layer in the same frame the cache gains the stroke, so nothing flickers.
    this.liveCtx.clearRect(0, 0, this.live.width, this.live.height);
  }
}
