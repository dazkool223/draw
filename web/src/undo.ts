export const UNDO_LIMIT = 20;

/**
 * Ids of this person's most recent strokes. Pushing past the limit forgets the oldest, and
 * undoing never brings an older one back, so only the 20 latest strokes can ever be undone.
 */
export class UndoStack {
  private ids: string[] = [];

  push(id: string): void {
    this.ids.push(id);
    if (this.ids.length > UNDO_LIMIT) this.ids.shift();
  }

  pop(): string | undefined {
    return this.ids.pop();
  }

  get canUndo(): boolean {
    return this.ids.length > 0;
  }
}
