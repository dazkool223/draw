/** An estimate of the server's clock, so that two phones whose own clocks differ can compare times. */
import { rpc } from './server';

/** The server's time in ms, and how far off it may be. */
export interface Moment {
  at: number;
  give: number;
}

const ASKS = 4;
const FRESH_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 1000;
/** The phone's two clocks drifting further apart than this means one was set, or the phone slept. */
const JUMP_MS = 50;

let offset = 0;
let give = 0;
let asked = -Infinity;
let gap: number | null = null;
let asking = false;

const gapNow = () => Date.now() - performance.now();
const good = () => gap !== null && performance.now() - asked < FRESH_MS && Math.abs(gapNow() - gap) < JUMP_MS;

/** The server's time now, or null while it is not known. */
export function serverNow(): Moment | null {
  return good() ? { at: Math.round(Date.now() + offset), give } : null;
}

/** Asks the server for its time if the last answer is old. The quickest of a few answers says the most. */
export async function keepClock(): Promise<void> {
  if (asking || good() || (gap === null && performance.now() - asked < RETRY_MS)) return;
  asking = true;
  asked = performance.now();
  gap = null;
  const before = gapNow();
  let best = Infinity;
  let found = 0;
  try {
    for (let i = 0; i < ASKS; i++) {
      const sent = Date.now();
      const from = performance.now();
      const time = await rpc('draw_clock', {});
      const took = performance.now() - from;
      if (typeof time !== 'number' || !Number.isSafeInteger(time) || took >= best) continue;
      best = took;
      // Somewhere between asking and hearing, most likely half-way.
      found = time - (sent + took / 2);
    }
    if (best < Infinity && Math.abs(gapNow() - before) < JUMP_MS) {
      offset = found;
      give = Math.ceil(best / 2);
      gap = before;
    }
  } catch {
    // Not known, so nothing is measured until a later try.
  } finally {
    asking = false;
  }
}
