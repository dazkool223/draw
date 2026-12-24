export const CANVAS_UNITS = 10000;

export interface Stroke {
  id: string;
  /**
   * A line longer than the split limit is stored as several strokes sharing one group (the id of
   * the first part), numbered by `part`. They sit next to each other in order and share a join point.
   */
  group: string;
  part: number;
  kind: 'pen' | 'eraser';
  colour: string;
  /** Line width in canvas units, so strokes look the same on every screen. */
  width: number;
  /** Flat triples: x, y (integers 0..10000), ms since the previous point (0 to 30000). */
  points: number[];
  /**
   * The place in the stacking order, given by the database when the stroke is first saved and
   * never changed. Undefined while the stroke is not confirmed: it then sits above all the others.
   */
  position?: number;
  /** Who drew it and when it last changed, on strokes read from the database. A stroke without them was drawn here. */
  author?: string | null;
  revision?: number;
}

/** What the database told the page: lines to add (or to give a position), places to give, ids to remove. */
export interface Merge {
  /** Lines with a position. One already here only gets its position; one not here is added. */
  put?: Stroke[];
  /** Positions for lines already here. A line that is not here is left out, so an undone line stays gone. */
  place?: Array<[id: string, position: number]>;
  remove?: string[];
}

export type DocChange =
  | { type: 'add'; stroke: Stroke }
  | { type: 'remove'; strokes: Stroke[] }
  /**
   * Lines arriving from the database. `flipped` lists pairs [x, y] that were drawn in the other
   * order before, so a view can tell whether the picture has to be drawn again.
   */
  | { type: 'merge'; added: Stroke[]; removed: Stroke[]; flipped: Array<[Stroke, Stroke]> }
  | { type: 'reset' };

/** Positioned lines by position, then unconfirmed ones in the order they were drawn. */
function byPlace(a: Stroke, b: Stroke): number {
  if (a.position === undefined) return b.position === undefined ? 0 : 1;
  return b.position === undefined ? -1 : a.position - b.position;
}

/** The ordered strokes. Knows nothing about drawing or input. */
export class Document {
  private list: Stroke[] = [];
  private listeners: Array<(c: DocChange) => void> = [];

  get strokes(): readonly Stroke[] {
    return this.list;
  }

  add(stroke: Stroke): void {
    this.list.push(stroke);
    this.emit({ type: 'add', stroke });
  }

  /** Replaces everything in one change, so listeners redraw once however many strokes there are. */
  replaceAll(strokes: Stroke[]): void {
    this.list = strokes.slice().sort(byPlace);
    this.emit({ type: 'reset' });
  }

  /**
   * Applies a batch from the database in one change, however many lines it holds. Doing it twice
   * changes nothing the second time, so a batch that arrives again is harmless. It never counts as
   * drawn by this person: only `add` does.
   */
  merge(batch: Merge): void {
    const byId = new Map(this.list.map((s) => [s.id, s]));
    const removed: Stroke[] = [];
    for (const id of batch.remove ?? []) {
      const s = byId.get(id);
      if (s) {
        removed.push(s);
        byId.delete(id);
      }
    }
    const placed: Stroke[] = [];
    const added: Stroke[] = [];
    for (const [id, position] of batch.place ?? []) {
      const s = byId.get(id);
      if (s && s.position === undefined) {
        s.position = position;
        placed.push(s);
      }
    }
    for (const row of batch.put ?? []) {
      if (row.position === undefined) continue;
      const s = byId.get(row.id);
      if (!s) {
        const copy = { ...row };
        byId.set(copy.id, copy);
        added.push(copy);
      } else {
        // Cleared and restored since it was read: the later revision says so. One drawn here has none.
        if (s.revision !== undefined) s.revision = row.revision;
        if (s.position === undefined) {
          s.position = row.position;
          placed.push(s);
        }
      }
    }
    if (!removed.length && !placed.length && !added.length) return;
    const before = new Map(this.list.map((s, i) => [s, i]));
    // The map keeps the old order with the new lines last, and the sort is stable, so lines that are not confirmed stay in drawing order.
    this.list = [...byId.values()].sort(byPlace);
    this.emit({ type: 'merge', added: added.sort(byPlace), removed, flipped: removed.length ? [] : this.flips(placed, before) });
  }

  /** Pairs of lines that were already here whose order changed because one of them got its position. */
  private flips(placed: Stroke[], before: Map<Stroke, number>): Array<[Stroke, Stroke]> {
    if (!placed.length) return [];
    const now = new Map(this.list.map((s, i) => [s, i]));
    const out: Array<[Stroke, Stroke]> = [];
    for (const m of placed) {
      for (const x of this.list) {
        if (x === m || !before.has(x)) continue;
        if (before.get(m)! < before.get(x)! !== now.get(m)! < now.get(x)!) out.push([x, m]);
      }
    }
    return out;
  }

  /** Removes one stroke by id, whoever drew it. Returns false when there is no such stroke. */
  remove(id: string): boolean {
    const i = this.list.findIndex((s) => s.id === id);
    if (i < 0) return false;
    this.emit({ type: 'remove', strokes: this.list.splice(i, 1) });
    return true;
  }

  /** Removes every part of one line in one step. */
  removeGroup(group: string): boolean {
    const gone = this.list.filter((s) => s.group === group);
    if (!gone.length) return false;
    this.list = this.list.filter((s) => s.group !== group);
    this.emit({ type: 'remove', strokes: gone });
    return true;
  }

  onChange(fn: (c: DocChange) => void): void {
    this.listeners.push(fn);
  }

  private emit(c: DocChange): void {
    this.listeners.forEach((l) => l(c));
  }
}
