import type { Stroke } from './document';
import { UNDO_LIMIT } from './undo';
import { ServerError, db, refreshSession, rpc, unwrap } from './server';
import { settings } from './settings';

const PAGE = 1000;

export interface Loaded {
  name: string;
  /** The saved lines in the order the database gave them. */
  strokes: Stroke[];
  /** This person's last lines, oldest first. */
  mine: string[];
}

/**
 * Reads a drawing: its name, every line not taken back, in pages (PostgREST sends at most 1000
 * rows at a time) and this person's own last lines. Throws ServerError; resolves with null if
 * `signal` was aborted, so a drawing that was left never reaches the next one.
 */
export async function loadDrawing(canvas: string, me: string, signal: AbortSignal): Promise<Loaded | null> {
  try {
    const named = unwrap(await db().from('draw_canvases').select('name').eq('id', canvas).limit(1).abortSignal(signal));
    if (!named?.length) throw new ServerError('refused', 'not_found');
    const strokes: Stroke[] = [];
    let last = -1;
    for (;;) {
      const rows = unwrap(
        await db()
          .from('draw_strokes')
          .select('id,group_id,part,kind,colour,width,points,position')
          .eq('canvas_id', canvas)
          .eq('deleted', false)
          .gt('position', last)
          .order('position')
          .limit(PAGE)
          .abortSignal(signal),
      );
      for (const r of rows ?? []) {
        strokes.push({ id: r.id, group: r.group_id, part: r.part, kind: r.kind, colour: r.colour, width: r.width, points: r.points });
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
    if (signal.aborted) return null;
    const shown = new Set(strokes.map((s) => s.group));
    const mine = (lines ?? []).map((l) => l.group_id as string).filter((g) => shown.has(g)).reverse();
    return { name: named[0].name, strokes, mine };
  } catch (e) {
    if (signal.aborted) return null;
    throw e;
  }
}

type Item = { kind: 'save'; stroke: Stroke; sent: boolean } | { kind: 'undo'; group: string };
const groupOf = (i: Item) => (i.kind === 'save' ? i.stroke.group : i.group);

export type Problem = 'unreachable' | 'rate' | 'signed-out';

export interface SyncEvents {
  /** The queue or the problem changed. */
  onChange(): void;
  /** The server refused a line for good: it and the rest of its parts are gone from the queue. */
  onRefused(group: string, code: string): void;
}

/**
 * Saves one drawing's lines in order, one request at a time. An item leaves the queue only when
 * the server confirms it, and every request can safely be sent again, so a lost reply costs
 * nothing. Undo is queued behind the saves it must follow, so it never races them. The queue
 * lives here and not in the strokes, and goes on while another screen is open.
 */
export class Sync {
  private queue: Item[] = [];
  /** Groups with at least one part the server confirmed. */
  private confirmed = new Set<string>();
  /** Groups undone or refused this visit. They never come back, whatever an older read of the drawing says. */
  private gone = new Set<string>();
  private running = false;
  private wake: (() => void) | null = null;
  private failures = 0;
  private refreshed = false;
  problem: Problem | null = null;

  constructor(readonly canvas: string, readonly name: string, private events: SyncEvents) {}

  get unsaved(): boolean {
    return this.queue.length > 0;
  }

  /** Lines not yet confirmed, for putting back when the drawing is opened again. */
  get pending(): Stroke[] {
    return this.queue.flatMap((i) => (i.kind === 'save' ? [i.stroke] : []));
  }

  isGone(group: string): boolean {
    return this.gone.has(group);
  }

  save(stroke: Stroke): void {
    this.queue.push({ kind: 'save', stroke, sent: false });
    this.changed();
    void this.pump();
  }

  /** Takes a line back. Parts not sent leave the queue; if the server may have any part, it is told. */
  undo(group: string): void {
    this.gone.add(group);
    const had = this.queue.some((i) => groupOf(i) === group);
    const maySaved = this.confirmed.has(group) || this.queue.some((i) => i.kind === 'save' && i.sent && i.stroke.group === group);
    this.queue = this.queue.filter((i) => !(i.kind === 'save' && !i.sent && i.stroke.group === group));
    // A line found in neither the queue nor the confirmed set was loaded from the server.
    if (maySaved || !had) this.queue.push({ kind: 'undo', group });
    this.changed();
    void this.pump();
  }

  /** Sends again now instead of waiting. */
  retryNow(): void {
    this.wake?.();
    void this.pump();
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
      while (this.queue.length && this.problem !== 'signed-out') {
        const item = this.queue[0];
        if (item.kind === 'save') item.sent = true;
        try {
          await (item.kind === 'save' ? this.send(item.stroke) : rpc('draw_undo_line', { canvas: this.canvas, stroke_group: item.group }));
        } catch (e) {
          if (!(e instanceof ServerError)) throw e;
          await this.failed(item, e);
          continue;
        }
        if (item.kind === 'save') this.confirmed.add(item.stroke.group);
        this.queue.shift();
        this.failures = 0;
        this.refreshed = false;
        this.problem = null;
        this.changed();
      }
    } finally {
      this.running = false;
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
    if (item.kind === 'undo') {
      // Nothing to take back that this person still has.
      this.queue.shift();
      this.changed();
      return;
    }
    const group = item.stroke.group;
    this.gone.add(group);
    this.queue = this.queue.filter((i) => groupOf(i) !== group);
    if (this.confirmed.has(group)) this.queue.push({ kind: 'undo', group });
    this.events.onRefused(group, code);
    this.changed();
  }
}
