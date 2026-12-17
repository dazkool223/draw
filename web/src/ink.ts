import { getStroke } from 'perfect-freehand';
import { CANVAS_UNITS, type Stroke } from './document';

/** Draws a stroke onto ctx. `scale` is device pixels per canvas unit. No knowledge of storage or network. */
export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, scale: number): void {
  const pts: [number, number][] = [];
  for (let i = 0; i + 2 < stroke.points.length; i += 3) {
    pts.push([stroke.points[i], stroke.points[i + 1]]);
  }
  if (pts.length === 0) return;
  // Shaped in canvas units and scaled afterwards, so every screen gets the same line.
  const outline = getStroke(pts, {
    size: stroke.width,
    thinning: 0,
    simulatePressure: false,
    smoothing: 0.5,
    streamline: 0.5,
    last: true,
  });
  ctx.save();
  ctx.scale(scale, scale);
  ctx.fillStyle = stroke.colour;
  ctx.beginPath();
  if (outline.length < 3) {
    ctx.arc(pts[0][0], pts[0][1], stroke.width / 2, 0, Math.PI * 2);
  } else {
    ctx.moveTo(outline[0][0], outline[0][1]);
    for (let i = 1; i < outline.length; i++) {
      const [x0, y0] = outline[i];
      const [x1, y1] = outline[(i + 1) % outline.length];
      ctx.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    ctx.closePath();
  }
  ctx.fill();
  ctx.restore();
}

export function clampUnit(v: number): number {
  return Math.max(0, Math.min(CANVAS_UNITS, Math.round(v)));
}
