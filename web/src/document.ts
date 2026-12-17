export const CANVAS_UNITS = 10000;

export interface Stroke {
  id: string;
  kind: 'pen' | 'eraser';
  colour: string;
  /** Line width in canvas units, so strokes look the same on every screen. */
  width: number;
  /** Flat triples: x, y (integers 0..10000), ms since the previous point. */
  points: number[];
}

export type DocChange = { type: 'add'; stroke: Stroke } | { type: 'remove'; stroke: Stroke };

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

  /** Removes by id, whoever drew it. Returns false when there is no such stroke. */
  remove(id: string): boolean {
    const i = this.list.findIndex((s) => s.id === id);
    if (i < 0) return false;
    const [stroke] = this.list.splice(i, 1);
    this.emit({ type: 'remove', stroke });
    return true;
  }

  onChange(fn: (c: DocChange) => void): void {
    this.listeners.push(fn);
  }

  private emit(c: DocChange): void {
    this.listeners.forEach((l) => l(c));
  }
}
