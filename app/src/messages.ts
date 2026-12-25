/**
 * What may pass between the canvas and the app, and nothing else. The canvas has its own copy of
 * these rules in web/src/bridge.ts.
 */

export type FromCanvas = { type: 'ready' } | { type: 'leave' } | { type: 'key'; key: string } | { type: 'picture'; canvas: string };
export type ToCanvas = { type: 'back' } | { type: 'need-key' } | { type: 'open'; hash: string };

/** A message from the canvas, or null when it is not on the list. */
export function readMessage(text: string): FromCanvas | null {
  try {
    const { type, key, canvas } = (JSON.parse(text) ?? {}) as Record<string, unknown>;
    if (type === 'ready' || type === 'leave') return { type };
    if (type === 'key' && typeof key === 'string' && /^[2-9A-HJ-NP-Z]{32}$/.test(key)) return { type, key };
    if (type === 'picture' && typeof canvas === 'string' && /^[0-9a-f-]{36}$/.test(canvas)) return { type, canvas };
    return null;
  } catch {
    return null;
  }
}

/** The script that hands a message to the canvas. */
export const script = (message: ToCanvas): string => `window.fromApp?.(${JSON.stringify(message)});true;`;

/** The place in the canvas that a link into the app means, or null. */
export function placeIn(link: string | null, scheme: string): string | null {
  const start = `${scheme}://`;
  if (!link?.startsWith(start)) return null;
  const m = /^(join|d)\/([0-9A-Za-z-]{1,40})\/?$/.exec(link.slice(start.length));
  return m && `#/${m[1]}/${m[2]}`;
}

/** Whether a link tapped in the canvas may be handed to the phone's browser. */
export const forBrowser = (url: string): boolean => /^https:\/\//i.test(url);

/** Whether what is loaded is the built-in canvas. A page given as text can also show as one of the two blank addresses. */
export const isCanvas = (url: string, page: string): boolean => url === page || url.startsWith(`${page}#`) || /^(about:blank|data:)/.test(url);
