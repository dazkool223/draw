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
}

export type DocChange =
  | { type: 'add'; stroke: Stroke }
  | { type: 'remove'; strokes: Stroke[] }
  | { type: 'reset' };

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
    this.list = strokes.slice();
    this.emit({ type: 'reset' });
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
