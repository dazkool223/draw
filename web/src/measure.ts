/**
 * What the owner gets to see of the test: how fast lines appear, how long drawings take to open, and
 * errors. An entry holds a kind and numbers, or for an error fixed words. Text that could hold
 * something a person wrote never comes in here, not even the message of an error.
 */
import { inApp } from './bridge';
import { newId } from './ids';
import { settings } from './settings';

declare const __VERSION__: string;
/** The day this page was built, and the commit. */
export const VERSION = __VERSION__;

interface Entry {
  id: string;
  /** Date.now() when it happened. */
  time: number;
  kind: 'line' | 'open' | 'error';
  ms?: number;
  give_ms?: number;
  what?: string;
}

/** Resolves to true when the entries are dealt with, and false when they should be sent again later. */
type Send = (body: { version: string; phone: string; device: string; entries: object[] }) => Promise<boolean>;

const KEPT_KEY = 'draw.measured';
const DEVICE_KEY = 'draw.device';
/** The most entries kept here and sent at once. */
const MOST = 50;
/** The same error is noted at most this often, and this many errors in one visit. */
const REPEAT_MS = 60000;
const MAX_ERRORS = 40;

let queue: Entry[] = [];
let on = false;
let send: Send | null = null;
let sending = false;
let timer = 0;
let errors = 0;
const noted = new Map<string, number>();

function phone(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/.test(ua)) return 'iphone';
  // An iPad calls itself a Mac, but no Mac has a touch screen.
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ipad';
  return /Android/.test(ua) ? 'android' : 'computer';
}

let made = '';
/** Random and used for nothing else, so it does not lead to the person. */
function device(): string {
  made ||= newId();
  try {
    const kept = localStorage.getItem(DEVICE_KEY);
    if (kept) return kept;
    localStorage.setItem(DEVICE_KEY, made);
  } catch {
    // Storage is blocked: a new one each visit.
  }
  return made;
}

/** Kept on the phone too, as the most telling errors are those of a server that cannot be reached. */
function keep(): void {
  try {
    if (queue.length) localStorage.setItem(KEPT_KEY, JSON.stringify(queue));
    else localStorage.removeItem(KEPT_KEY);
  } catch {
    // Then they last as long as the page.
  }
}

/** Starts recording. Nothing leaves the phone before `sendMeasurements`. */
export function startMeasuring(): void {
  on = true;
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEPT_KEY) ?? '[]');
    // Two tabs may both send these. The server counts each id once.
    if (Array.isArray(kept)) queue = kept.slice(-MOST);
  } catch {
    // Unreadable: nothing was kept.
  }
  addEventListener('error', (e) => e.error && crashed(e.error, e.lineno, e.colno));
  addEventListener('unhandledrejection', (e) => crashed(e.reason));
  document.addEventListener('visibilitychange', () => document.hidden && void flush());
}

/** The person has signed in, after a screen that says what is recorded. */
export function sendMeasurements(how: Send): void {
  send = how;
  if (queue.length) later(settings.measureSendMs);
}

function add(entry: Omit<Entry, 'id' | 'time'>): void {
  if (!on) return;
  queue.push({ id: newId(), time: Date.now(), ...entry });
  queue = queue.slice(-MOST);
  keep();
  later(settings.measureSendMs);
}

export function noteLine(ms: number, give: number): void {
  add({ kind: 'line', ms: Math.round(ms), give_ms: Math.round(give) });
}

export function noteOpening(ms: number): void {
  add({ kind: 'open', ms: Math.round(ms) });
}

/** Only fixed words and numbers may be passed. While the phone is offline or asleep, failing is no error. */
export function noteError(...words: string[]): void {
  const what = words.join(' ');
  if (navigator.onLine === false || document.hidden || !/^[0-9A-Za-z_:. ]{1,80}$/.test(what)) return;
  const now = performance.now();
  if (errors >= MAX_ERRORS || now - (noted.get(what) ?? -Infinity) < REPEAT_MS) return;
  noted.set(what, now);
  errors++;
  add({ kind: 'error', what });
}

/** A fault in the page: what sort, and where in the page's code. The message stays out, as it may quote anything. */
function crashed(e: unknown, line = 0, column = 0): void {
  const error = e instanceof Error ? e : null;
  const name = error && /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : 'Error';
  const at = /:(\d{1,9}):(\d{1,9})\)?$/m.exec(error?.stack ?? '');
  noteError('crash', name, at ? `${at[1]}:${at[2]}` : `${line}:${column}`);
}

function later(ms: number): void {
  if (send && !timer) timer = window.setTimeout(() => void flush(), ms);
}

async function flush(): Promise<void> {
  clearTimeout(timer);
  timer = 0;
  if (!send || sending || !queue.length) return;
  sending = true;
  const batch = queue.slice();
  const now = Date.now();
  const entries = batch.map(({ time, ...rest }) => ({ ...rest, ago: Math.max(0, now - time) }));
  const done = await send({ version: (inApp() ? 'app-' : '') + VERSION, phone: phone(), device: device(), entries }).catch(() => false);
  sending = false;
  if (done) queue = queue.filter((e) => !batch.includes(e));
  keep();
  if (queue.length) later(settings.measureSendMs * (done ? 1 : 6));
}

/** Times something the person is waiting for. The answer is null if the page was hidden meanwhile. */
export function stopwatch(): () => number | null {
  const began = performance.now();
  let seen = !document.hidden;
  const hide = () => (seen = false);
  document.addEventListener('visibilitychange', hide, { once: true });
  return () => {
    document.removeEventListener('visibilitychange', hide);
    return seen ? performance.now() - began : null;
  };
}
