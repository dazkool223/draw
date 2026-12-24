import type { Stroke } from './document';
import { MAX_LINE_MS, MESSAGE_POINTS, type LineMessage } from './line-message';
import { settings } from './settings';

/** What the canvas tells about the line under the finger, as it grows. */
export interface LineHooks {
  start(line: Stroke): void;
  /** `t` is the time since the line began, in whole ms. */
  point(x: number, y: number, t: number): void;
  /** The finger lifted at x, y, and the line is saved as `parts` strokes. */
  end(x: number, y: number, parts: number): void;
  /** The line was thrown away. */
  abort(): void;
}

type Head = Pick<LineMessage, 'id' | 'kind' | 'colour' | 'width'>;

/**
 * Groups the points of the line being drawn into messages, at the rate in the settings. It knows
 * nothing of the channel: `send` takes a message, and `heard` says whether anyone would get it.
 */
export class LineSender implements LineHooks {
  private head: Head | null = null;
  private pending: number[] = [];
  /** Where the first waiting point comes in the line. */
  private n = 0;
  private timer = 0;

  constructor(private send: (message: LineMessage) => void, private heard: () => boolean) {}

  start({ id, kind, colour, width }: Stroke): void {
    this.abort();
    this.head = { id, kind, colour, width };
    this.n = 0;
    // The first message waits a whole interval too: its arrival sets how far behind the other phone plays.
    this.timer = window.setInterval(() => this.tick(), 1000 / settings.updatesPerSecond);
  }

  point(x: number, y: number, t: number): void {
    if (this.head) this.pending.push(x, y, Math.min(t, MAX_LINE_MS));
  }

  end(x: number, y: number, parts: number): void {
    if (!this.head) return;
    if (this.heard()) {
      while (this.pending.length > MESSAGE_POINTS * 3) this.flush();
      this.flush({ x, y, parts });
    }
    this.abort();
  }

  abort(): void {
    clearInterval(this.timer);
    this.head = null;
    this.pending = [];
  }

  private tick(): void {
    if (!this.pending.length) return;
    if (this.heard()) return this.flush();
    // Nobody to tell: these points are passed over, so someone who arrives gets only what follows.
    this.n += this.pending.length / 3;
    this.pending = [];
  }

  private flush(end?: LineMessage['end']): void {
    const points = this.pending.splice(0, MESSAGE_POINTS * 3);
    this.send({ ...this.head!, n: this.n, points, ...(end && { end }) });
    this.n += points.length / 3;
  }
}
