/**
 * What may pass between the canvas and the app, and nothing else. The canvas has its own copy of
 * these rules in web/src/bridge.ts.
 */

export type FromCanvas = 'ready' | 'leave';
export type ToCanvas = { type: 'back' } | { type: 'open'; hash: string };

/** A message from the canvas, or null when it is not on the list. */
export function readMessage(text: string): FromCanvas | null {
  try {
    const type: unknown = JSON.parse(text)?.type;
    return type === 'ready' || type === 'leave' ? type : null;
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
