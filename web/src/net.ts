/**
 * Whether the phone is offline: it says so itself, or the last request to the server got no answer
 * at all. Any answer, a 5xx or a paused project too, means there is a connection.
 */
let unanswered = false;
let answeredAt = 0;
let was = false;
const listeners: Array<() => void> = [];

export const offline = (): boolean => navigator.onLine === false || unanswered;

/** A request got an answer. */
export function answered(): void {
  answeredAt = performance.now();
  unanswered = false;
  tell();
}

/** A request sent at `sentAt` got no answer. An old one that gives up after a newer answer says nothing. */
export function noAnswer(sentAt: number): void {
  if (sentAt < answeredAt) return;
  unanswered = true;
  tell();
}

/** Calls `fn` each time the phone goes offline or comes back. */
export function onOffline(fn: () => void): void {
  listeners.push(fn);
}

function tell(): void {
  const now = offline();
  if (now === was) return;
  was = now;
  for (const fn of listeners) fn();
}

addEventListener('online', tell);
addEventListener('offline', tell);
