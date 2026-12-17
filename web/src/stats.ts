import type { Document } from './document';

const ROW_OVERHEAD = 220 + 24;
const BYTES_PER_NUMBER = 2;

/** Raw point counts by line, kept so the panel can compare them with what was stored. */
const rawByGroup = new Map<string, number>();
export const recordRaw = (group: string, points: number): void => void rawByGroup.set(group, points);

/** A small panel, shown only when the page is opened with ?stats, for measuring real drawings. */
export function mountStats(doc: Document): void {
  if (!new URLSearchParams(location.search).has('stats')) return;
  const el = document.createElement('pre');
  el.className = 'stats';
  el.dataset.testid = 'stats';
  const update = () => {
    const rows = doc.strokes.length;
    let stored = 0;
    const groups = new Set<string>();
    for (const s of doc.strokes) {
      stored += s.points.length / 3;
      groups.add(s.group);
    }
    let raw = 0;
    for (const g of groups) raw += rawByGroup.get(g) ?? 0;
    const avg = (n: number) => (rows ? (n / rows).toFixed(1) : '0');
    const bytes = rows ? ROW_OVERHEAD + (BYTES_PER_NUMBER * 3 * stored) / rows : 0;
    el.textContent =
      `strokes ${rows}\n` +
      `points before ${avg(raw)}\n` +
      `points after ${avg(stored)}\n` +
      `row size ${Math.round(bytes)} B`;
  };
  doc.onChange(update);
  update();
  document.body.appendChild(el);
}
