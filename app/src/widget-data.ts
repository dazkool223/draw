import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import canvas from './canvas.json';
import { after, readSaved, UNSET, type Answer, type Saved } from './widget-rules';

const KEY = 'widget-key';
const DEVICE = 'widget-device';
/** Android gives a widget's check 30 seconds in all. */
const PATIENCE_MS = 12_000;

export const getKey = (): Promise<string | null> => SecureStore.getItemAsync(KEY).catch(() => null);
export const setKey = (key: string): Promise<void> => SecureStore.setItemAsync(KEY, key);

/** A random name for this phone in the measurements. It is tied to nobody. */
async function device(): Promise<string> {
  const known = await SecureStore.getItemAsync(DEVICE);
  if (known) return known;
  const made = 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
  await SecureStore.setItemAsync(DEVICE, made);
  return made;
}

/** The rows, or null when the server could not be asked. */
async function ask(name: string, args: object): Promise<{ ok: boolean; body: unknown } | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), PATIENCE_MS);
  try {
    const reply = await fetch(`${canvas.server}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: canvas.publicKey, 'content-type': 'application/json' },
      body: JSON.stringify(args),
      signal: stop.signal,
    });
    return { ok: reply.ok, body: await reply.json() };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export type Drawings = 'offline' | 'no-key' | Array<{ id: string; name: string }>;

export async function drawings(): Promise<Drawings> {
  const key = await getKey();
  if (!key) return 'no-key';
  const reply = await ask('draw_widget_drawings', { key });
  if (reply?.ok && Array.isArray(reply.body)) return reply.body as Array<{ id: string; name: string }>;
  return (reply?.body as { message?: unknown } | null)?.message === 'no_key' ? 'no-key' : 'offline';
}

const folder = () => new Directory(Paths.document, 'widgets');
const file = (id: number) => new File(folder(), `${id}.json`);

export async function load(id: number): Promise<Saved> {
  try {
    const f = file(id);
    return f.exists ? readSaved(await f.text()) : UNSET;
  } catch {
    return UNSET;
  }
}

async function store(id: number, saved: Saved): Promise<void> {
  folder().create({ intermediates: true, idempotent: true });
  await file(id).write(JSON.stringify(saved));
}

/** One thing at a time for each widget, so that a slow check cannot undo a new choice. */
const busy = new Map<number, Promise<unknown>>();
function inTurn<T>(id: number, work: () => Promise<T>): Promise<T> {
  const next = (busy.get(id) ?? Promise.resolve()).then(work, work);
  busy.set(id, next);
  return next;
}

export const choose = (id: number, saved: Saved): Promise<void> => inTurn(id, () => store(id, saved));

export const forget = (id: number): Promise<void> =>
  inTurn(id, async () => {
    if (file(id).exists) file(id).delete();
  });

/**
 * Asks the server for a newer picture and gives what the widget now shows. `timed` is for the
 * 30-minute check only: the server then notes how long the picture took to get here.
 */
export const refresh = (id: number, timed: boolean): Promise<Saved> =>
  inTurn(id, async () => {
    const saved = await load(id);
    if (!saved.canvas) return saved;
    const now = after(saved, await fetchAnswer(saved, timed));
    if (now !== saved) await store(id, now).catch(() => {});
    return now;
  });

async function fetchAnswer(saved: Saved, timed: boolean): Promise<Answer | null> {
  const key = await getKey();
  if (!key) return { state: 'no_key', name: null, revision: null, png: null };
  const who = timed ? { device: await device().catch(() => null), version: `app-${Constants.expoConfig?.android?.versionCode ?? 0}` } : {};
  const reply = await ask('draw_widget', { key, canvas: saved.canvas, have: saved.png ? saved.revision : 0, ...who });
  const answer = reply?.ok && Array.isArray(reply.body) ? (reply.body[0] as Answer | undefined) : undefined;
  // A key the server does not know is thrown away, so that the app asks for another, unless it already has one.
  if (answer?.state === 'no_key' && (await getKey()) === key) await SecureStore.deleteItemAsync(KEY).catch(() => {});
  return answer ?? null;
}
