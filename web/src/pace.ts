import { settings } from './settings';

/** Cuts closer together than this are the same one. */
const SAME_CUT_MS = 1000;
/** A slowed phone still sends this many messages a second. */
const SLOWEST = 2;

/**
 * How many live messages a second this phone sends, for the whole visit: halved each time the
 * server cuts it off, and doubled again after each quiet stretch until it is back to the setting.
 */
export class Pace {
  private slowed: number | null = null;
  private since = -Infinity;

  cut(): void {
    const now = performance.now();
    if (now - this.since < SAME_CUT_MS) return;
    this.slowed = Math.max(this.rate / 2, Math.min(SLOWEST, settings.updatesPerSecond));
    this.since = now;
  }

  get rate(): number {
    const full = settings.updatesPerSecond;
    if (this.slowed === null) return full;
    const rate = this.slowed * 2 ** Math.floor((performance.now() - this.since) / settings.slowStepMs);
    if (rate < full) return rate;
    this.slowed = null;
    return full;
  }
}
