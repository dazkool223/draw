import type { Stroke } from './document';
import { EVERY_MS, MAX_LINE_MS, MESSAGE_POINTS, type LineMessage } from './line-message';
import type { Moment } from './clock';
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
 * Groups the points of the line being drawn into messages, at the rate given. It knows nothing of
 * the channel: `send` takes a message, and `heard` says whether anyone would get it. While held,
 * nothing is sent: points wait with their own times until release() or discard().
 */
export class LineSender implements LineHooks {
  private head: Head | null = null;
  private pending: number[] = [];
  /** Where the first waiting point comes in the line. */
  private n = 0;
  /** When the line began, if it is one that is measured. */
  private began: Moment | null = null;
  private timer = 0;
  /** The ms between ticks of the timer. */
  private period = 0;
  private holding = false;
  /** Messages of lines that finished while held. */
  private parked: LineMessage[] = [];
  /** A tick passed while the line under way was held, so its points are due. */
  private overdue = false;

  constructor(
    private send: (message: LineMessage) => void,
    private heard: () => boolean,
    private rate: () => number = () => settings.updatesPerSecond,
  ) {}

  start({ id, kind, colour, width }: Stroke, began: Moment | null = null): void {
    this.abort();
    this.began = began;
    this.head = { id, kind, colour, width };
    this.n = 0;
    // The first message waits a whole interval too: its arrival sets how far behind the other phone plays.
    this.run();
  }

  hold(): void {
    this.holding = true;
  }

  release(): void {
    this.holding = false;
    const waiting = this.parked.splice(0);
    if (this.heard()) waiting.forEach((message) => this.send(message));
    if (this.overdue && this.pending.length && this.heard()) {
      this.flush();
      this.run();
    }
    this.overdue = false;
  }

  /** Throws away everything held, and the line under way. */
  discard(): void {
    this.holding = false;
    this.parked = [];
    this.abort();
  }

  /** A line was taken back: whatever of it is still waiting is not sent. */
  drop(id: string): void {
    this.parked = this.parked.filter((message) => message.id !== id);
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
    this.overdue = false;
  }

  private run(): void {
    clearInterval(this.timer);
    this.period = 1000 / this.rate();
    this.timer = window.setInterval(() => this.tick(), this.period);
  }

  private tick(): void {
    // The rate can change in the middle of a line.
    if (this.period !== 1000 / this.rate()) this.run();
    if (!this.pending.length) return;
    if (this.heard()) {
      if (this.holding) this.overdue = true;
      else this.flush();
      return;
    }
    // Nobody to tell: these points are passed over, so someone who arrives gets only what follows.
    this.n += this.pending.length / 3;
    this.pending = [];
  }

  private flush(end?: LineMessage['end']): void {
    const points = this.pending.splice(0, MESSAGE_POINTS * 3);
    const every = Math.min(EVERY_MS[1], Math.max(EVERY_MS[0], Math.round(1000 / this.rate())));
    const message = { ...this.head!, n: this.n, points, every, ...(this.n === 0 && this.began), ...(end && { end }) };
    if (this.holding) this.parked.push(message);
    else this.send(message);
    this.n += points.length / 3;
  }
}
