import type { Stroke } from './document';
import { drawStroke } from './ink';

// A long line that is still growing is baked into an offscreen canvas in chunks this long, so each
// frame reshapes only the newest few hundred points instead of the whole stroke.
const CHUNK = 300;

/** The settled beginning of one growing line. A short line never gets a canvas of its own. */
export class Bake {
  private canvas: HTMLCanvasElement | null = null;
  /** Index of the last point already baked. */
  private to = 0;

  /**
   * Paints the first `count` points of the line followed by `tip`, its newest end. Calls for one
   * line may only move forwards, or back by less than a chunk.
   */
  paint(ctx: CanvasRenderingContext2D, stroke: Stroke, count: number, tip: number[], scale: number): void {
    while (count - this.to >= 2 * CHUNK) {
      if (!this.canvas) {
        this.canvas = document.createElement('canvas');
        this.canvas.width = ctx.canvas.width;
        this.canvas.height = ctx.canvas.height;
      }
      const points = stroke.points.slice(this.to * 3, (this.to + CHUNK + 1) * 3);
      drawStroke(this.canvas.getContext('2d')!, { ...stroke, points }, scale);
      this.to += CHUNK;
    }
    if (this.canvas) ctx.drawImage(this.canvas, 0, 0);
    drawStroke(ctx, { ...stroke, points: stroke.points.slice(this.to * 3, count * 3).concat(tip) }, scale);
  }

  /** For a new line, or a canvas of a new size. */
  reset(): void {
    this.canvas = null;
    this.to = 0;
  }
}
