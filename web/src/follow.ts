import type { Stroke } from './document';
import { lastPosition } from './missed';
import { authed, db, ServerError, unwrap } from './server';
import { settings } from './settings';
import { PAGE, STROKE_COLUMNS, type Loaded, type Row } from './sync';

/** What the follower needs from the page around it. */
export interface FollowHost {
  /** Settles when the request the save queue has on its way is answered, or null when there is none. */
  flight(): Promise<unknown> | null;
  /** Puts rows the database sent into the drawing. */
  apply(rows: Row[]): void;
  /** Gives a line that is on the canvas its place, if it is still there. */
  place(stroke: Stroke, position: number): void;
  /** Reads the whole drawing again; resolves with null when it was aborted. */
  load(signal: AbortSignal): Promise<Loaded | null>;
  /** Takes away a line of this person that is on the canvas but not yet confirmed there. */
  drop(stroke: Stroke): void;
  /** The drawing was cleared while it was open. */
  cleared(): void;
  /** More of the drawing's order is on the canvas: `position` has risen. */
  advanced(): void;
  /** The database no longer shows this person the drawing: they were removed, or it was deleted. */
  gone(): void;
  /** Everything saved up to `asked`, by Date.now(), is on the canvas. */
  current(asked: number): void;
  /** Replaces the drawing with what was read, keeping what is not saved and what was confirmed meanwhile. */
  adopt(loaded: Loaded, confirmed: Stroke[]): void;
}

/**
 * The server forgets undone and cleared lines after 7 days. A phone that was not up to date for
 * longer than this would never hear of them, so it reads the whole drawing again.
 */
const AWAY_MS = 6 * 24 * 60 * 60 * 1000;

/**
 * Keeps one open drawing up to date from a known revision. Everything it learns comes from the
 * database: an announcement is only a hint that something changed, and a check every so often
 * finds what a lost hint would have shown. A request that cannot reach the server is dropped
 * without a word, because the next hint, check or reconnect asks again.
 */
export class Follower {
  /** Every change up to this number is on the canvas. */
  revision: number;
  /** Every stroke up to this place in the order is on the canvas, or has been taken back. */
  position: number;
  /** The newest revision we were told about. */
  private target: number;
  private ctl = new AbortController();
  private running = false;
  private checkWanted = false;
  private reloadWanted = false;
  /** Lines the server confirmed while the drawing was being read again; the read may not hold them. */
  private recent: Stroke[] | null = null;
  private timer = 0;

  /** `upToDate` is Date.now() when the drawing's read was asked for. */
  constructor(private canvas: string, revision: number, position: number, private upToDate: number, private host: FollowHost) {
    this.revision = revision;
    this.position = position;
    this.target = revision;
    this.timer = window.setInterval(() => !document.hidden && this.check(), settings.followMs);
    document.addEventListener('visibilitychange', this.visible);
    addEventListener('online', this.check);
  }

  /** Stops for good: requests are cancelled and nothing more is applied. */
  stop(): void {
    this.ctl.abort();
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.visible);
    removeEventListener('online', this.check);
  }

  private visible = (): void => {
    if (!document.hidden) this.check();
  };

  /** Changes are known of that are not on the canvas yet. */
  get behind(): boolean {
    return this.target > this.revision || this.reloadWanted || this.recent !== null;
  }

  /** A message from the channel. Anything but a whole revision above ours is ignored. */
  announce(message: unknown): void {
    const n = typeof message === 'object' && message !== null ? (message as { revision?: unknown }).revision : undefined;
    this.learn(n);
  }

  private learn(n: unknown): void {
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= this.revision) return;
    this.target = Math.max(this.target, n);
    void this.work();
  }

  /** Compares our revision with the database's. */
  check = (): void => {
    this.checkWanted = true;
    void this.work();
  };

  /** The server confirmed a save. A first attempt that came next in line needs no fetch at all. */
  saved(stroke: Stroke, position: number, revision: number, first: boolean, deleted: boolean): void {
    if (this.ctl.signal.aborted) return;
    // Undone or cleared since, or the canvas is already past this save and does not hold the line:
    // either way the copy waiting here is not in the drawing. A later row may still bring it back.
    if (deleted || revision <= this.revision) {
      this.host.drop(stroke);
      this.learn(revision);
      return;
    }
    this.host.place(stroke, position);
    if (this.recent) {
      this.recent.push(stroke);
      return;
    }
    // Only then: a save that is ahead may have a friend's line below it that is not fetched yet.
    if (first && revision === this.revision + 1) {
      this.revision = revision;
      this.advance(position);
    } else this.learn(revision);
  }

  private advance(position: number): void {
    if (position <= this.position) return;
    this.position = position;
    this.host.advanced();
  }

  /**
   * The server answered an undo, a clear or a restore. The number may belong to somebody else's
   * change, so it only ever prompts a fetch.
   */
  heard(revision: number): void {
    if (!this.ctl.signal.aborted && !this.recent) this.learn(revision);
  }

  // ---------------------------------------------------------------- the work, one thing at a time

  private async work(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const signal = this.ctl.signal;
    try {
      while (!signal.aborted) {
        if (this.reloadWanted) {
          this.reloadWanted = false;
          this.checkWanted = false;
          await this.reload(signal);
        } else if (this.checkWanted) {
          this.checkWanted = false;
          await this.compare(signal);
        } else if (this.target > this.revision) {
          await this.catchUp(signal);
        } else break;
      }
    } catch (e) {
      // No answer is no news: the next hint, check or reconnect asks again. Anything else is a fault.
      if (!(e instanceof ServerError) && !signal.aborted) throw e;
    } finally {
      this.running = false;
    }
  }

  /** Gives a save that is on its way a moment to be answered, which usually settles the matter. */
  private async hold(): Promise<void> {
    const flight = this.host.flight();
    if (!flight) return;
    let timer = 0;
    await Promise.race([flight, new Promise((resolve) => (timer = window.setTimeout(resolve, settings.holdMs)))]);
    clearTimeout(timer);
  }

  /** Fetches what changed after our revision. A full page means we are far behind, and the drawing is read again. */
  private async catchUp(signal: AbortSignal): Promise<void> {
    await this.hold();
    const wanted = this.target;
    if (signal.aborted || wanted <= this.revision) return;
    // Asked here, right before the read: a check sent before the phone slept may be answered after.
    // By the clock on the wall, which also runs while the phone sleeps.
    if (Date.now() - this.upToDate > AWAY_MS) {
      this.reloadWanted = true;
      return;
    }
    const from = this.revision;
    const asked = Date.now();
    const rows = unwrapRows(
      await authed(async () =>
        unwrap(
          await db()
            .from('draw_strokes')
            .select(STROKE_COLUMNS)
            .eq('canvas_id', this.canvas)
            .gt('revision', from)
            .order('revision')
            .order('position')
            .limit(PAGE)
            .abortSignal(signal),
        ),
      ),
    );
    if (signal.aborted) return;
    if (rows.length >= PAGE) {
      this.reloadWanted = true;
      return;
    }
    this.host.apply(rows);
    this.upToDate = asked;
    if (rows.some((r) => r.deleted && r.clear_revision !== null)) this.host.cleared();
    // A single read shows every change up to the highest revision in it.
    this.revision = rows.reduce((top, r) => Math.max(top, r.revision), this.revision);
    // Anything we were told beyond what the rows showed waits for the next hint or check.
    if (this.target <= wanted) this.target = this.revision;
    this.advance(lastPosition(rows));
    this.host.current(asked);
  }

  /** Reads the revision in the database. Higher: fetch. Lower: our copy cannot be right, so read it all again. */
  private async compare(signal: AbortSignal): Promise<void> {
    // A reply cannot be older than what we already knew when we asked.
    const known = this.revision;
    const asked = Date.now();
    const rows = await authed(async () =>
      unwrap(await db().from('draw_canvases').select('revision').eq('id', this.canvas).limit(1).abortSignal(signal)),
    );
    if (!signal.aborted && Array.isArray(rows) && !rows.length) return this.host.gone();
    const n: unknown = rows?.[0]?.revision;
    if (signal.aborted || typeof n !== 'number' || !Number.isSafeInteger(n)) return;
    if (n < known) {
      this.reloadWanted = true;
      return;
    }
    if (n <= this.revision) {
      this.upToDate = asked;
      this.host.current(asked);
      return;
    }
    this.target = Math.max(this.target, n);
    await this.catchUp(signal);
    if (!signal.aborted && !this.reloadWanted) this.revision = Math.max(this.revision, n);
  }

  /** Throws the copy away and reads the drawing again. The page keeps what is not saved. */
  private async reload(signal: AbortSignal): Promise<void> {
    this.recent = [];
    try {
      const asked = Date.now();
      const before = this.revision;
      const loaded = await this.host.load(signal);
      if (!loaded || signal.aborted) return;
      this.host.adopt(loaded, this.recent);
      this.upToDate = asked;
      if (loaded.clearRevision !== null && loaded.clearRevision > before) this.host.cleared();
      this.revision = this.target = loaded.revision;
      // Whatever changed while we were reading shows up in the next comparison.
      this.checkWanted = true;
      this.advance(lastPosition(loaded.strokes));
      this.host.current(asked);
    } finally {
      this.recent = null;
    }
  }
}

function unwrapRows(rows: unknown): Row[] {
  return Array.isArray(rows) ? (rows as Row[]).filter((r) => r && Number.isSafeInteger(r.revision)) : [];
}
