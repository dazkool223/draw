import { icon } from './icons';
import { h } from './screens';
import { authed, db, rpc, say, ServerError, unwrap } from './server';
import { openSheet } from './sheet';

interface Opts {
  canvas: string;
  /** The button that opened the dialog, which gets the focus back. */
  opener: HTMLElement;
  /** Whether anything is drawn here now. */
  drawn: () => boolean;
  /** The revision the page is up to date with. */
  seen: () => number;
  /** Waits for this person's unsent lines; false when they are still not saved. */
  linesSaved: () => Promise<boolean>;
  /** A clear or restore was answered with this revision. */
  changed: (revision: number) => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const STILL_SAVING = 'Your last lines are still being saved, so nothing was cleared. Please try again in a moment.';

const dialog = () => document.getElementById('clear') as HTMLDialogElement;

/** Closes the dialog, if it is open. */
export function closeClear(): void {
  if (dialog().open) dialog().close();
}

/**
 * The dialog that clears a drawing for everyone, or restores what the latest clear took. Like the
 * people panel it is a real dialog, so nothing can be drawn behind it. Nothing here is queued: what
 * gets no answer is only tried again when the person asks.
 */
export function openClear(o: Opts): void {
  const dlg = dialog();
  const body = h('div', null);
  const keep = h('button', { type: 'button' }, 'Close');
  keep.addEventListener('click', () => dlg.close());
  const heading = h('h2', { id: 'clear-title', tabindex: '-1' }, 'Clear and restore');
  dlg.setAttribute('aria-labelledby', 'clear-title');
  dlg.replaceChildren(h('div', { class: 'head' }, heading), body, h('div', { class: 'actions' }, keep));
  const closed = new AbortController();
  // The dialog element is used again, so each opening has its own idea of being closed.
  dlg.addEventListener(
    'close',
    () => {
      closed.abort();
      o.opener.focus();
    },
    { once: true },
  );
  openSheet(dlg);
  heading.focus();
  void load();

  /** Reads what there is to restore, fresh from the server. `problem` is said above the choices. */
  async function load(problem = ''): Promise<void> {
    keep.textContent = 'Close';
    body.replaceChildren(h('p', null, 'Loading…'));
    try {
      const rows = await authed(async () =>
        unwrap(await db().from('draw_canvases').select('clear_revision,cleared_at').eq('id', o.canvas).limit(1)),
      );
      if (closed.signal.aborted) return;
      if (!rows?.length) throw new ServerError('refused', 'not_found');
      show(rows[0].clear_revision === null ? null : String(rows[0].cleared_at), problem);
    } catch (e) {
      if (!closed.signal.aborted) failed(e);
    }
  }

  function failed(e: unknown): void {
    const again = h('button', { type: 'button' }, 'Try again');
    again.addEventListener('click', () => void load());
    keep.textContent = 'Close';
    body.replaceChildren(h('p', { class: 'error', role: 'alert' }, say(e)), again);
  }

  function show(clearedAt: string | null, problem: string): void {
    const error = h('p', { class: 'error', role: 'alert' }, problem);
    const buttons: HTMLButtonElement[] = [];
    let busy = false;
    /** One request at a time. `run` answers with the new revision, or nothing when it did not ask. */
    const button = (label: string, className: string, run: () => Promise<number | void>) => {
      const b = h('button', { type: 'button', class: className }, label);
      b.addEventListener('click', async () => {
        if (busy) return;
        busy = true;
        for (const x of buttons) x.disabled = true;
        error.textContent = '';
        try {
          const revision = await run();
          if (typeof revision === 'number') {
            o.changed(revision);
            if (!closed.signal.aborted) dlg.close();
          }
        } catch (e) {
          if (closed.signal.aborted) return;
          // What can be restored has changed, so it is read again.
          if (e instanceof ServerError && e.code === 'cannot_restore') void load(say(e));
          else failed(e);
        } finally {
          busy = false;
          for (const x of buttons) x.disabled = false;
        }
      });
      if (className === 'danger') b.prepend(icon('clear'));
      buttons.push(b);
      return b;
    };

    const parts: HTMLElement[] = [];
    const drawn = o.drawn();
    const restorable = clearedAt !== null && Date.now() - Date.parse(clearedAt) < DAY_MS;
    if (drawn) {
      const clear = button('Clear the drawing', 'danger', async () => {
        // Taken at the tap: a clear somebody else makes from now on must not be replaced by this one.
        const seen = o.seen();
        // A line still on its way would be saved after the clear, and so survive it.
        if (!(await o.linesSaved())) {
          if (!closed.signal.aborted) error.textContent = STILL_SAVING;
          return;
        }
        if (closed.signal.aborted) return;
        return Number(await authed(() => rpc('draw_clear', { canvas: o.canvas, seen })));
      });
      parts.push(h('div', { class: 'clear-part' }, h('p', null, 'Clearing takes every line off the drawing for everyone. It can be restored for 24 hours.' + (restorable ? ' What was cleared before can then no longer be restored.' : '')), clear));
    }
    if (restorable) {
      const when = new Date(clearedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
      const restore = button('Restore', 'primary', async () => Number(await authed(() => rpc('draw_restore', { canvas: o.canvas }))));
      parts.push(h('div', { class: 'clear-part' }, h('p', null, `The drawing was cleared on ${when}. Restore puts those lines back.`), restore));
    }
    if (!parts.length) parts.push(h('p', null, 'There is nothing to clear or restore.'));
    keep.textContent = drawn ? 'Keep the drawing' : 'Close';
    body.replaceChildren(...parts, error);
  }
}
