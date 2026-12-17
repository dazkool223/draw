import type { AuthError, Session } from '@supabase/supabase-js';
import type { Editor } from './editor';
import { newId } from './ids';
import { authed, db, isNetworkProblem, rpc, say, ServerError, unwrap } from './server';
import { applyCachedSettings, applyServerSettings, settings } from './settings';
import { listScreen, loadingScreen, messageScreen, nicknameScreen, type DrawingRow } from './screens';
import { approvalProblem, CODE_RULE, codeInHash, inviteProblem, readCode } from './invite';
import { closePeople, openPeople } from './people';
import { loadDrawing, Sync, type Problem } from './sync';

const DRAWING_HASH = /^#\/d\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const NOTE_MS = 10000;

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Why saving is stuck, as the error the person is told about. */
const PROBLEMS: Record<Problem, ServerError> = {
  unreachable: new ServerError('unreachable', ''),
  rate: new ServerError('rate', ''),
  'signed-out': new ServerError('unauthorized', ''),
};

/** A sign-in call that failed, in the same terms as any other request. */
function authFailure(e: AuthError): ServerError {
  if (e.code === 'anonymous_provider_disabled') return new ServerError('refused', e.code);
  if (isNetworkProblem(e) || !e.status) return new ServerError('unreachable', '');
  return new ServerError(e.status === 429 ? 'rate' : 'refused', e.code ?? '');
}

/** The person, the list of drawings, and the open drawing with its saving. The canvas itself knows none of this. */
class App {
  private screen = byId('screen');
  private shell = byId('app');
  private top = byId('top');
  private title = byId('title');
  private loading = byId('loading');
  private notice = byId('notice');
  private noticeText = byId('notice-text');
  private retry = byId<HTMLButtonElement>('notice-retry');
  private close = byId<HTMLButtonElement>('notice-close');

  private me = '';
  private nickname = '';
  /** The save queue of every drawing touched this visit, kept while another screen is open. */
  private syncs = new Map<string, Sync>();
  /** The drawing on the canvas, once it has loaded. */
  private shown: Sync | null = null;
  private opening: AbortController | null = null;
  private visit = 0;
  private cameFromList = false;
  private creating: { name: string; id: string } | null = null;
  private note = '';
  private noteTimer = 0;
  private waited = false;
  private waitTimer = 0;
  /** Said once on the list after something worked there. */
  private confirmation = '';

  constructor(private editor: Editor) {}

  start(): void {
    applyCachedSettings();
    this.editor.hooks.onStroke = (s) => this.shown?.save(s);
    this.editor.hooks.onUndo = (g) => this.shown?.undo(g);
    byId('back').addEventListener('click', () => this.back());
    byId('people-btn').addEventListener('click', (e) => {
      const s = this.shown;
      if (s) openPeople({ canvas: s.canvas, me: this.me, drawingName: s.name, opener: e.currentTarget as HTMLElement });
    });
    this.retry.addEventListener('click', () => this.syncs.forEach((s) => s.retryNow()));
    this.close.addEventListener('click', () => this.say(''));
    addEventListener('hashchange', () => this.me && void this.route());
    addEventListener('online', () => this.syncs.forEach((s) => s.retryNow()));
    addEventListener('beforeunload', (e) => {
      if ([...this.syncs.values()].some((s) => s.unsaved)) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
    void this.enter();
  }

  // ---------------------------------------------------------------- who

  /** The stored sign-in, or null. A session the server rejects is cleared; a failed network keeps it. */
  private async session(): Promise<Session | null> {
    const { data, error } = await db().auth.getSession();
    if (error && isNetworkProblem(error)) throw new ServerError('unreachable', '');
    if (error) await db().auth.signOut({ scope: 'local' });
    return error ? null : data.session;
  }

  private async findProfile(): Promise<{ id: string; nickname: string } | null> {
    const session = await this.session();
    if (!session) return null;
    try {
      const rows = await authed(async () =>
        unwrap(await db().from('draw_profiles').select('id,nickname').eq('id', session.user.id).limit(1)),
      );
      return rows?.[0] ?? null;
    } catch (e) {
      if (!(e instanceof ServerError) || e.code !== 'session_lost') throw e;
      await db().auth.signOut({ scope: 'local' });
      return null;
    }
  }

  private async enter(): Promise<void> {
    this.show(loadingScreen('Opening…'));
    try {
      const profile = await this.findProfile();
      if (!profile) return this.askNickname();
      this.me = profile.id;
      this.nickname = profile.nickname;
      await this.route();
    } catch (e) {
      this.fail(e, () => void this.enter());
    }
  }

  private askNickname(change = false): void {
    this.show(
      nicknameScreen({
        current: change ? this.nickname : undefined,
        intro: codeInHash(location.hash) ? 'You have been invited to a drawing. Choose a nickname to join it.' : undefined,
        cancel: change ? () => void this.route() : undefined,
        submit: async (name) => {
          try {
            // Signing in happens here and not on opening, so visitors who never choose a name leave nothing on the server.
            let session = await this.session();
            if (!session) {
              const { data, error } = await db().auth.signInAnonymously();
              if (error) throw authFailure(error);
              session = data.session;
            }
            await authed(() => rpc('draw_set_nickname', { nickname: name }));
            this.me = session!.user.id;
            this.nickname = name;
            void this.route();
            return null;
          } catch (e) {
            return say(e);
          }
        },
      }),
    );
  }

  // ---------------------------------------------------------------- where

  private async route(): Promise<void> {
    const visit = ++this.visit;
    this.opening?.abort();
    const m = DRAWING_HASH.exec(location.hash);
    if (m) return this.openDrawing(m[1].toLowerCase(), visit);
    const invite = codeInHash(location.hash);
    if (invite === 'bad') {
      this.leave();
      return this.show(messageScreen('Could not join', inviteProblem('wrong'), [['My drawings', () => this.home()]]));
    }
    if (invite) return this.join(invite.code, visit);
    this.leave();
    this.cameFromList = false;
    if (location.hash.startsWith('#/d/')) {
      return this.show(messageScreen('Drawing not found', say(new ServerError('refused', 'not_found')), [['My drawings', () => this.home()]]));
    }
    await this.showList(visit);
  }

  /** Joins with the code from an invite link. The code leaves the address once it has worked, so Back does not join again. */
  private async join(code: string, visit: number): Promise<void> {
    this.leave();
    this.cameFromList = false;
    this.show(loadingScreen('Joining…'));
    try {
      const rows = (await authed(() => rpc('draw_join', { code }))) as Array<{ result: string; canvas: string | null }>;
      if (visit !== this.visit) return;
      const r = rows[0];
      if (r?.result === 'ok' && r.canvas) {
        history.replaceState(null, '', `${location.pathname}${location.search}#/d/${r.canvas}`);
        return this.route();
      }
      this.show(messageScreen('Could not join', inviteProblem(r?.result ?? 'wrong'), [['My drawings', () => this.home()]]));
    } catch (e) {
      if (visit === this.visit) this.fail(e, () => void this.route());
    }
  }

  /** The Code field on the list: an invite opens the drawing, an approval code allows making drawings. */
  private async useCode(raw: string): Promise<string | null> {
    const read = readCode(raw);
    if (!read) return CODE_RULE;
    try {
      if (read.kind === 'invite') {
        const rows = (await authed(() => rpc('draw_join', { code: read.code }))) as Array<{ result: string; canvas: string | null }>;
        const r = rows[0];
        if (r?.result !== 'ok' || !r.canvas) return inviteProblem(r?.result ?? 'wrong');
        this.cameFromList = true;
        location.hash = `#/d/${r.canvas}`;
        return null;
      }
      const word = await authed(() => rpc('draw_use_creator_code', { code: read.code }));
      if (word !== 'ok') return approvalProblem(String(word));
      this.confirmation = 'The owner has approved you. You can make drawings now.';
      void this.route();
      return null;
    } catch (e) {
      return say(e);
    }
  }

  private home(): void {
    history.replaceState(null, '', location.pathname + location.search);
    void this.route();
  }

  private back(): void {
    if (this.cameFromList) history.back();
    else this.home();
  }

  private async showList(visit: number): Promise<void> {
    this.show(loadingScreen('Opening…'));
    try {
      const [drawings, approval] = await Promise.all([
        authed(async () =>
          unwrap(await db().from('draw_canvases').select('id,name,created_at,created_by').order('created_at', { ascending: false })),
        ),
        authed(async () => unwrap(await db().from('draw_creators').select('user_id').limit(1))),
      ]);
      if (visit !== this.visit) return;
      const confirmation = this.confirmation;
      this.confirmation = '';
      this.show(
        listScreen({
          nickname: this.nickname,
          drawings: (drawings ?? []) as DrawingRow[],
          made: (drawings ?? []).filter((d) => d.created_by === this.me).length,
          approved: (approval ?? []).length > 0,
          confirmation,
          useCode: (raw) => this.useCode(raw),
          open: (id) => {
            this.cameFromList = true;
            location.hash = `#/d/${id}`;
          },
          create: (name) => this.create(name),
          changeNickname: () => this.askNickname(true),
        }),
      );
    } catch (e) {
      if (visit === this.visit) this.fail(e, () => void this.route());
    }
  }

  /** The id is made on the phone and kept for a retry of the same name, so a lost reply makes no second drawing. */
  private async create(name: string): Promise<string | null> {
    if (this.creating?.name !== name) this.creating = { name, id: newId() };
    const { id } = this.creating;
    try {
      await authed(() => rpc('draw_create_canvas', { canvas: id, name }));
    } catch (e) {
      return say(e);
    }
    this.creating = null;
    this.cameFromList = true;
    location.hash = `#/d/${id}`;
    return null;
  }

  // ---------------------------------------------------------------- the drawing

  private syncFor(id: string, name: string): Sync {
    let sync = this.syncs.get(id);
    if (!sync) {
      sync = new Sync(id, name, {
        onChange: () => this.saving(),
        onRefused: (group, code) => this.refused(sync!, group, code),
      });
      this.syncs.set(id, sync);
    }
    return sync;
  }

  private async openDrawing(id: string, visit: number): Promise<void> {
    this.leave();
    const ctl = (this.opening = new AbortController());
    this.title.textContent = '';
    this.loading.hidden = false;
    this.screen.hidden = true;
    this.shell.hidden = false;
    this.top.hidden = false;
    document.body.classList.add('drawing');
    this.editor.doc.replaceAll([]);
    this.editor.undoStack.replace([]);
    this.editor.refresh();
    // The queue keeps emptying during the load, and a line saved after the read is in neither the
    // reply nor the queue by the end. So what was waiting is noted before reading.
    const waiting = this.syncs.get(id)?.pending ?? [];
    try {
      // The settings read never stops a drawing from opening: the last good row, or the built-in values, stay.
      const settingsRead = authed(async () => unwrap(await db().from('draw_settings').select('*').limit(1).abortSignal(ctl.signal)))
        .then((rows) => applyServerSettings(rows?.[0]))
        .catch(() => {});
      const loaded = await authed(() => loadDrawing(id, this.me, ctl.signal));
      await settingsRead;
      if (!loaded || visit !== this.visit) return;
      const sync = this.syncFor(id, loaded.name);
      const saved = loaded.strokes.filter((s) => !sync.isGone(s.group));
      const have = new Set(saved.map((s) => s.id));
      const pending = waiting.filter((s) => !have.has(s.id) && !sync.isGone(s.group));
      const lines = loaded.mine.filter((g) => !sync.isGone(g));
      for (const s of pending) if (!lines.includes(s.group)) lines.push(s.group);
      this.title.textContent = loaded.name;
      document.title = `${loaded.name} - Drawing`;
      this.editor.doc.replaceAll([...saved, ...pending]);
      this.editor.undoStack.replace(lines);
      this.editor.refresh();
      this.shown = sync;
      this.loading.hidden = true;
      this.saving();
    } catch (e) {
      if (ctl.signal.aborted || visit !== this.visit) return;
      this.leave();
      this.shell.hidden = true;
      this.fail(e, () => void this.route());
    }
  }

  /** Stops showing the drawing. A line being drawn is dropped, so it can never land in the next drawing. */
  private leave(): void {
    this.shown = null;
    closePeople();
    this.editor.view.abort();
    this.editor.view.stopReplay();
    this.shell.hidden = true;
    this.top.hidden = true;
    this.loading.hidden = true;
    document.body.classList.remove('drawing');
    document.title = 'Drawing';
    this.saving();
  }

  private refused(sync: Sync, group: string, code: string): void {
    if (this.shown === sync) {
      this.editor.doc.removeGroup(group);
      this.editor.undoStack.remove(group);
      this.editor.refresh();
    }
    const why = code === 'drawing_full' ? 'This drawing is full.' : code === 'storage_full' ? say(new ServerError('refused', code)) : code === 'not_found' ? 'You can no longer use this drawing.' : 'The server did not accept it.';
    this.say(`A line could not be saved and was removed. ${why}`);
  }

  // ---------------------------------------------------------------- what the person sees

  private show(content: HTMLElement): void {
    this.shell.hidden = true;
    this.top.hidden = true;
    this.screen.hidden = false;
    this.screen.replaceChildren(content);
    this.screen.scrollTop = 0;
    content.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }

  /** A failed request on a whole screen: the reason, a way to try again and a way out. */
  private fail(e: unknown, again: () => void): void {
    const actions: Array<[string, () => void]> = [];
    if (!(e instanceof ServerError) || e.kind === 'unreachable' || e.kind === 'rate') actions.push(['Try again', again]);
    if (this.me) actions.push(['My drawings', () => this.home()]);
    const title = e instanceof ServerError && e.code === 'not_found' ? 'Drawing not found' : "That did not work";
    this.show(messageScreen(title, say(e), actions));
  }

  /** A short message that stays for a few seconds. */
  private say(text: string): void {
    this.note = text;
    clearTimeout(this.noteTimer);
    if (text) this.noteTimer = window.setTimeout(() => this.say(''), NOTE_MS);
    this.saving();
  }

  /** The quiet status: nothing while saving keeps up, "Saving…" once work has waited a second, and the reason when it is stuck. */
  private saving(): void {
    const all = [...this.syncs.values()];
    if (!all.some((s) => s.unsaved)) {
      clearTimeout(this.waitTimer);
      this.waitTimer = 0;
      this.waited = false;
    } else if (!this.waited && !this.waitTimer) {
      this.waitTimer = window.setTimeout(() => {
        this.waitTimer = 0;
        this.waited = true;
        this.saving();
      }, settings.statusDelayMs);
    }
    const stuck = this.waited ? all.find((s) => s.unsaved && s.problem)?.problem : null;
    const text = this.note || (stuck ? say(PROBLEMS[stuck]) : this.waited ? 'Saving…' : '');
    this.noticeText.textContent = text;
    this.notice.dataset.empty = String(!text);
    this.retry.hidden = this.note !== '' || stuck !== 'unreachable';
    this.close.hidden = this.note === '';
  }
}

export function startApp(editor: Editor): void {
  new App(editor).start();
}
