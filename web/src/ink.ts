import { getStrokeOutlinePoints } from 'perfect-freehand';
import { CANVAS_UNITS, type Stroke } from './document';

type StrokePoint = Parameters<typeof getStrokeOutlinePoints>[0][number];

/**
 * perfect-freehand's own point preparation thins and smooths by point index and spacing, so
 * removing points would change the line. Smoothing is done before storing (see shape.ts), and
 * here the points go in as they are, with smoothing 0 for the outline too.
 */
function prepare(points: number[]): StrokePoint[] {
  const out: StrokePoint[] = [];
  let run = 0;
  for (let i = 0; i + 2 < points.length; i += 3) {
    const x = points[i], y = points[i + 1];
    const prev = out[out.length - 1];
    if (prev && prev.point[0] === x && prev.point[1] === y) continue;
    let vector: [number, number] = [1, 1];
    let distance = 0;
    if (prev) {
      distance = Math.hypot(x - prev.point[0], y - prev.point[1]);
      // perfect-freehand's vectors point back towards the previous point.
      vector = [(prev.point[0] - x) / distance, (prev.point[1] - y) / distance];
      run += distance;
    }
    out.push({ point: [x, y], pressure: 0.5, vector, distance, runningLength: run });
  }
  if (out.length > 1) out[0].vector = out[1].vector;
  return out;
}

/** Draws a stroke onto ctx. `scale` is device pixels per canvas unit. No knowledge of storage or network. */
export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, scale: number): void {
  const sp = prepare(stroke.points);
  if (sp.length === 0) return;
  // Shaped in canvas units and scaled afterwards, so every screen gets the same line.
  const outline =
    sp.length < 2
      ? []
      : getStrokeOutlinePoints(sp, {
          size: stroke.width,
          thinning: 0,
          simulatePressure: false,
          smoothing: 0,
          last: true,
        });
  ctx.save();
  ctx.scale(scale, scale);
  ctx.fillStyle = stroke.colour;
  ctx.beginPath();
  if (outline.length < 3) {
    ctx.arc(sp[0].point[0], sp[0].point[1], stroke.width / 2, 0, Math.PI * 2);
  } else {
    // A closed curve through the midpoints of the outline, which has no corner anywhere.
    const n = outline.length;
    const last = outline[n - 1];
    ctx.moveTo((last[0] + outline[0][0]) / 2, (last[1] + outline[0][1]) / 2);
    for (let i = 0; i < n; i++) {
      const [x0, y0] = outline[i];
      const [x1, y1] = outline[(i + 1) % n];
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
