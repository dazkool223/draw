import { createClient, isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js';
import { inApp } from './bridge';
import { SUPABASE_KEY, SUPABASE_URL } from './config';
import { noteError } from './measure';
import { answered, noAnswer } from './net';
import { settings } from './settings';

/**
 * How a request failed, in the only ways the page tells apart:
 * unreachable (no answer, a timeout or a 5xx, so try again later), rate (too fast, wait and try
 * again), unauthorized (the sign-in needs refreshing) and refused (the server said no, for good).
 */
export type Kind = 'unreachable' | 'rate' | 'unauthorized' | 'refused';

export class ServerError extends Error {
  constructor(readonly kind: Kind, /** The server's fixed word, such as bad_stroke. */ readonly code: string) {
    super(code);
  }
}

/** The last word of the address, such as draw_save_stroke. What follows it, which holds ids, is left out. */
function noteFailure(input: RequestInfo | URL, how: string, word = ''): void {
  const name = new URL(input instanceof Request ? input.url : input).pathname.split('/').pop() ?? '';
  // Failing to measure is not worth measuring.
  if (name !== 'draw_clock' && name !== 'draw_measure') noteError(name, how, ...(word ? [word] : []));
}

/** The server's fixed word for a refusal, such as bad_stroke. A sentence is not passed on, as it may quote what was sent. */
function refusal(body: ArrayBuffer): string {
  try {
    const { message, error_code, code } = JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>;
    return [message, error_code, code].find((w): w is string => typeof w === 'string' && /^\w{1,40}$/.test(w)) ?? '';
  } catch {
    return '';
  }
}

/**
 * Every failure to get an answer, and every 5xx (a paused project answers 540), becomes a plain
 * 503. The sign-in library treats 503 as "try again later" and keeps the session, but it would
 * throw the session away for most other failures.
 */
async function timedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const ctl = new AbortController();
  const caller = init?.signal;
  const stop = () => ctl.abort();
  if (caller?.aborted) stop();
  caller?.addEventListener('abort', stop);
  const timer = setTimeout(stop, settings.requestTimeoutMs);
  const sentAt = performance.now();
  try {
    const res = await fetch(input, { ...init, signal: ctl.signal });
    if (res.status >= 500) {
      answered();
      noteFailure(input, String(res.status));
      return unreachable();
    }
    // Read in full here, so the time limit also covers a reply that stops half-way.
    const body = await res.arrayBuffer();
    answered();
    // A 401 is a sign-in that ran out, which is refreshed as a matter of course.
    if (res.status >= 400 && res.status !== 401) noteFailure(input, String(res.status), refusal(body));
    return new Response(body.byteLength ? body : null, { status: res.status, statusText: res.statusText, headers: res.headers });
  } catch (e) {
    if (caller?.aborted) throw e;
    noAnswer(sentAt);
    noteFailure(input, ctl.signal.aborted ? 'timeout' : 'no_answer');
    return unreachable();
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', stop);
  }
}

const unreachable = () =>
  new Response('{"message":"unreachable"}', { status: 503, headers: { 'content-type': 'application/json' } });

let client: SupabaseClient | null = null;

/** Waits before the live socket is opened again, in units of `liveRetryMs`, by how many tries have failed in a row. */
const SOCKET_WAITS = [1, 2, 5, 10, 30, 60];
let lastReconnect = 0;
let quick = 0;

/**
 * The library counts a socket that opened as a fresh start, so a server that accepts the
 * connection and drops it at once would be tried every first wait. Reconnects that follow each
 * other closely are counted as failures too, so such a server is asked less and less often.
 */
function socketWait(tries: number): number {
  const unit = settings.liveRetryMs;
  const now = Date.now();
  quick = now - lastReconnect < 20 * unit ? quick + 1 : 0;
  lastReconnect = now;
  return SOCKET_WAITS[Math.min(Math.max(tries, quick) - 1, SOCKET_WAITS.length - 1)] * unit;
}

/** Made on first use, so a page opened with ?local never touches the network. */
export function db(): SupabaseClient {
  client ??= createClient(SUPABASE_URL, SUPABASE_KEY, {
    global: { fetch: timedFetch },
    // The page does its own retrying, so a down server shows its message at once and not after the library's waits.
    db: { retry: false },
    // The page's own #/d/<id> hash is not a sign-in link.
    auth: { detectSessionInUrl: false },
    realtime: { reconnectAfterMs: socketWait },
  });
  return client;
}

export function failure(message: string | undefined, status: number): ServerError {
  const code = message ?? '';
  if (status === 0 || status >= 500) return new ServerError('unreachable', code);
  if (status === 429) return new ServerError('rate', code);
  if (status === 401) return new ServerError('unauthorized', code);
  return new ServerError('refused', code);
}

interface Reply<T> {
  data: T | null;
  error: { message?: string } | null;
  status: number;
}

/** The data of a reply, or a ServerError. */
export function unwrap<T>(r: Reply<T>): T {
  if (r.error) throw failure(r.error.message, r.status);
  return r.data as T;
}

export async function rpc(name: string, args: object, signal?: AbortSignal): Promise<unknown> {
  const q = db().rpc(name, args);
  return unwrap(await (signal ? q.abortSignal(signal) : q));
}

/** True when the sign-in library says the session could not be refreshed because of the network. */
export const isNetworkProblem = isAuthRetryableFetchError;

/** Refreshes the sign-in. Throws ServerError: unreachable, or refused when the server no longer knows this person. */
export async function refreshSession(): Promise<void> {
  const { error } = await db().auth.refreshSession();
  if (!error) return;
  throw isNetworkProblem(error) ? new ServerError('unreachable', '') : new ServerError('refused', 'session_lost');
}

/** What a person is told. Only plain words, and the server's own text is never shown. */
export function say(e: unknown): string {
  const code = e instanceof ServerError ? e.code : '';
  const kind = e instanceof ServerError ? e.kind : 'unreachable';
  if (kind === 'unreachable') {
    return navigator.onLine === false
      ? 'You are offline. Connect to the internet and try again.'
      : 'The test server is not answering. It may be paused: please tell the owner.';
  }
  if (kind === 'rate') return 'Too many requests at once. Please wait a moment and try again.';
  const restart = inApp() ? 'Close the app and open it' : 'Reload the page';
  if (kind === 'unauthorized') return `You were signed out. ${restart} to sign in again.`;
  switch (code) {
    case 'too_many_drawings':
      return 'You can make at most 20 drawings.';
    case 'not_approved':
      return 'Only people the owner has approved can make drawings. Ask the owner for an approval code.';
    case 'storage_full':
      return 'The space for this test is used up. Please tell the owner.';
    case 'cannot_restore':
      return 'It has already been restored, or it was cleared over 24 hours ago.';
    case 'bad_name':
      return 'Names must be 1 to 40 characters.';
    case 'anonymous_provider_disabled':
      return 'Signing in is turned off on the server. Please tell the owner.';
    case 'not_found':
      return 'This drawing does not exist, or it is not yours to open.';
    case 'session_lost':
      return `The server no longer knows this sign-in. ${restart} to start again.`;
    default:
      return 'Something went wrong. Please try again.';
  }
}

/** Runs a request; if the sign-in has run out, refreshes it and runs the request once more. */
export async function authed<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (e) {
    if (!(e instanceof ServerError) || e.kind !== 'unauthorized') throw e;
    await refreshSession();
    return request();
  }
}
