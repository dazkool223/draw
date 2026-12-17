import { settings } from './settings';

/**
 * Pure functions on a stroke's flat points: x, y, ms since the previous point.
 * Smooth first, simplify second, so that dropping points never changes the line.
 */

// The weight perfect-freehand's streamline 0.5 gave each new point: 0.15 + 0.5 * 0.85.
const SMOOTH = 0.575;

/** Smooths incoming points as they arrive. Its output is what gets stored. */
export class Smoother {
  private sx = 0;
  private sy = 0;
  private n = 0;

  next(x: number, y: number): [number, number] {
    if (this.n++ === 0) {
      this.sx = x;
      this.sy = y;
    } else {
      this.sx += (x - this.sx) * SMOOTH;
      this.sy += (y - this.sy) * SMOOTH;
    }
    return [Math.round(this.sx), Math.round(this.sy)];
  }
}

/**
 * Drops points the line does not need. Every dropped point stays within `simplifyUnits` of the
 * kept line, and the kept line passes its position within `simplifyMs` of its own moment.
 * The first and last points are kept; a dropped point's time moves to the next kept point.
 */
export function simplify(points: number[]): number[] {
  const n = points.length / 3;
  if (n <= 2) return points.slice();
  const t = new Float64Array(n);
  for (let i = 1; i < n; i++) t[i] = t[i - 1] + points[i * 3 + 2];
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    let worst = -1;
    let worstScore = 1;
    if (t[b] - t[a] > settings.maxDtMs) {
      worst = (a + b) >> 1;
    } else {
      const ax = points[a * 3], ay = points[a * 3 + 1];
      const dx = points[b * 3] - ax, dy = points[b * 3 + 1] - ay;
      const len2 = dx * dx + dy * dy;
      for (let i = a + 1; i < b; i++) {
        const px = points[i * 3] - ax, py = points[i * 3 + 1] - ay;
        const u = len2 === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        const ex = px - u * dx, ey = py - u * dy;
        const dist = Math.hypot(ex, ey);
        const timeErr = len2 === 0 ? 0 : Math.abs(t[a] + u * (t[b] - t[a]) - t[i]);
        const score = Math.max(dist / settings.simplifyUnits, timeErr / settings.simplifyMs);
        if (score > worstScore) {
          worstScore = score;
          worst = i;
        }
      }
    }
    if (worst < 0) continue;
    keep[worst] = 1;
    stack.push([a, worst], [worst, b]);
  }
  const out: number[] = [];
  let prev = 0;
  for (let i = 0; i < n; i++) {
    if (!keep[i]) continue;
    out.push(points[i * 3], points[i * 3 + 1], i === 0 ? 0 : Math.round(t[i] - prev));
    prev = t[i];
  }
  return out;
}

/** Cuts a long line into parts of at most `limit` points (never fewer than 2). Each part starts on the previous part's last point. */
export function split(points: number[], limit: number): number[][] {
  // A part needs two points to move forward, so a limit of 1 would never finish.
  const max = Math.max(2, Math.floor(limit));
  const n = points.length / 3;
  if (n <= max) return [points];
  const parts: number[][] = [];
  let start = 0;
  while (start < n - 1) {
    const end = Math.min(start + max - 1, n - 1);
    const part = points.slice(start * 3, (end + 1) * 3);
    if (start > 0) part[2] = 0;
    parts.push(part);
    start = end;
  }
  return parts;
}
