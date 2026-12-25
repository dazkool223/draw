import type { RealtimeChannel } from '@supabase/supabase-js';
import { db } from './server';
import { settings } from './settings';

export interface LiveEvents {
  /** The payload of a `changed` message from the database. Unchecked: it came over the network. */
  announce(message: unknown): void;
  /** Somebody joined, left or was removed, a role changed, or the drawing was deleted. */
  people(): void;
  /** The payload of a `line` message from another phone. Unchecked too. */
  line(message: unknown): void;
  /** The channel was joined. `again` is false the first time and true after a reconnect. */
  joined(again: boolean): void;
  /** The keys of everyone on the channel, this person included. Empty when the channel was lost. */
  present(keys: string[]): void;
  /** The server is closing the channel because this phone sent too many messages. */
  cut(): void;
  /** A join failed, or the channel was closed or its socket dropped. */
  lost(): void;
}

/**
 * The server says why it closes a channel only in words. The presence limit reads "Too many
 * presence messages per second" and is not this one.
 */
function tooMany(m: unknown): boolean {
  const { status, message } = (m ?? {}) as { status?: unknown; message?: unknown };
  return status === 'error' && typeof message === 'string' && /too many messages per second|tenant_events/i.test(message);
}

/** Waits before joining again, in units of `liveRetryMs`: a first quick try, then calmer ones. */
const WAITS = [1, 5, 15, 30, 60];
/** How many joins in a row may fail before the channel is dropped and joined again later. */
const FAILURES = 3;
/** A channel that stayed joined this many units has earned a fresh start. */
const STABLE = 10;

/** Channels being left, so that the same topic is not joined again before the server has seen the leave. */
const leaving = new Map<string, Promise<unknown>>();

/**
 * One drawing's private channel: the database's `changed` messages, the lines being drawn, and who
 * else is here. It never shows an error, because a line being drawn is only a preview and all else
 * it brings is also found by the follower's regular check. The library already rejoins after a lost connection or a refused join (after 1, 2 and 5
 * seconds, then every 10), and it never rejoins a channel the server closed. So after a few failed
 * joins in a row, or a close, the channel is dropped and a new one is joined after a growing wait.
 */
export class Live {
  private channel: RealtimeChannel | null = null;
  private timer = 0;
  private stable = 0;
  private failures = 0;
  private rounds = 0;
  private joinedBefore = false;
  private stopped = false;
  private topic: string;

  constructor(canvas: string, private me: string, private events: LiveEvents) {
    this.topic = `draw:${canvas}`;
    addEventListener('online', this.nudge);
  }

  start(): void {
    void this.open();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    clearTimeout(this.stable);
    removeEventListener('online', this.nudge);
    this.release();
  }

  /** True when a message would go out on the socket now. */
  get canSend(): boolean {
    return this.channel?.state === 'joined' && db().realtime.isConnected();
  }

  /** Sends a piece of the line being drawn, or does nothing. */
  sendLine(message: object): void {
    // Only over the socket: with no socket, send() would quietly post over HTTP instead.
    if (!this.canSend) return;
    try {
      void this.channel!.send({ type: 'broadcast', event: 'line', payload: message }).catch(() => {});
    } catch {
      // A preview that could not be sent is not missed: the saved line follows.
    }
  }

  /** The network is back: join now instead of waiting out the rest of a long wait. */
  private nudge = (): void => {
    if (this.stopped || this.channel) return;
    clearTimeout(this.timer);
    this.rounds = 0;
    void this.open();
  };

  private async open(): Promise<void> {
    if (this.stopped || this.channel) return;
    await leaving.get(this.topic);
    // The channel joins with the token the client last learned. It may have run out while nothing was open.
    try {
      await db().realtime.setAuth();
    } catch {
      // The old token is tried; a refusal is handled like any other.
    }
    if (this.stopped || this.channel) return;
    try {
      const ch = db().channel(this.topic, { config: { private: true, presence: { key: this.me, enabled: true } } });
      ch.on('broadcast', { event: 'changed' }, (m) => this.events.announce(m.payload));
      ch.on('broadcast', { event: 'people' }, () => this.channel === ch && this.events.people());
      ch.on('broadcast', { event: 'line' }, (m) => this.channel === ch && this.events.line(m.payload));
      ch.on('presence', { event: 'sync' }, () => this.channel === ch && this.events.present(Object.keys(ch.presenceState())));
      ch.on('system', {}, (m) => this.channel === ch && tooMany(m) && this.events.cut());
      this.channel = ch;
      ch.subscribe((status) => this.said(ch, status));
    } catch {
      this.release();
      this.later();
    }
  }

  private said(ch: RealtimeChannel, status: string): void {
    if (ch !== this.channel || this.stopped) return;
    if (status === 'SUBSCRIBED') {
      clearTimeout(this.stable);
      this.stable = window.setTimeout(() => (this.failures = this.rounds = 0), STABLE * settings.liveRetryMs);
      const again = this.joinedBefore;
      this.joinedBefore = true;
      // Joining again is a new presence for the server, so it is told again.
      void ch.track({ here: true }).catch(() => {});
      this.events.joined(again);
    } else {
      this.events.lost();
      // Otherwise the library joins again by itself.
      if (status === 'CLOSED' || ++this.failures >= FAILURES) {
        this.release();
        this.events.present([]);
        this.later();
      }
    }
  }

  private later(): void {
    clearTimeout(this.stable);
    const wait = WAITS[Math.min(this.rounds++, WAITS.length - 1)] * settings.liveRetryMs;
    this.timer = window.setTimeout(() => void this.open(), wait);
  }

  /** Leaves the channel, if there is one. */
  private release(): void {
    const ch = this.channel;
    this.channel = null;
    if (!ch) return;
    const done = db()
      .removeChannel(ch)
      .catch(() => {})
      .finally(() => leaving.get(this.topic) === done && leaving.delete(this.topic));
    leaving.set(this.topic, done);
  }
}
