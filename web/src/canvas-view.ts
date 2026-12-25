import { Bake } from './bake';
import type { Moment } from './clock';
import { CANVAS_UNITS, Document, type DocChange, type Stroke } from './document';
import { clampUnit, drawStroke } from './ink';
import { newId } from './ids';
import type { LineMessage } from './line-message';
import type { LineHooks } from './line-sender';
import { LiveLines } from './live-lines';
import { latest } from './missed';
import { setInking } from './motion';
import { Replayer, type ReplayItem } from './replay';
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
  /** Called when the person draws, or uses a button that shows the whole drawing. */
  onInterrupt: () => void;
  /** Told about the line under the finger as it grows. */
  line: LineHooks;
  /** Another person's line that is measured, begun at this moment, has just appeared. */
  onAppeared: (began: Moment) => void;
}

// The paper is solid white, so an eraser stroke is a white stroke: the live preview over the cache
// and the final result in the cache come out identical.
const PAPER = '#ffffff';

/** The box a stroke's points lie in, in canvas units, and the half width that its ink adds around it. */
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  half: number;
}

/** How long a line that had no place takes to fade away. */
const FADE_MS = 400;

// Anti-aliasing paints a pixel or two beyond the line itself.
const FRINGE_PX = 3;

/** Parts of one line follow each other with no wait. */
const itemsOf = (strokes: readonly Stroke[]): ReplayItem[] =>
  strokes.map((stroke, i) => ({ stroke, gapBeforeMs: i > 0 && strokes[i - 1].group === stroke.group ? 0 : undefined }));

/**
 * The strokes, by id, of a replay or cover of missed strokes: those shown from the start, those
 * played, and those that arrived since and go on top.
 */
interface Missed {
  under: Set<string>;
  played: Set<string>;
  top: Set<string>;
}

/**
 * Two stacked canvases: finished strokes cached on one, only the stroke in progress redrawn on the
 * other. Other people's lines in progress play on a third one between them.
 */
export class CanvasView {
  private cache = document.createElement('canvas');
  private live = document.createElement('canvas');
  private cacheCtx = this.cache.getContext('2d')!;
  private liveCtx = this.live.getContext('2d')!;
  private bake = new Bake();
  private scale = 1;
  private current: Stroke | null = null;
  private smoother = new Smoother();
  private rawLast: [number, number] = [0, 0];
  private activePointer: number | null = null;
  private lastTime = 0;
  /** When the line began, and the time its newest point carries for the other phones. */
  private startTime = 0;
  private liveTime = 0;
  /** The lines started here, which are never played back to this page. */
  private mine = new Set<string>();
  private lines: LiveLines;
  private frame = 0;
  private replayer: Replayer;
  /** Set while missed strokes are covered or played; null for the replay the button starts. */
  private missed: Missed | null = null;
  /** While set, strokes that arrive stay off a replay, to be played after all. */
  holding = false;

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
    this.lines = new LiveLines(host, this.live, {
      saved: (id) => this.doc.strokes.filter((s) => s.group === id).length,
      canRelease: () => !this.replayer.active,
      appeared: (began) => this.opts.onAppeared(began),
      // The same step that drops the preview paints the saved strokes, so there is no frame with neither.
      release: (id) => this.merged(this.doc.strokes.filter((s) => s.group === id), []),
    });
    // A replay's canvases go under the lines being drawn now.
    this.replayer = new Replayer(host, () => this.lines.element ?? this.live);
    doc.onChange((c) => this.docChanged(c));
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.bindInput();
    // A replay is only worth watching; if the page goes to the background it is finished at once.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.stopReplay();
    });
  }

  /** True while strokes are being played. A cover alone does not count. */
  get replaying(): boolean {
    return this.replayer.playing;
  }

  /** Replays every stroke on the canvas over blank paper. */
  startReplay(): void {
    if (this.current || this.replaying) return;
    this.stopReplay();
    this.replayer.start(
      { items: itemsOf(this.doc.strokes), paintBase: null, onEnd: () => this.replayEnded() },
      this.cache.width,
      this.scale,
    );
    this.opts.onReplayChange();
  }

  /** Shows the drawing without these strokes, until they are played or everything is shown. */
  coverMissed(strokes: Stroke[]): void {
    this.showMissed(strokes, false);
  }

  /** Plays strokes this person missed over the rest of the drawing, after any still to be played. */
  playMissed(strokes: Stroke[]): void {
    const ids = new Set([...(this.missed ? this.replayer.rest : []), ...strokes].map((s) => s.id));
    this.showMissed(
      this.doc.strokes.filter((s) => ids.has(s.id)),
      true,
    );
  }

  private showMissed(strokes: Stroke[], play: boolean): void {
    this.stopReplay();
    if (this.current) return;
    this.resize();
    // A line still held from being watched live would be seen on top of the replay as well.
    const held = strokes.filter((s) => this.lines.has(s.group));
    for (const s of held) this.lines.drop(s.group);
    if (held.length) this.redrawAll();
    const playing = play ? latest(strokes) : [];
    const off = new Set((play ? playing : strokes).map((s) => s.id));
    const missed: Missed = {
      under: new Set(this.doc.strokes.filter((s) => !off.has(s.id)).map((s) => s.id)),
      played: new Set(playing.map((s) => s.id)),
      top: new Set(),
    };
    const paint = (ids: Set<string>) => (ctx: CanvasRenderingContext2D, scale: number) => {
      for (const s of this.doc.strokes) if (ids.has(s.id) && !this.lines.has(s.group)) drawStroke(ctx, s, scale);
    };
    const opts = { paintBase: paint(missed.under), paintTop: paint(missed.top), onEnd: () => this.replayEnded() };
    this.missed = missed;
    if (play) this.replayer.start({ ...opts, items: itemsOf(playing) }, this.cache.width, this.scale);
    else this.replayer.cover(opts, this.cache.width, this.scale);
    this.opts.onReplayChange();
  }

  /** Brings a replay or cover of missed strokes up to date with the drawing. */
  private updateMissed(m: Missed): void {
    const have = new Set(this.doc.strokes.map((s) => s.id));
    // A stroke being played was taken back.
    if ([...m.played].some((id) => !have.has(id))) return this.stopReplay();
    if (!this.holding) for (const id of have) if (!m.played.has(id) && !m.under.has(id)) m.top.add(id);
    this.replayer.repaint();
  }

  private replayEnded(): void {
    this.missed = null;
    this.lines.check();
    this.opts.onReplayChange();
  }

  stopReplay(): void {
    this.replayer.stop();
  }

  /** Ends the replay the button started. One of missed strokes ends by itself if its strokes go. */
  stopFullReplay(): void {
    if (!this.missed) this.stopReplay();
  }

  /** The person wants the drawing as it is. */
  interrupt(): void {
    this.opts.onInterrupt();
    this.stopReplay();
  }

  /** Takes complete lines being played off the top, leaving their saved strokes on the drawing. */
  dropFinishedLines(): void {
    if (this.lines.dropFinished()) this.redrawAll();
  }

  /** A piece of another person's line has arrived. Says whether it is a line being played. */
  playLine(m: LineMessage): boolean {
    // Mine, or already on the drawing as a saved line: nothing to play.
    if (this.mine.has(m.id) || (!this.lines.has(m.id) && this.doc.strokes.some((s) => s.group === m.id))) return false;
    this.lines.receive(m);
    return this.lines.has(m.id);
  }

  /** A line was taken back, whether or not any of it was saved. */
  dropLine(group: string): void {
    this.lines.drop(group);
  }

  clearLines(): void {
    this.lines.clear();
  }

  private resize(): void {
    const rect = this.host.getBoundingClientRect();
    if (rect.width === 0) return;
    const px = Math.round(rect.width * (window.devicePixelRatio || 1));
    if (this.cache.width === px && this.cache.height === px) return;
    for (const c of [this.cache, this.live]) {
      c.width = px;
      c.height = px;
    }
    this.bake.reset();
    this.scale = px / CANVAS_UNITS;
    this.redrawAll();
    this.lines.resize(px, this.scale);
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
    if (c.type !== 'add') this.lines.check();
    if (this.missed) this.updateMissed(this.missed);
  }

  /**
   * Lines that arrive from the database. Where the order of lines matters only if their ink can
   * overlap, so the picture is drawn again only when two lines that overlap swapped places or a
   * new line landed under one it overlaps. Otherwise the picture is already right, or the new
   * lines can be painted straight on, and it comes out the same as a fresh load of the same lines.
   * Only the cache is touched, never the line in progress. A line still being played stays off it.
   */
  private merged(added: Stroke[], flipped: Array<[Stroke, Stroke]>): void {
    added = added.filter((s) => !this.lines.has(s.group));
    let again = flipped.some(([a, b]) => !this.lines.has(a.group) && !this.lines.has(b.group) && this.touch(a, b));
    if (!again && added.length) {
      const fresh = new Set(added);
      const list = this.doc.strokes;
      // Walking down from the top, the lines still to be passed are the ones above the new line.
      const above: Stroke[] = [];
      for (let i = list.length - 1; i >= 0 && !again; i--) {
        const s = list[i];
        if (fresh.has(s)) again = above.some((o) => this.touch(s, o));
        else if (!this.lines.has(s.group)) above.push(s);
      }
    }
    if (again) this.redrawAll();
    else for (const s of added) drawStroke(this.cacheCtx, s, this.scale);
  }

  private redrawAll(): void {
    const ctx = this.cacheCtx;
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, this.cache.width, this.cache.height);
    for (const s of this.doc.strokes) if (!this.lines.has(s.group)) drawStroke(ctx, s, this.scale);
  }

  /** The stroke's points with the newest one where the finger is, unsmoothed. */
  private withRawEnd(s: Stroke): number[] {
    const points = s.points.slice();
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
        const s = this.current;
        this.bake.paint(this.liveCtx, s, s.points.length / 3 - 1, [...this.rawLast, 0], this.scale);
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
    if (pts.length === 0) {
      this.lastTime = this.startTime = e.timeStamp;
      this.liveTime = 0;
    }
    const dt = Math.min(settings.maxDtMs, Math.max(0, Math.round(e.timeStamp - this.lastTime)));
    // Advance by the rounded value, so rounding errors do not add up over a long stroke.
    this.lastTime += dt;
    this.rawLast = [x, y];
    const [sx, sy] = this.smoother.next(x, y);
    pts.push(sx, sy, dt);
    // Not capped like the stored time, so a long pause stays as long on the other phone.
    this.liveTime = Math.max(this.liveTime, Math.round(e.timeStamp - this.startTime));
    this.opts.line.point(sx, sy, this.liveTime);
  }

  private bindInput(): void {
    const el = this.live;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.activePointer !== null || e.button > 0) return;
      // Nothing is left moving when the finger's place on the paper is measured.
      setInking(true);
      // Drawing ends a replay at once; the stroke itself is never lost.
      this.interrupt();
      this.activePointer = e.pointerId;
      el.setPointerCapture(e.pointerId);
      const pen = this.opts.getPen();
      const colour = pen.kind === 'eraser' ? PAPER : pen.colour;
      const id = newId();
      this.smoother = new Smoother();
      this.bake.reset();
      this.current = { id, group: id, part: 0, kind: pen.kind, colour, width: pen.width, points: [] };
      this.mine.add(id);
      this.opts.line.start(this.current);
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

  /**
   * Takes lines away that had no place: these finished ones and the one under the finger. They
   * fade from a layer of their own, unless less motion is asked for. The finger does nothing more
   * until it lifts. An eraser is painted white there, so what it rubbed out comes back gradually.
   */
  refuseLines(groups: string[]): void {
    const gone = this.doc.strokes.filter((s) => groups.includes(s.group));
    if (this.current) gone.push({ ...this.current, points: this.withRawEnd(this.current) });
    if (!gone.length) return;
    this.stopReplay();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) this.fade(gone);
    this.abort();
    for (const g of groups) this.doc.removeGroup(g);
  }

  private fade(strokes: Stroke[]): void {
    const c = document.createElement('canvas');
    c.width = c.height = this.cache.width;
    c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    c.setAttribute('aria-hidden', 'true');
    c.dataset.testid = 'fading-lines';
    for (const s of strokes) drawStroke(c.getContext('2d')!, s, this.scale);
    this.host.appendChild(c);
    c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, fill: 'forwards' }).onfinish = () => c.remove();
  }

  /** Throws away the line in progress without adding it, for when the drawing is closed under the finger. */
  abort(): void {
    if (!this.current) return;
    this.current = null;
    this.activePointer = null;
    this.ring.hidden = true;
    this.liveCtx.clearRect(0, 0, this.live.width, this.live.height);
    this.opts.line.abort();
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
      // Sent before the save, which is what the other phones wait for.
      this.opts.line.end(...this.rawLast, parts.length);
      this.opts.onFinish(s.group, full.length / 3);
      parts.forEach((points, part) => {
        this.doc.add({ ...s, id: part === 0 ? s.id : newId(), part, points });
      });
    }
    this.bake.reset();
    this.opts.onDrawingChange();
    // Clear the live layer in the same frame the cache gains the stroke, so nothing flickers.
    this.liveCtx.clearRect(0, 0, this.live.width, this.live.height);
  }
}
