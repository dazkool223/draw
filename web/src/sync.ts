import type { Stroke } from './document';
import type { Entry, Store } from './outbox';
import { UNDO_LIMIT } from './undo';
import { ServerError, db, refreshSession, rpc, unwrap } from './server';
import { settings } from './settings';

export const PAGE = 1000;

/** The columns of a stroke row that the page reads. */
export const STROKE_COLUMNS = 'id,group_id,part,kind,colour,width,points,position,revision,deleted,clear_revision,author_id';

/** A stroke row as the database sends it. Typed loosely: it is checked before use. */
export interface Row {
  id: string;
  group_id: string;
  part: number;
  kind: 'pen' | 'eraser';
  colour: string;
  width: number;
  points: number[];
  position: number;
  revision: number;
  deleted: boolean;
  /** The clear that hid this stroke, or null. */
  clear_revision: number | null;
  author_id: string | null;
}

/** The stroke a row holds, or null when the row is not a usable saved stroke. */
export function rowStroke(r: Row): Stroke | null {
  if (r.deleted || !Array.isArray(r.points) || r.points.length < 3 || !Number.isSafeInteger(r.position)) return null;
  return { id: r.id, group: r.group_id, part: r.part, kind: r.kind, colour: r.colour, width: r.width, points: r.points, position: r.position, author: r.author_id, revision: r.revision };
}

export interface Loaded {
  name: string;
  /** The drawing's revision, read before its lines, so a change made during the read is fetched afterwards. */
  revision: number;
  /** The saved lines in the order the database gave them. */
  strokes: Stroke[];
  /** This person's last lines, oldest first. */
  mine: string[];
  /** The latest clear nobody has restored, or null. */
  clearRevision: number | null;
  /** This person's lines that it hid, which a restore would bring back. */
  hidden: string[];
}

/**
 * Reads a drawing: its name, every line not taken back, in pages (PostgREST sends at most 1000
 * rows at a time) and this person's own last lines. Throws ServerError; resolves with null if
 * `signal` was aborted, so a drawing that was left never reaches the next one.
 */
export async function loadDrawing(canvas: string, me: string, signal: AbortSignal): Promise<Loaded | null> {
  try {
    const named = unwrap(await db().from('draw_canvases').select('name,revision,clear_revision').eq('id', canvas).limit(1).abortSignal(signal));
    if (!named?.length) throw new ServerError('refused', 'not_found');
    const strokes: Stroke[] = [];
    let last = -1;
    for (;;) {
      const rows = unwrap(
        await db()
          .from('draw_strokes')
          .select(STROKE_COLUMNS)
          .eq('canvas_id', canvas)
          .eq('deleted', false)
          .gt('position', last)
          .order('position')
          .limit(PAGE)
          .abortSignal(signal),
      );
      for (const r of rows ?? []) {
        const s = rowStroke(r);
        if (s) strokes.push(s);
        last = r.position;
      }
      if ((rows?.length ?? 0) < PAGE) break;
    }
    // Part 0 exists once per line, so this lists each of my lines once.
    const lines = unwrap(
      await db()
        .from('draw_strokes')
        .select('group_id,position')
        .eq('canvas_id', canvas)
        .eq('author_id', me)
        .eq('part', 0)
        .eq('deleted', false)
        .order('position', { ascending: false })
        .limit(UNDO_LIMIT)
        .abortSignal(signal),
    );
    const clearRevision: number | null = named[0].clear_revision ?? null;
    const hidden =
      clearRevision === null
        ? []
        : unwrap(
            await db()
              .from('draw_strokes')
              .select('group_id')
              .eq('canvas_id', canvas)
              .eq('author_id', me)
              .eq('part', 0)
              .eq('clear_revision', clearRevision)
              .order('position', { ascending: false })
              .limit(UNDO_LIMIT)
              .abortSignal(signal),
          );
    if (signal.aborted) return null;
    const shown = new Set(strokes.map((s) => s.group));
    const mine = (lines ?? []).map((l) => l.group_id as string).filter((g) => shown.has(g)).reverse();
    if (!Number.isSafeInteger(named[0].revision)) throw new ServerError('refused', 'bad_reply');
    return {
      name: named[0].name,
      revision: named[0].revision,
      strokes,
      mine,
      clearRevision,
      hidden: (hidden ?? []).map((l) => l.group_id as string),
    };
  } catch (e) {
    if (signal.aborted) return null;
    throw e;
  }
}

/** `restored` marks an item an earlier visit left on the phone. */
type Item = Entry & { restored?: boolean } & ({ kind: 'save'; sent: boolean; tries: number; held: boolean } | { kind: 'undo' });
const entryOf = (i: Item): Entry => (i.kind === 'save' ? { kind: 'save', stroke: i.stroke } : { kind: 'undo', group: i.group });
const groupOf = (i: Item) => (i.kind === 'save' ? i.stroke.group : i.group);

export type Problem = 'unreachable' | 'rate' | 'signed-out';

export interface SyncEvents {
  /** The queue or the problem changed. */
  onChange(): void;
  /** The server refused a line for good: it and the rest of its parts are gone from the queue. */
  onRefused(group: string, code: string): void;
  /**
   * The server confirmed a part, with the place and revision it holds for it. `first` is true when
   * it was the very first request for this part, so the numbers are those of this save and no other.
   * `sentAt` is when the request that was answered went out, by performance.now(). `deleted` is true
   * when a part sent again has been undone or cleared since.
   */
  onSaved?(stroke: Stroke, position: number, revision: number, first: boolean, sentAt: number, deleted: boolean): void;
  /** The server answered an undo with the drawing's revision, which may be another person's change. */
  onUndone?(group: string, revision: number): void;
}

/**
 * Saves one drawing's lines in order, one request at a time. An item leaves the queue only when
 * the server confirms it, and every request can safely be sent again, so a lost reply costs
 * nothing. Undo is queued behind the saves it must follow, so it never races them. The queue
 * lives here and not in the strokes, goes on while another screen is open, and is copied to the
 * phone's storage, so that a later visit can finish it.
 */
export class Sync {
  private queue: Item[] = [];
  /** Groups with at least one part the server confirmed. */
  private confirmed = new Set<string>();
  /** Groups undone or refused this visit. They never come back, whatever an older read of the drawing says. */
  private gone = new Set<string>();
  /** The revision the server answered with for each part it confirmed this visit. */
  private answers = new Map<string, number>();
  private running = false;
  private closed = false;
  private halted = false;
  private inFlight: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private failures = 0;
  private refreshed = false;
  problem: Problem | null = null;

  constructor(readonly canvas: string, public name: string, private store: Store, private events: SyncEvents) {}

  /** Takes up what an earlier visit left unsent, in the order given, and starts sending it. */
  restore(entries: Entry[]): void {
    for (const e of entries) {
      if (e.kind === 'undo') {
        this.gone.add(e.group);
        this.queue.push({ kind: 'undo', group: e.group, restored: true });
      } else {
        // The earlier visit may have sent it, so undo and refuse have to tell the server too.
        this.confirmed.add(e.stroke.group);
        this.queue.push({ kind: 'save', stroke: e.stroke, sent: false, tries: 1, held: false, restored: true });
      }
    }
    this.changed();
    void this.pump();
  }

  get unsaved(): boolean {
    return this.queue.length > 0;
  }

  /** Lines not yet confirmed, for putting back when the drawing is opened again. */
  get pending(): Stroke[] {
    return this.queue.flatMap((i) => (i.kind === 'save' ? [i.stroke] : []));
  }

  /** Settles when the request on its way now has been answered, or null when none is. */
  get flight(): Promise<void> | null {
    return this.inFlight;
  }

  isGone(group: string): boolean {
    return this.gone.has(group);
  }

  /**
   * True when a drawing read at `revision` already tells what became of this part: the server
   * confirmed it at or before that. A copy kept here then adds nothing, and may be a cleared line.
   */
  covered(id: string, revision: number): boolean {
    const answered = this.answers.get(id);
    return answered !== undefined && answered <= revision;
  }

  /** With `held`, the line waits in the queue, and nothing after it goes, until release or refuseHeld. */
  save(stroke: Stroke, held = false): void {
    this.add({ kind: 'save', stroke, sent: false, tries: 0, held });
    this.changed();
    void this.pump();
  }

  /** Lets held lines go. */
  release(): void {
    for (const i of this.queue) if (i.kind === 'save') i.held = false;
    void this.pump();
  }

  /** Throws held lines away, which the server has never heard of, and says which they were. */
  refuseHeld(): string[] {
    const held = (i: Item) => i.kind === 'save' && i.held;
    const groups = [...new Set(this.queue.filter(held).map(groupOf))];
    if (!groups.length) return groups;
    for (const g of groups) this.gone.add(g);
    this.remove(held);
    this.changed();
    void this.pump();
    return groups;
  }

  /** Takes a line back. Parts not sent leave the queue; if the server may have any part, it is told. */
  undo(group: string): void {
    this.gone.add(group);
    const had = this.queue.some((i) => groupOf(i) === group);
    const maySaved = this.confirmed.has(group) || this.queue.some((i) => i.kind === 'save' && i.sent && i.stroke.group === group);
    this.remove((i) => i.kind === 'save' && !i.sent && i.stroke.group === group);
    // A line found in neither the queue nor the confirmed set was loaded from the server.
    if (maySaved || !had) this.add({ kind: 'undo', group });
    this.changed();
    void this.pump();
  }

  /** The drawing is not this person's any more: what is left to send is thrown away without a word. */
  discard(): void {
    this.closed = true;
    for (const i of this.queue) this.gone.add(groupOf(i));
    this.remove(() => true);
    this.problem = null;
    this.changed();
    this.wake?.();
  }

  /** Sends nothing more. What is left stays on the phone for a newer version to send. */
  halt(): void {
    this.halted = true;
    this.wake?.();
  }

  /** Sends again now instead of waiting. */
  retryNow(): void {
    this.wake?.();
    void this.pump();
  }

  private add(item: Item): void {
    this.queue.push(item);
    this.store.put(entryOf(item), this.name);
  }

  /** Every item that leaves the queue leaves the phone's storage too. */
  private remove(which: (i: Item) => boolean): void {
    for (const i of this.queue) if (which(i)) this.store.delete(entryOf(i));
    this.queue = this.queue.filter((i) => !which(i));
  }

  private changed(): void {
    this.events.onChange();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.wake = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.wake = done;
    });
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (!this.halted && this.queue.length && this.problem !== 'signed-out') {
        const item = this.queue[0];
        if (item.kind === 'save' && item.held) break;
        if (item.restored) {
          // Another tab restored it too, and may have dealt with it since. No answer: send it.
          const kept = await this.store.has(entryOf(item));
          // Undone while we were asking.
          if (this.queue[0] !== item) continue;
          if (kept === false) {
            this.queue.shift();
            this.changed();
            continue;
          }
        }
        let reply: unknown;
        let first = false;
        const sentAt = performance.now();
        if (item.kind === 'save') {
          item.sent = true;
          first = item.tries++ === 0;
        }
        const request = item.kind === 'save' ? this.send(item.stroke) : rpc('draw_undo_line', { canvas: this.canvas, stroke_group: item.group });
        this.inFlight = request.then(
          () => {},
          () => {},
        );
        try {
          reply = await request;
        } catch (e) {
          if (!(e instanceof ServerError)) throw e;
          this.inFlight = null;
          await this.failed(item, e);
          continue;
        }
        this.inFlight = null;
        if (item.kind === 'save') this.confirmed.add(item.stroke.group);
        this.remove((i) => i === item);
        this.failures = 0;
        this.refreshed = false;
        this.problem = null;
        this.changed();
        this.answered(item, reply, first, sentAt);
      }
    } finally {
      this.running = false;
    }
  }

  /** Passes on what the server said about a confirmed item, if it said it in the expected form. */
  private answered(item: Item, reply: unknown, first: boolean, sentAt: number): void {
    if (item.kind === 'undo') {
      if (typeof reply === 'number' && Number.isSafeInteger(reply)) this.events.onUndone?.(item.group, reply);
      return;
    }
    const r = (Array.isArray(reply) ? reply[0] : null) as { saved_position?: unknown; saved_revision?: unknown; saved_deleted?: unknown } | null;
    if (Number.isSafeInteger(r?.saved_position) && Number.isSafeInteger(r?.saved_revision)) {
      const revision = r!.saved_revision as number;
      this.answers.set(item.stroke.id, revision);
      // Not marked as gone: a restore may bring it back, and then it arrives like any other line.
      this.events.onSaved?.(item.stroke, r!.saved_position as number, revision, first, sentAt, r!.saved_deleted === true);
    }
  }

  private send(s: Stroke): Promise<unknown> {
    return rpc('draw_save_stroke', {
      canvas: this.canvas,
      stroke: s.id,
      stroke_group: s.group,
      part: s.part,
      kind: s.kind,
      colour: s.colour,
      width: s.width,
      points: s.points,
    });
  }

  private async failed(item: Item, e: ServerError): Promise<void> {
    if (this.closed) return;
    if (e.kind === 'refused') {
      this.failures = 0;
      this.refuse(item, e.code);
      return;
    }
    if (e.kind === 'unauthorized') {
      // A 401 straight after a refresh that worked means the sign-in is gone.
      if (!this.refreshed) {
        try {
          await refreshSession();
          this.refreshed = true;
          return;
        } catch (r) {
          if (!(r instanceof ServerError) || r.kind !== 'unreachable') {
            this.problem = 'signed-out';
            this.changed();
            return;
          }
        }
      } else {
        this.problem = 'signed-out';
        this.changed();
        return;
      }
    }
    this.problem = e.kind === 'rate' ? 'rate' : 'unreachable';
    this.changed();
    const wait =
      e.kind === 'rate' ? settings.rateWaitMs : Math.min(settings.retryMaxMs, settings.retryBaseMs * 2 ** this.failures);
    this.failures++;
    await this.sleep(wait);
  }

  /** A line the server will never take goes away whole; parts it already holds are taken back too. */
  private refuse(item: Item, code: string): void {
    if (this.closed) return;
    if (item.kind === 'undo') {
      // Nothing to take back that this person still has.
      this.remove((i) => i === item);
      this.changed();
      return;
    }
    const group = item.stroke.group;
    this.gone.add(group);
    this.remove((i) => groupOf(i) === group);
    if (this.confirmed.has(group)) this.add({ kind: 'undo', group });
    this.events.onRefused(group, code);
    this.changed();
  }
}
