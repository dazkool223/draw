import { settings } from './settings';

/**
 * The lines of other people that are arriving at this moment. A line's messages do not say who sent
 * them, so this only knows that somebody is drawing. A line stops counting with its last message,
 * with its saved strokes, when it is taken back, or after a long silence, so a phone that closed or
 * lost its connection mid-line is not drawing for ever.
 */
export class Arriving {
  private lines = new Map<string, number>();

  /** `changed` is called only when `any` turns. */
  constructor(private changed: () => void) {}

  get any(): boolean {
    return this.lines.size > 0;
  }

  heard(id: string): void {
    const had = this.any;
    clearTimeout(this.lines.get(id));
    this.lines.set(id, window.setTimeout(() => this.done(id), settings.abandonedMs));
    if (!had) this.changed();
  }

  done(id: string): void {
    if (!this.lines.has(id)) return;
    clearTimeout(this.lines.get(id));
    this.lines.delete(id);
    if (!this.any) this.changed();
  }

  /** Forgets every line, without saying so. */
  clear(): void {
    this.lines.forEach((timer) => clearTimeout(timer));
    this.lines.clear();
  }
}
