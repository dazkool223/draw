/**
 * The only part that talks to the Android app around the page. In a browser it does nothing. Both
 * ways carry a short fixed list of messages, and the app checks what it gets as well: app/src/bridge.ts.
 */

type ToApp =
  /** The page can take messages. */
  | { type: 'ready' }
  /** Back was pressed and there is nothing left to go back to. */
  | { type: 'leave' }
  /** The key the app asked for, with which its widgets read this person's drawings. */
  | { type: 'key'; key: string }
  /** The server has a new picture of a drawing. */
  | { type: 'picture'; canvas: string };

export interface FromApp {
  /** The phone's Back button. */
  back(): void;
  /** A drawing or an invite to open, as the page's own hash. */
  open(hash: string): void;
  /** The app has no key for its widgets. */
  needKey(): void;
}

interface Shell {
  ReactNativeWebView?: { postMessage(text: string): void };
  fromApp?: (message: unknown) => void;
}
const shell = window as unknown as Shell;

export const inApp = (): boolean => typeof shell.ReactNativeWebView?.postMessage === 'function';

const PLACE = /^#\/(d|join)\/[0-9A-Za-z-]{1,40}$/;

export function tellApp(message: ToApp): void {
  if (inApp()) shell.ReactNativeWebView!.postMessage(JSON.stringify(message));
}

export function listenToApp(on: FromApp): void {
  if (!inApp()) return;
  shell.fromApp = (message) => {
    const { type, hash } = (message ?? {}) as { type?: unknown; hash?: unknown };
    if (type === 'back') on.back();
    else if (type === 'need-key') on.needKey();
    else if (type === 'open' && typeof hash === 'string' && PLACE.test(hash)) on.open(hash);
  };
  tellApp({ type: 'ready' });
}
