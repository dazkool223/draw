import type { CanvasView } from './canvas-view';
import type { Document } from './document';
import { lastPosition, loadSeen, missedStrokes, storeSeen } from './missed';
import { autoReplay, settings } from './settings';

/** The longest the missed strokes stay covered while the database has not answered. */
const COVER_MS = 1500;

const allowed = () => autoReplay && !matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Decides, for one open drawing, when the strokes this person missed are replayed: on opening, and
 * on coming back after a while. It also keeps what they have seen, which only moves while the page
 * is visible and no return is waiting for the database.
 */
export class Absence {
  /** A return waiting for the database: what was seen before it, and when the page came back. */
  private armed: { seen: number; since: number } | null = null;
  private hiddenAt = 0;
  private seenAtHide: number | null = null;
  private timer = 0;

  /** `position` is the highest place up to which everything is on the canvas. */
  constructor(
    private user: string,
    private canvas: string,
    private doc: Document,
    private view: CanvasView,
    private position: () => number,
  ) {
    document.addEventListener('visibilitychange', this.visibility);
  }

  /** The drawing has just been read. Every opening replays, however short the time since leaving. */
  open(): void {
    const seen = loadSeen(this.user, this.canvas);
    if (seen !== null && allowed()) {
      // Opened in the background: it waits for somebody to look.
      if (document.hidden) {
        this.armed = { seen, since: Infinity };
        return;
      }
      const missed = missedStrokes(this.doc.strokes, seen, this.user);
      if (missed.length) this.view.playMissed(missed);
    }
    this.keep();
  }

  /** More of the drawing is on the canvas. */
  keep(): void {
    if (!document.hidden && !this.armed) storeSeen(this.user, this.canvas, this.position());
  }

  /** The lines on the drawing changed. While a return waits, new missed ones are covered before they show. */
  changed(): void {
    if (this.armed && !document.hidden) this.cover();
  }

  /** Everything saved up to `asked` (Date.now()) is now on the canvas. */
  current(asked: number): void {
    if (!this.armed || document.hidden || asked < this.armed.since) return;
    const missed = this.missed();
    this.disarm();
    if (missed.length) this.view.playMissed(missed);
    // Nothing to play: the cover comes off.
    else if (!this.view.replaying) this.view.stopReplay();
    this.keep();
  }

  /** The person did something: everything is shown at once. */
  interrupt(): void {
    if (!this.armed) return;
    this.disarm();
    this.keep();
  }

  stop(): void {
    this.disarm();
    document.removeEventListener('visibilitychange', this.visibility);
  }

  private visibility = (): void => {
    if (document.hidden) {
      this.hiddenAt = Date.now();
      this.seenAtHide = loadSeen(this.user, this.canvas);
      this.stopTimer();
      return;
    }
    if (!this.armed && this.seenAtHide !== null && Date.now() - this.hiddenAt > settings.awayMs && allowed()) {
      this.armed = { seen: this.seenAtHide, since: Infinity };
    }
    this.seenAtHide = null;
    if (!this.armed) return this.keep();
    this.armed.since = Date.now();
    this.view.holding = true;
    // A line that finished meanwhile comes back with the saved ones, and is not to be seen twice.
    this.view.dropFinishedLines();
    this.cover();
  };

  private missed() {
    return missedStrokes(this.doc.strokes, this.armed!.seen, this.user);
  }

  private cover(): void {
    this.view.holding = true;
    // Already playing what was known when the wait ran out.
    if (this.view.replaying) return;
    const missed = this.missed();
    if (!missed.length) return this.view.stopReplay();
    this.view.coverMissed(missed);
    this.timer ||= window.setTimeout(this.waited, COVER_MS);
  }

  /** The database is slow to answer: what is known is played, and the return waits on for the rest. */
  private waited = (): void => {
    this.timer = 0;
    if (!this.armed || document.hidden) return;
    const missed = this.missed();
    if (!missed.length) return;
    this.view.playMissed(missed);
    // Only as far as was played: a line of this person saved meanwhile may be placed after some not fetched yet.
    this.armed.seen = lastPosition(missed);
    storeSeen(this.user, this.canvas, this.armed.seen);
  };

  private stopTimer(): void {
    clearTimeout(this.timer);
    this.timer = 0;
  }

  private disarm(): void {
    this.stopTimer();
    this.armed = null;
    this.view.holding = false;
  }
}
