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

/** The ordered strokes. Knows nothing about drawing or input. */
export class Document {
  private list: Stroke[] = [];
  private listeners: Array<(added: Stroke) => void> = [];

  get strokes(): readonly Stroke[] {
    return this.list;
  }

  add(stroke: Stroke): void {
    this.list.push(stroke);
    this.listeners.forEach((l) => l(stroke));
  }

  onAdd(fn: (added: Stroke) => void): void {
    this.listeners.push(fn);
  }
}
