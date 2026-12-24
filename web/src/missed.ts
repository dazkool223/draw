import type { Stroke } from './document';

/** The most strokes that are played; any earlier missed ones appear at once. */
const LATEST = 200;

const key = (user: string, canvas: string) => `draw.seen.${user}.${canvas}`;

/**
 * The highest place in the order this person has been shown on a drawing. Null on a first visit,
 * and when the phone keeps nothing, so that neither has a replay.
 */
export function loadSeen(user: string, canvas: string): number | null {
  try {
    const kept = localStorage.getItem(key(user, canvas));
    const n = Number(kept);
    return kept !== null && Number.isSafeInteger(n) ? n : null;
  } catch {
    return null;
  }
}

/** Never goes back: a clear can leave a drawing that ends below what was already seen. */
export function storeSeen(user: string, canvas: string, position: number): void {
  const old = loadSeen(user, canvas);
  if (old !== null && old >= position) return;
  try {
    localStorage.setItem(key(user, canvas), String(position));
  } catch {
    // Storage full or blocked: nothing is replayed then.
  }
}

export const lastPosition = (strokes: ReadonlyArray<{ position?: number }>): number => strokes.reduce((top, s) => Math.max(top, s.position ?? 0), 0);

/**
 * The strokes this person missed: placed after what they have seen, drawn by somebody else, and
 * not brought back by a restore. Strokes without a revision were drawn here.
 *
 * Every save gets a revision of its own, rising with the place, and a restore gives all its strokes
 * one later revision. So a restored stroke shares its revision, or has a higher one than a stroke
 * placed after it. A single restored stroke with nothing saved after it looks like a new one, and
 * is played.
 */
export function missedStrokes(strokes: readonly Stroke[], seen: number, me: string): Stroke[] {
  const times = new Map<number, number>();
  for (const s of strokes) if (s.revision !== undefined) times.set(s.revision, (times.get(s.revision) ?? 0) + 1);
  const missed: Stroke[] = [];
  let lowestAbove = Infinity;
  for (let i = strokes.length - 1; i >= 0; i--) {
    const { position, revision, author } = strokes[i];
    if (position === undefined || revision === undefined) continue;
    const restored = times.get(revision)! > 1 || lowestAbove < revision;
    lowestAbove = Math.min(lowestAbove, revision);
    if (position > seen && author !== me && !restored) missed.push(strokes[i]);
  }
  return missed.reverse();
}

/** The latest missed strokes, leaving out whole any line that the limit would cut. */
export function latest(missed: Stroke[]): Stroke[] {
  if (missed.length <= LATEST) return missed;
  const cut = new Set(missed.slice(0, -LATEST).map((s) => s.group));
  return missed.slice(-LATEST).filter((s) => !cut.has(s.group));
}
