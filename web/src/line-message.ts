import { CANVAS_UNITS, type Stroke } from './document';
import { COLOURS, ERASER_SIZES, PEN_SIZES } from './toolbar';

/** The shortest and longest time between messages: 30 and 1 a second. */
export const EVERY_MS = [33, 1000] as const;
/** The most points one message carries. */
export const MESSAGE_POINTS = 500;
/** The latest moment in a line that a point may carry: a day. */
export const MAX_LINE_MS = 24 * 60 * 60 * 1000;

/** The furthest off a time may be, which is more than any request may take. */
const MAX_GIVE_MS = 60000;

/** A piece of a line that is being drawn, as sent between phones. */
export interface LineMessage {
  /** The id the saved line will have (its group). */
  id: string;
  kind: Stroke['kind'];
  colour: string;
  width: number;
  /** Where the first point here comes in the line, counting from 0. */
  n: number;
  /** Flat triples: x, y, ms since the line began. */
  points: number[];
  /** The ms between this phone's messages, which grows when it is slowed. Older pages leave it out. */
  every?: number;
  /**
   * Only with the start of a line that is measured: the server's time when the finger touched the
   * paper, as this phone estimates it, and how many ms that may be off.
   */
  at?: number;
  give?: number;
  /** Only on the last message: where the finger left, and how many strokes the line was saved as. */
  end?: { x: number; y: number; parts: number };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const whole = (v: unknown, lo: number, hi: number): v is number => Number.isSafeInteger(v) && (v as number) >= lo && (v as number) <= hi;

const offered = (kind: unknown, colour: unknown, width: unknown): boolean =>
  kind === 'pen'
    ? PEN_SIZES.some(([, w]) => w === width) && COLOURS.some(([, c]) => c === colour)
    : kind === 'eraser' && colour === '#ffffff' && ERASER_SIZES.some(([, w]) => w === width);

/**
 * The message, or null when any part of it is not as it should be. It came from another phone, so
 * nothing in it is trusted before this has passed it.
 */
export function readLine(raw: unknown): LineMessage | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const { id, kind, colour, width, n, points, every, at, give, end } = raw as Record<string, unknown>;
  if (typeof id !== 'string' || !UUID.test(id) || !offered(kind, colour, width) || !whole(n, 0, Number.MAX_SAFE_INTEGER)) return null;
  if (every !== undefined && !whole(every, ...EVERY_MS)) return null;
  if ((at !== undefined || give !== undefined) && !(whole(at, 0, Number.MAX_SAFE_INTEGER) && whole(give, 0, MAX_GIVE_MS))) return null;
  if (!Array.isArray(points) || points.length % 3 !== 0 || points.length > MESSAGE_POINTS * 3) return null;
  let last = 0;
  for (let i = 0; i < points.length; i += 3) {
    if (!whole(points[i], 0, CANVAS_UNITS) || !whole(points[i + 1], 0, CANVAS_UNITS) || !whole(points[i + 2], last, MAX_LINE_MS)) return null;
    last = points[i + 2];
  }
  const line = { id: id.toLowerCase(), kind: kind as Stroke['kind'], colour: colour as string, width: width as number, n, points: points as number[], ...(every !== undefined && { every: every as number }), ...(at !== undefined && { at: at as number, give: give as number }) };
  if (end === undefined) return points.length ? line : null;
  if (typeof end !== 'object' || end === null) return null;
  const { x, y, parts } = end as Record<string, unknown>;
  if (!whole(x, 0, CANVAS_UNITS) || !whole(y, 0, CANVAS_UNITS) || !whole(parts, 1, 1001)) return null;
  return { ...line, end: { x, y, parts } };
}
