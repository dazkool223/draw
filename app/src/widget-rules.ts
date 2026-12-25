/** What a widget remembers and what the server's answers do to it. Nothing here needs a phone. */

export const WIDGET = 'DrawingWidget';

/**
 * unset: no drawing chosen. waiting: chosen, and the server has not answered yet. shown: there is a
 * picture. unmade: lines, but no picture yet. empty: no lines. closed: the drawing is gone, or this
 * person was removed. unknown: the app has no key that works, so it has to be opened once.
 */
export type State = 'unset' | 'waiting' | 'shown' | 'unmade' | 'empty' | 'closed' | 'unknown';

export interface Saved {
  state: State;
  canvas: string | null;
  name: string;
  /** What the picture shows, or 0 without one. */
  revision: number;
  /** Base64. */
  png: string | null;
}

/** A row of the server's draw_widget, or null when it could not be asked. */
export interface Answer {
  state: 'ok' | 'same' | 'none' | 'empty' | 'closed' | 'no_key';
  name: string | null;
  revision: number | null;
  png: string | null;
}

export const UNSET: Saved = { state: 'unset', canvas: null, name: '', revision: 0, png: null };
export const chosen = (canvas: string, name: string): Saved => ({ ...UNSET, state: 'waiting', canvas, name });

/** The saved record as text, or UNSET when it cannot be read. */
export function readSaved(text: string): Saved {
  try {
    const s = JSON.parse(text) as Partial<Saved> | null;
    if (typeof s?.state !== 'string' || typeof s.name !== 'string') return UNSET;
    return { state: s.state, canvas: s.canvas ?? null, name: s.name, revision: Number(s.revision) || 0, png: s.png ?? null };
  } catch {
    return UNSET;
  }
}

export function after(saved: Saved, answer: Answer | null): Saved {
  // Not reaching the server keeps the last picture.
  if (!answer || !saved.canvas) return saved;
  const name = answer.name ?? saved.name;
  const bare = { ...saved, name, revision: 0, png: null };
  switch (answer.state) {
    case 'ok':
      return answer.png && answer.revision ? { ...saved, state: 'shown', name, revision: answer.revision, png: answer.png } : saved;
    case 'same':
      return { ...saved, name };
    case 'none':
      return { ...bare, state: 'unmade' };
    case 'empty':
      return { ...bare, state: 'empty' };
    case 'closed':
      return { ...bare, state: 'closed', canvas: null };
    case 'no_key':
      // The choice stays, for when the app has a new key.
      return { ...bare, state: 'unknown' };
    default:
      return saved;
  }
}

/** What the widget says when it has no picture. */
export function words(saved: Saved): { title: string; line: string } {
  switch (saved.state) {
    case 'waiting':
      return { title: saved.name, line: 'No connection yet. The picture will come later.' };
    case 'unmade':
      return { title: saved.name, line: 'Tap to open the drawing and make its first picture.' };
    case 'empty':
      return { title: saved.name, line: 'Nothing drawn yet. Tap to start.' };
    case 'closed':
      return { title: 'Drawing closed', line: 'Tap to choose another one.' };
    case 'unknown':
      return { title: 'Open Doodly once', line: 'Tap to connect this widget.' };
    default:
      return { title: 'Choose a drawing', line: 'Tap to pick the one to show here.' };
  }
}

/** Where a tap leads: the drawing, choosing one, or just the app. */
export function target(saved: Saved, widget: number, scheme: string): string | null {
  if (saved.state === 'unknown') return null;
  return saved.canvas ? `${scheme}://d/${saved.canvas}` : `${scheme}://widget/${widget}`;
}

/** The widget a link asks to choose a drawing for. */
export function widgetIn(link: string | null, scheme: string): number | null {
  const start = `${scheme}://widget/`;
  if (!link?.startsWith(start)) return null;
  const id = link.slice(start.length);
  return /^\d{1,10}$/.test(id) ? Number(id) : null;
}
