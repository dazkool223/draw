import type { Stroke } from './document';

/** One thing still to be sent: a part of a line, or an undone line. */
export type Entry = { kind: 'save'; stroke: Stroke } | { kind: 'undo'; group: string };

/** An entry as kept on the phone, for one person and one drawing. */
export type Stored = Entry & {
  user: string;
  canvas: string;
  /** The stroke id or the undone group. */
  ref: string;
  /** The drawing's name. */
  name: string;
  /** Sends go out in this order. */
  seq: number;
};

/** What the save queue of one drawing keeps its items in. */
export interface Store {
  put(entry: Entry, name: string): void;
  delete(entry: Entry): void;
  /** Whether the entry is still kept, or null when storage cannot say. */
  has(entry: Entry): Promise<boolean | null>;
}

/** Storage that has not answered in this long is given up on, so the page is never held up by it. */
const WAIT_MS = 2000;
const ITEMS = 'items';

/**
 * A copy without a place in the order, which only the database gives. Made at once, because Safari
 * reads what it stores a moment later, and the line on the canvas may have its place by then.
 */
const unplaced = (e: Entry): Entry => (e.kind === 'save' ? { kind: 'save', stroke: { ...e.stroke, position: undefined } } : e);
const refOf = (e: Entry) => (e.kind === 'save' ? e.stroke.id : e.group);
const keyOf = (user: string, canvas: string, e: Entry) => [user, canvas, e.kind, refOf(e)];

/** A read's reply, or null when storage takes too long over it. */
async function inTime<T>(read: Promise<T | null>): Promise<T | null> {
  let timer = 0;
  const reply = await Promise.race([read, new Promise<null>((resolve) => (timer = window.setTimeout(resolve, WAIT_MS, null)))]);
  clearTimeout(timer);
  return reply;
}

/**
 * Keeps what is not yet sent in IndexedDB, so that it survives the page being closed. Nothing here
 * ever throws: when storage cannot be used the page works from memory, and `safe` says so.
 */
export class Outbox {
  private opened: Promise<IDBDatabase | null> | null = null;
  private lastSeq = 0;
  /** Writes not yet finished. */
  private writing = 0;
  /** Entries that should be kept and could not be. */
  private unkept = new Set<string>();

  constructor(private changed: () => void) {}

  /** True when everything put so far is on the phone. */
  get safe(): boolean {
    return this.writing === 0 && this.unkept.size === 0;
  }

  /** Everything kept for one person, oldest first. */
  async load(user: string): Promise<Stored[]> {
    // [user] sorts before every key of that person, and [user, []] after all of them.
    const read = this.run('readonly', (s) => s.getAll(IDBKeyRange.bound([user], [user, []])));
    const reply = await inTime(read);
    const items = ((reply?.value ?? []) as Stored[]).sort((a, b) => a.seq - b.seq).map((i) => ({ ...i, ...unplaced(i) }) as Stored);
    // New entries must sort after the restored ones, whatever the phone's clock does.
    for (const i of items) this.lastSeq = Math.max(this.lastSeq, i.seq);
    return items;
  }

  /** The store for one person's lines on one drawing. */
  for(user: string, canvas: string): Store {
    return {
      put: (entry, name) => {
        this.lastSeq = Math.max(this.lastSeq + 1, Date.now());
        const record = { ...unplaced(entry), user, canvas, ref: refOf(entry), name, seq: this.lastSeq };
        const key = keyOf(user, canvas, entry).join();
        this.write(
          (s) => s.put(record),
          (kept) => (kept ? this.unkept.delete(key) : this.unkept.add(key)),
        );
      },
      delete: (entry) => {
        const key = keyOf(user, canvas, entry);
        // Writes finish in order, so this comes after the put it undoes, kept or not.
        this.write(
          (s) => s.delete(key),
          () => this.unkept.delete(key.join()),
        );
      },
      has: async (entry) => {
        const reply = await inTime(this.run('readonly', (s) => s.count(keyOf(user, canvas, entry))));
        return reply ? (reply.value as number) > 0 : null;
      },
    };
  }

  private write(op: (s: IDBObjectStore) => IDBRequest, done: (kept: boolean) => void): void {
    this.writing++;
    void this.run('readwrite', op).then((reply) => {
      this.writing--;
      done(reply !== null);
      this.changed();
    });
  }

  private open(): Promise<IDBDatabase | null> {
    return (this.opened ??= new Promise((resolve) => {
      let settled = false;
      const settle = (db: IDBDatabase | null) => {
        if (settled) return void db?.close();
        settled = true;
        clearTimeout(timer);
        resolve(db);
      };
      const timer = window.setTimeout(() => settle(null), WAIT_MS);
      try {
        const request = indexedDB.open('draw-outbox', 1);
        request.onupgradeneeded = () => request.result.createObjectStore(ITEMS, { keyPath: ['user', 'canvas', 'kind', 'ref'] });
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => db.close();
          settle(db);
        };
        request.onerror = request.onblocked = () => settle(null);
      } catch {
        settle(null);
      }
    }));
  }

  /** One transaction, or null when it did not happen. Calls are carried out in the order they were made. */
  private run(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest, retried = false): Promise<{ value: unknown } | null> {
    const opened = this.open();
    return opened.then(
      (db) =>
        new Promise((resolve) => {
          if (!db) return resolve(null);
          let tx: IDBTransaction;
          try {
            tx = db.transaction(ITEMS, mode);
          } catch {
            // The connection is gone, as an iPhone does to a page in the background: open a new one,
            // once for everybody who was waiting on the old one.
            if (retried) return resolve(null);
            if (this.opened === opened) this.opened = null;
            return resolve(this.run(mode, op, true));
          }
          try {
            const request = op(tx.objectStore(ITEMS));
            tx.oncomplete = () => resolve({ value: request.result });
            tx.onabort = () => resolve(null);
          } catch {
            resolve(null);
          }
        }),
    );
  }
}
