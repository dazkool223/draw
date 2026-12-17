import { CANVAS_UNITS, Document, type Stroke } from './document';
import { clampUnit, drawStroke } from './ink';
import { newId } from './ids';

export interface Pen {
  colour: string;
  width: number;
}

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

  constructor(private host: HTMLElement, private doc: Document, private getPen: () => Pen) {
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
    doc.onAdd((s) => drawStroke(this.cacheCtx, s, this.scale));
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
    ctx.fillStyle = '#ffffff';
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
      const pen = this.getPen();
      this.current = { id: newId(), kind: 'pen', colour: pen.colour, width: pen.width, points: [] };
      this.current.points.push(...this.toPoint(e));
      this.scheduleLive();
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.activePointer || !this.current) return;
      e.preventDefault();
      const events = e.getCoalescedEvents?.() ?? [];
      for (const ev of events.length ? events : [e]) this.current.points.push(...this.toPoint(ev));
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
    if (s) this.doc.add(s);
    // Clear the live layer in the same frame the cache gains the stroke, so nothing flickers.
    this.liveCtx.clearRect(0, 0, this.live.width, this.live.height);
  }
}
