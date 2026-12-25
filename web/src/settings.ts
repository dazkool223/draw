import { RELEASE } from './release';

/** Starting values from the spec. The server's settings row replaces them when a drawing opens. */
export const settings = {
  /** Points a stored stroke may hold before it splits. */
  splitPoints: 2000,
  /** A pause longer than this is stored as this. */
  maxDtMs: 30000,
  /** A removed point must lie within this many canvas units of the kept line. */
  simplifyUnits: 5,
  /** The kept points must reproduce each removed point's moment to within this many ms. */
  simplifyMs: 50,
  replayMaxGapMs: 300,
  replayMaxTotalMs: 15000,
  /** Coming back after longer than this replays the strokes that were missed. */
  awayMs: 30000,
  /** How long a request may take before the server counts as not answering. */
  requestTimeoutMs: 15000,
  /** Waits before a failed save is sent again: doubling from the first, up to the second. */
  retryBaseMs: 1000,
  retryMaxMs: 15000,
  /** The wait after the server says lines are coming too fast. */
  rateWaitMs: 4000,
  /** Unsaved work shows a status only after this long. */
  statusDelayMs: 1000,
  /** An open drawing compares its revision with the database this often while the page is visible. */
  followMs: 30000,
  /** The longest a fetch waits for a save's answer, which usually makes the fetch unnecessary. */
  holdMs: 1000,
  /** How long clearing waits for this person's own lines to be saved. */
  clearWaitMs: 5000,
  /** How often the points of a line being drawn are sent. */
  updatesPerSecond: 10,
  /** How far behind another person's line is played, to absorb uneven arrival. */
  smoothingDelayMs: 100,
  /** A live line that stays silent and unsaved this long is taken off. */
  abandonedMs: 10000,
  /** A finished line that plays this far behind is shown whole. */
  behindMs: 2000,
  /** The shortest wait before the live channel is joined again; later waits are multiples of it. */
  liveRetryMs: 1000,
  /** How many people may draw at once. The database enforces it; here it is only for the message. */
  peopleAtOnce: 2,
  /** A place to draw is freed after this long without drawing. */
  placeIdleMs: 30000,
  /** A line waits this long to hear whether there is a place, and is then kept. */
  placeWaitMs: 3000,
  /** A slowed phone doubles its rate again after each such stretch without being cut off. */
  slowStepMs: 60000,
  /** The widgets' picture is sent after this long without a change, and is this many pixels wide and high. */
  pictureQuietMs: 5000,
  pictureSize: 512,
  /** One line in this many is measured. */
  measureOneIn: 10,
  /** How long measurements wait to be sent together. */
  measureSendMs: 10000,
};

/** False when the settings row asks for no replay of missed strokes. */
export let autoReplay = true;

/** The oldest version the server still works with, and where to get the newest app. */
export let oldest = 1;
export let appLink: string | null = null;

/** This page or app is older than the server allows. */
export const outdated = (): boolean => RELEASE < oldest;

// ?name=value overrides any of the above, so tests can force a split or a short replay.
const fromUrl = new Set<string>();
for (const [k, v] of new URLSearchParams(location.search)) {
  const n = Number(v);
  if (k in settings && Number.isFinite(n) && n > 0) {
    (settings as Record<string, number>)[k] = n;
    fromUrl.add(k);
  }
}

const CACHE_KEY = 'draw.settings';

/** The columns of the draw_settings row this page uses, with the range the database allows. */
const RANGES = {
  points_before_split: [200, 5000],
  longest_replay_seconds: [0, 60],
  updates_per_second: [1, 30],
  smoothing_delay_ms: [0, 500],
  abandoned_line_seconds: [3, 60],
  people_drawing_at_once: [1, 5],
  place_idle_seconds: [10, 300],
  oldest_version: [1, 10000],
  picture_quiet_seconds: [1, 60],
  picture_size: [256, 1024],
} as const;
type Row = Partial<Record<keyof typeof RANGES, number>> & { app_link?: string };

/** Keeps only the values that are whole numbers inside their allowed range. */
function valid(raw: unknown): Row {
  const out: Row = {};
  if (typeof raw !== 'object' || raw === null) return out;
  for (const [key, [lo, hi]] of Object.entries(RANGES)) {
    const v = (raw as Record<string, unknown>)[key];
    if (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi) out[key as keyof typeof RANGES] = v;
  }
  const link = (raw as Record<string, unknown>).app_link;
  if (typeof link === 'string' && /^https:\/\/[^\s"<>]{1,300}$/.test(link)) out.app_link = link;
  return out;
}

function apply(row: Row): void {
  oldest = row.oldest_version ?? 1;
  appLink = row.app_link ?? null;
  if (row.points_before_split !== undefined && !fromUrl.has('splitPoints')) settings.splitPoints = row.points_before_split;
  // 0 turns off automatic replay; the Replay button then keeps the built-in 15 s.
  if (row.longest_replay_seconds !== undefined) autoReplay = row.longest_replay_seconds > 0;
  if (row.longest_replay_seconds !== undefined && !fromUrl.has('replayMaxTotalMs'))
    settings.replayMaxTotalMs = row.longest_replay_seconds > 0 ? row.longest_replay_seconds * 1000 : 15000;
  if (row.updates_per_second !== undefined && !fromUrl.has('updatesPerSecond')) settings.updatesPerSecond = row.updates_per_second;
  if (row.smoothing_delay_ms !== undefined && !fromUrl.has('smoothingDelayMs')) settings.smoothingDelayMs = row.smoothing_delay_ms;
  if (row.abandoned_line_seconds !== undefined && !fromUrl.has('abandonedMs')) settings.abandonedMs = row.abandoned_line_seconds * 1000;
  if (row.people_drawing_at_once !== undefined && !fromUrl.has('peopleAtOnce')) settings.peopleAtOnce = row.people_drawing_at_once;
  if (row.picture_quiet_seconds !== undefined && !fromUrl.has('pictureQuietMs')) settings.pictureQuietMs = row.picture_quiet_seconds * 1000;
  if (row.picture_size !== undefined && !fromUrl.has('pictureSize')) settings.pictureSize = row.picture_size;
  if (row.place_idle_seconds !== undefined && !fromUrl.has('placeIdleMs')) settings.placeIdleMs = row.place_idle_seconds * 1000;
}

/** Uses the last row read, or the built-in values when there is none. */
export function applyCachedSettings(): void {
  try {
    apply(valid(JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null')));
  } catch {
    // Unreadable cache: the built-in values stay.
  }
}

/** Uses a freshly read row, ignoring bad values, and remembers the good ones for next time. */
export function applyServerSettings(raw: unknown): void {
  const row = valid(raw);
  // A value that was bad this time falls back to the one remembered, not to the built-in one.
  let cached: Row = {};
  try {
    cached = valid(JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null'));
  } catch {
    // Nothing remembered.
  }
  const merged = { ...cached, ...row };
  apply(merged);
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(merged));
  } catch {
    // Storage full or blocked: the values still apply for this visit.
  }
}
