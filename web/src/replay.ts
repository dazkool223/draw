import type { Stroke } from './document';
import { drawStroke } from './ink';
import { settings } from './settings';

export interface ReplayItem {
  stroke: Stroke;
  /** Natural wait since the previous item, in ms. Unknown (undefined) counts as the longest allowed. */
  gapBeforeMs?: number;
}

export interface ReplayOptions {
  items: ReplayItem[];
  /** Paints the picture the strokes are played over; null means blank paper. Called again after a resize. */
  paintBase: ((ctx: CanvasRenderingContext2D, scale: number) => void) | null;
  /** Paints what stays above the strokes already played. */
  paintTop?: (ctx: CanvasRenderingContext2D, scale: number) => void;
  onEnd: () => void;
}

const PAPER = '#ffffff';

/**
 * Plays an ordered list of strokes over a base picture, in their own two canvases that sit over the
 * drawing. Finished strokes are painted once onto the base canvas; only the stroke being played is
 * redrawn each frame. Knows nothing about the document, the network or the toolbar.
 */
export class Replayer {
  private base = document.createElement('canvas');
  private live = document.createElement('canvas');
  private baseCtx = this.base.getContext('2d')!;
  private liveCtx = this.live.getContext('2d')!;
  private opts: ReplayOptions | null = null;
  private starts: number[] = [];
  private ends: number[] = [];
  private speed = 1;
  private total = 0;
  private next = 0;
  private t0 = -1;
  private raf = 0;
  private scale = 1;

  /** `before` gives the element the replay's canvases go under, asked each time a replay starts. */
  constructor(private host: HTMLElement, private before: () => HTMLElement) {
    for (const c of [this.base, this.live]) {
      c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
      c.setAttribute('aria-hidden', 'true');
    }
  }

  /** True while its canvases are over the drawing, playing or only covering. */
  get active(): boolean {
    return this.opts !== null;
  }

  get playing(): boolean {
    return !!this.opts?.items.length;
  }

  /** The strokes not yet played to the end. */
  get rest(): Stroke[] {
    return this.opts?.items.slice(this.next).map((i) => i.stroke) ?? [];
  }

  start(opts: ReplayOptions, px: number, scale: number): void {
    this.stop();
    if (opts.items.length === 0) {
      opts.onEnd();
      return;
    }
    this.opts = opts;
    let at = 0;
    this.starts = [];
    this.ends = [];
    opts.items.forEach((it, i) => {
      if (i > 0) at += Math.min(settings.replayMaxGapMs, it.gapBeforeMs ?? Infinity);
      this.starts.push(at);
      at += durationOf(it.stroke);
      this.ends.push(at);
    });
    this.total = at;
    // A long replay is sped up evenly, gaps included, to fit.
    this.speed = Math.max(1, this.total / settings.replayMaxTotalMs);
    this.t0 = -1;
    this.show(px, scale);
    this.raf = requestAnimationFrame(this.frame);
  }

  /** Shows only the base picture, with nothing played, until stopped. */
  cover(opts: Omit<ReplayOptions, 'items'>, px: number, scale: number): void {
    this.stop();
    this.opts = { ...opts, items: [] };
    this.show(px, scale);
  }

  private show(px: number, scale: number): void {
    this.next = 0;
    const before = this.before();
    this.host.insertBefore(this.base, before);
    this.host.insertBefore(this.live, before);
    this.resize(px, scale);
  }

  /** Ends the replay at once. The real drawing underneath is already complete. */
  stop(): void {
    if (!this.opts) return;
    cancelAnimationFrame(this.raf);
    const { onEnd } = this.opts;
    this.opts = null;
    this.base.remove();
    this.live.remove();
    onEnd();
  }

  resize(px: number, scale: number): void {
    if (!this.opts) return;
    this.scale = scale;
    this.base.width = this.base.height = this.live.width = this.live.height = px;
    this.repaint();
  }

  /** Paints the picture under the stroke being played again, after it changed. */
  repaint(): void {
    if (!this.opts) return;
    this.baseCtx.fillStyle = PAPER;
    this.baseCtx.fillRect(0, 0, this.base.width, this.base.height);
    this.opts.paintBase?.(this.baseCtx, this.scale);
    for (let i = 0; i < this.next; i++) drawStroke(this.baseCtx, this.opts.items[i].stroke, this.scale);
    this.opts.paintTop?.(this.baseCtx, this.scale);
  }

  private frame = (now: number): void => {
    const o = this.opts;
    if (!o) return;
    if (this.t0 < 0) this.t0 = now;
    const nat = (now - this.t0) * this.speed;
    while (this.next < o.items.length && nat >= this.ends[this.next]) {
      drawStroke(this.baseCtx, o.items[this.next].stroke, this.scale);
      o.paintTop?.(this.baseCtx, this.scale);
      this.next++;
    }
    this.liveCtx.clearRect(0, 0, this.live.width, this.live.height);
    if (this.next >= o.items.length) {
      this.stop();
      return;
    }
    if (nat >= this.starts[this.next]) {
      const s = o.items[this.next].stroke;
      drawStroke(this.liveCtx, { ...s, points: pointsUpTo(s.points, nat - this.starts[this.next]) }, this.scale);
    }
    this.raf = requestAnimationFrame(this.frame);
  };
}

export function durationOf(s: Stroke): number {
  let d = 0;
  for (let i = 2; i < s.points.length; i += 3) d += s.points[i];
  return d;
}

/** The stroke's points up to `ms` into it, ending on a position interpolated between two stored points. */
export function pointsUpTo(points: number[], ms: number): number[] {
  const n = points.length / 3;
  let t = 0;
  let j = 0;
  while (j + 1 < n && t + points[(j + 1) * 3 + 2] <= ms) {
    t += points[(j + 1) * 3 + 2];
    j++;
  }
  const out = points.slice(0, (j + 1) * 3);
  if (j + 1 < n) {
    const dt = points[(j + 1) * 3 + 2];
    const f = dt > 0 ? (ms - t) / dt : 1;
    const x = points[j * 3] + (points[(j + 1) * 3] - points[j * 3]) * f;
    const y = points[j * 3 + 1] + (points[(j + 1) * 3 + 1] - points[j * 3 + 1]) * f;
    out.push(x, y, 0);
  }
  return out;
}
