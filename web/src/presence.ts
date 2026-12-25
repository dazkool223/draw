import { looks, type Look } from './pal';
import { authed, db, ServerError, unwrap } from './server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The shortest time between two reads of the member list. */
const READ_GAP_MS = 3000;

export interface Person {
  id: string;
  nickname: string;
  look: Look;
}

/** "Sam is here", "Sam and Kim are here", "Sam, Kim and 2 others are here"; empty for nobody. */
export function hereText(names: string[]): string {
  const [a, b] = names;
  if (names.length === 0) return '';
  if (names.length === 1) return `${a} is here`;
  if (names.length === 2) return `${a} and ${b} are here`;
  const more = names.length - 2;
  return `${a}, ${b} and ${more} other${more === 1 ? '' : 's'} are here`;
}

/**
 * Who else has the drawing open. The channel's presence comes from other phones, so only its keys
 * are used, and only those that belong to members; every name comes from the database.
 */
export class Here {
  /** Members in the order they joined, with their nicknames. */
  private members = new Map<string, string>();
  private looks = new Map<string, Look>();
  private keys: string[] = [];
  private listeners = new Set<() => void>();
  private reading = false;
  private readAt = 0;
  private retry = 0;
  /** The unknown keys the member list was last read for, so one stranger is not asked about again and again. */
  private asked = '';
  private failed = false;
  private ctl = new AbortController();

  constructor(private canvas: string, private me: string) {}

  /** The other members who are here now, in the order they joined. */
  get others(): Person[] {
    const here = new Set(this.keys);
    return [...this.members].filter(([id]) => here.has(id)).map(([id, nickname]) => ({ id, nickname, look: this.looks.get(id)! }));
  }

  has(id: string): boolean {
    return this.keys.includes(id) && this.members.has(id);
  }

  /** Calls `fn` whenever the list may have changed. Returns the way to stop. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The keys the channel shows now. Anything that is not an id, and this person's own, is dropped. */
  setKeys(keys: string[]): void {
    this.keys = [...new Set(keys)].filter((k) => UUID.test(k) && k !== this.me).map((k) => k.toLowerCase());
    const unknown = this.unknown();
    if (unknown && (unknown !== this.asked || this.failed)) this.read();
    if (!unknown) this.asked = '';
    this.changed();
  }

  /** Reads the member list again, for after a reconnect. */
  refresh(): void {
    this.read();
  }

  stop(): void {
    this.ctl.abort();
    clearTimeout(this.retry);
    this.listeners.clear();
  }

  private changed(): void {
    this.listeners.forEach((fn) => fn());
  }

  private read(): void {
    if (this.reading || this.ctl.signal.aborted) return;
    const wait = this.readAt + READ_GAP_MS - Date.now();
    if (wait > 0) {
      clearTimeout(this.retry);
      this.retry = window.setTimeout(() => this.read(), wait);
      return;
    }
    this.reading = true;
    this.readAt = Date.now();
    const unknown = this.unknown();
    void this.load(unknown).finally(() => {
      this.reading = false;
      // Somebody who arrived during the read may be missing from it.
      const left = this.unknown();
      if (left && left !== unknown) this.read();
    });
  }

  /** The keys shown now that are not in the member list. */
  private unknown(): string {
    return this.keys.filter((k) => !this.members.has(k)).sort().join(',');
  }

  private async load(unknown: string): Promise<void> {
    const signal = this.ctl.signal;
    try {
      const rows = await authed(async () =>
        unwrap(await db().from('draw_members').select('user_id,joined_at').eq('canvas_id', this.canvas).order('joined_at').abortSignal(signal)),
      );
      const ids: string[] = rows.map((m: { user_id: string }) => m.user_id);
      const names = await authed(async () =>
        unwrap(await db().from('draw_profiles').select('id,nickname').in('id', ids).abortSignal(signal)),
      );
      if (signal.aborted) return;
      const nick = new Map<string, string>(names.map((p: { id: string; nickname: string }) => [p.id, p.nickname]));
      this.members = new Map(ids.map((id) => [id, nick.get(id) ?? '?']));
      this.looks = looks(ids);
      this.asked = unknown;
      this.failed = false;
      this.changed();
    } catch (e) {
      // No answer: the next change in who is here, or the next reconnect, asks again.
      if (!(e instanceof ServerError) && !signal.aborted) throw e;
      this.failed = true;
    }
  }
}
