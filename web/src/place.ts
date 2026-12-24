import { authed, rpc, ServerError } from './server';
import { settings } from './settings';

/** What became of asking: a place, none free, or nothing to go by. */
export type Answer = 'yes' | 'no' | 'unknown';

/** Places being given up, so the same drawing does not ask again before the server has heard. */
const leaving = new Map<string, Promise<unknown>>();

/**
 * This phone's place to draw on one drawing. It knows nothing of the canvas: it is told when a line
 * starts and moves, and answers through `answered`. Times are from performance.now() and count from
 * when a request was sent, so the phone never believes in a place longer than the server does.
 */
export class Place {
  /** When the server last confirmed the place. */
  private confirmed = -Infinity;
  private asked = -Infinity;
  private request: Promise<void> | null = null;
  /** Runs while a line waits for the answer. */
  private timer = 0;
  /** The wait for the request on its way ran out, so its answer is only for later lines. */
  private gaveUp = false;
  private left = false;

  constructor(private canvas: string, private answered: (answer: Answer) => void) {}

  /** A line is starting. True when it has to wait for an answer, which then comes through `answered`. */
  claim(): boolean {
    const age = performance.now() - this.confirmed;
    if (age < settings.placeIdleMs / 3) return false;
    this.ask();
    // Confirmed not long ago: the place is still held, and is renewed while the line goes on.
    if (age < settings.placeIdleMs) return false;
    this.gaveUp = false;
    this.timer ||= window.setTimeout(() => {
      this.timer = 0;
      this.gaveUp = true;
      this.answered('unknown');
    }, settings.placeWaitMs);
    return true;
  }

  /** The finger is down and moving. */
  keep(): void {
    if (performance.now() - Math.max(this.confirmed, this.asked) >= settings.placeIdleMs / 3) this.ask();
  }

  /**
   * A line was saved. The server renews a place that is still held and never makes one, so this
   * counts only while the place is believed held.
   */
  saved(sentAt: number): void {
    if (sentAt - this.confirmed < settings.placeIdleMs) this.confirmed = Math.max(this.confirmed, sentAt);
  }

  /** Gives the place up without waiting for the reply. Nothing is reported from here on. */
  leave(): void {
    this.left = true;
    clearTimeout(this.timer);
    if (this.asked === -Infinity) return;
    // After the request on its way, or the server might take the place again after giving it up.
    const done = (this.request ?? Promise.resolve())
      .then(() => authed(() => rpc('draw_leave_place', { canvas: this.canvas })))
      // With no answer the place runs out by itself.
      .catch(() => {})
      .finally(() => leaving.get(this.canvas) === done && leaving.delete(this.canvas));
    leaving.set(this.canvas, done);
  }

  private ask(): void {
    if (this.request) return;
    this.asked = performance.now();
    this.gaveUp = false;
    this.request = this.send().then((answer) => {
      this.request = null;
      if (this.left) return;
      clearTimeout(this.timer);
      this.timer = 0;
      if (answer === 'no') this.confirmed = -Infinity;
      if (!this.gaveUp) this.answered(answer);
    });
  }

  private async send(): Promise<Answer> {
    await leaving.get(this.canvas);
    if (this.left) return 'unknown';
    let sent = 0;
    try {
      const held = await authed(() => {
        sent = performance.now();
        return rpc('draw_take_place', { canvas: this.canvas });
      });
      if (held === true) this.confirmed = Math.max(this.confirmed, sent);
      return held === true ? 'yes' : held === false ? 'no' : 'unknown';
    } catch (e) {
      // Places only limit traffic, so a line is kept when there is no answer. A drawing that is
      // gone is reported by the save.
      if (e instanceof ServerError) return 'unknown';
      throw e;
    }
  }
}
