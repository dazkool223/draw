/**
 * The only part that talks to the Android app around the page. In a browser it does nothing. Both
 * ways carry a short fixed list of messages, and the app checks what it gets as well: app/src/bridge.ts.
 */

/** ready: the page can take messages. leave: Back was pressed and there is nothing left to go back to. */
type ToApp = 'ready' | 'leave';

export interface FromApp {
  /** The phone's Back button. */
  back(): void;
  /** A drawing or an invite to open, as the page's own hash. */
  open(hash: string): void;
}

interface Shell {
  ReactNativeWebView?: { postMessage(text: string): void };
  fromApp?: (message: unknown) => void;
}
const shell = window as unknown as Shell;

export const inApp = (): boolean => typeof shell.ReactNativeWebView?.postMessage === 'function';

const PLACE = /^#\/(d|join)\/[0-9A-Za-z-]{1,40}$/;

export function tellApp(type: ToApp): void {
  if (inApp()) shell.ReactNativeWebView!.postMessage(JSON.stringify({ type }));
}

export function listenToApp(on: FromApp): void {
  if (!inApp()) return;
  shell.fromApp = (message) => {
    const { type, hash } = (message ?? {}) as { type?: unknown; hash?: unknown };
    if (type === 'back') on.back();
    else if (type === 'open' && typeof hash === 'string' && PLACE.test(hash)) on.open(hash);
  };
  tellApp('ready');
}
