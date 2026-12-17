import { CANVAS_UNITS, Document, type Stroke } from './document';
import { clampUnit, drawStroke } from './ink';
import { newId } from './ids';

export interface Pen {
  kind: 'pen' | 'eraser';
  colour: string;
  width: number;
}

export interface ViewOptions {
  getPen: () => Pen;
  /** Called with each stroke this person finishes, after it is added to the document. */
  onFinish: (stroke: Stroke) => void;
  /** Called when a stroke starts or ends. */
  onDrawingChange: () => void;
}

// The paper is solid white, so an eraser stroke is a white stroke: the live preview over the cache
// and the final result in the cache come out identical.
const PAPER = '#ffffff';

/** Two stacked canvases: finished strokes cached on one, only the stroke in progress redrawn on the other. */
export class CanvasView {
  private cache = document.createElement('canvas');
  private live = document.createElement('canvas');
  private cacheCtx = this.cache.getContext('2d')!;
  private liveCtx = this.live.getContext('2d')!;
  private scale = 1;
  private current: Stroke | null = null;
  private activePointer: number | null = null;
  private lastTime = 0;
  private frame = 0;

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
    doc.onChange((c) => {
      if (c.type === 'add') drawStroke(this.cacheCtx, c.stroke, this.scale);
      else this.redrawAll();
    });
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.bindInput();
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
    this.scale = px / CANVAS_UNITS;
    this.redrawAll();
    this.scheduleLive();
  }

  private redrawAll(): void {
    const ctx = this.cacheCtx;
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, this.cache.width, this.cache.height);
    for (const s of this.doc.strokes) drawStroke(ctx, s, this.scale);
  }

  private scheduleLive(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.liveCtx.clearRect(0, 0, this.live.width, this.live.height);
      if (this.current) drawStroke(this.liveCtx, this.current, this.scale);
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

  private toPoint(e: PointerEvent): [number, number, number] {
    const r = this.live.getBoundingClientRect();
    const x = clampUnit(((e.clientX - r.left) / r.width) * CANVAS_UNITS);
    const y = clampUnit(((e.clientY - r.top) / r.height) * CANVAS_UNITS);
    if (this.current!.points.length === 0) this.lastTime = e.timeStamp;
    const dt = Math.max(0, Math.round(e.timeStamp - this.lastTime));
    // Advance by the rounded value, so rounding errors do not add up over a long stroke.
    this.lastTime += dt;
    return [x, y, dt];
  }

  private bindInput(): void {
    const el = this.live;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.activePointer !== null || e.button > 0) return;
      this.activePointer = e.pointerId;
      el.setPointerCapture(e.pointerId);
      const pen = this.opts.getPen();
      const colour = pen.kind === 'eraser' ? PAPER : pen.colour;
      this.current = { id: newId(), kind: pen.kind, colour, width: pen.width, points: [] };
      this.current.points.push(...this.toPoint(e));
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
      for (const ev of events.length ? events : [e]) this.current.points.push(...this.toPoint(ev));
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

  private finish(): void {
    const s = this.current;
    this.current = null;
    this.activePointer = null;
    this.ring.hidden = true;
    if (s) {
      this.doc.add(s);
      this.opts.onFinish(s);
    }
    this.opts.onDrawingChange();
    // Clear the live layer in the same frame the cache gains the stroke, so nothing flickers.
    this.liveCtx.clearRect(0, 0, this.live.width, this.live.height);
  }
}
