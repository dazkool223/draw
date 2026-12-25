import type { AuthError, Session } from '@supabase/supabase-js';
import { Absence } from './absence';
import { Arriving } from './arriving';
import { inApp, listenToApp, tellApp } from './bridge';
import { keepClock, serverNow, type Moment } from './clock';
import type { Stroke } from './document';
import type { Editor } from './editor';
import { Follower } from './follow';
import { newId } from './ids';
import { readLine } from './line-message';
import { LineSender } from './line-sender';
import { Live } from './live';
import { lastPosition } from './missed';
import { noteError, noteLine, noteOpening, sendMeasurements, startMeasuring, stopwatch } from './measure';
import { arrest, move } from './motion';
import { offline, onOffline } from './net';
import { Outbox, type Stored } from './outbox';
import { Pace } from './pace';
import { Peek } from './peek';
import { Pictures, publish } from './picture';
import { Place, type Answer } from './place';
import { Here, hereText } from './presence';
import { authed, db, isNetworkProblem, rpc, say, ServerError, unwrap } from './server';
import { appLink, applyCachedSettings, applyServerSettings, oldest, outdated, settings } from './settings';
import { h, listScreen, loadingScreen, messageScreen, nicknameScreen, updateScreen, type DrawingRow } from './screens';
import { approvalProblem, CODE_RULE, codeInHash, inviteProblem, readCode } from './invite';
import { appScreen, wantsApp } from './get-app';
import { onHomeScreen, stepsScreen, wantsSteps } from './home-screen';
import { closeClear, openClear } from './clear';
import { closePeople, openPeople } from './people';
import { wireSheet } from './sheet';
import { loadDrawing, rowStroke, Sync, type Loaded, type Problem, type Row } from './sync';

const DRAWING_HASH = /^#\/d\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const NOTE_MS = 10000;
/** The oldest version the server asked for when this tab last reloaded for it. */
const RELOADED_KEY = 'draw.reloaded';
/** Who last used this browser, to know whose lines are kept when the server cannot be asked. */
const USER_KEY = 'draw.user';
const CLEARED = 'The drawing was cleared. It can be restored for 24 hours with the Clear button.';
const KEPT_OFFLINE = 'You are offline. Your lines are kept on this phone and sent when you are back.';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Why saving is stuck, as the error the person is told about. */
const PROBLEMS: Record<Problem, ServerError> = {
  unreachable: new ServerError('unreachable', ''),
  rate: new ServerError('rate', ''),
  'signed-out': new ServerError('unauthorized', ''),
};

/** A delay beyond this is a clock gone wrong and not a slow line. */
const MAX_DELAY_MS = 60000;

const MAX_LANDED = 50;

const NUMBERS = ['One', 'Two', 'Three', 'Four', 'Five'];

/** Why a line was taken away. */
function noPlaceText(): string {
  const n = settings.peopleAtOnce;
  const who = n === 1 ? 'One person is' : `${NUMBERS[n - 1]} people are`;
  const whom = n === 1 ? 'they stop' : 'one of them stops';
  return `${who} drawing right now. You can draw when ${whom} for ${Math.round(settings.placeIdleMs / 1000)} seconds.`;
}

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
  private hereLine = byId('here');
  private loading = byId('loading');
  private notice = byId('notice');
  private noticeText = byId('notice-text');
  private retry = byId<HTMLButtonElement>('notice-retry');
  private close = byId<HTMLButtonElement>('notice-close');
  private offlineLabel = byId('offline');
  private peek = new Peek(byId<HTMLButtonElement>('peek'));
  /** Other people's lines that are on their way now. */
  private arriving = new Arriving(() => this.showHere());
  /** When friends' lines were first here as saved lines, by group. */
  private landed = new Map<string, Moment>();
  /** Who was here at the last look. */
  private present: string[] = [];

  private me = '';
  private nickname = '';
  /** The save queue of every drawing touched this visit, kept while another screen is open. */
  private syncs = new Map<string, Sync>();
  /** The unsent lines on the phone, and the reading of them at the start of the visit. */
  private outbox = new Outbox(() => this.saving());
  private restoring: Promise<void> | null = null;
  /** Opens again what failed for want of an answer, once the phone says it is online. */
  private again: (() => void) | null = null;
  /** The drawing on the canvas, once it has loaded. */
  private shown: Sync | null = null;
  /** This person's lines that a clear took off the undo list, for a restore to put back. */
  private hidden = new Set<string>();
  /** What keeps the open drawing up to date and shows who else is in it. All stop when the drawing is left. */
  private follower: Follower | null = null;
  private absence: Absence | null = null;
  private live: Live | null = null;
  private here: Here | null = null;
  private place: Place | null = null;
  private pictures: Pictures | null = null;
  private sender: LineSender | null = null;
  /** Lines started now wait to hear whether there is a place: nothing of them is sent or saved yet. */
  private waiting = false;
  /** How fast lines are sent. It outlasts the drawing, as the server's limit does. */
  private pace = new Pace();
  private opening: AbortController | null = null;
  private visit = 0;
  private cameFromList = false;
  private creating: { name: string; id: string } | null = null;
  private note = '';
  private noteTimer = 0;
  private waited = false;
  private waitTimer = 0;
  /** The drawing this person is leaving or deleting now, which is then no surprise to find gone. */
  private ending = '';
  /** Said once on the list after something worked there. */
  private confirmation = '';
  /** This version is too old: nothing more is sent, and no drawing is opened. */
  private stale = false;
  private atList = false;
  /** The app around the page has asked for a widget key and has not got one. */
  private keyWanted = false;

  constructor(private editor: Editor) {}

  start(): void {
    applyCachedSettings();
    startMeasuring();
    this.editor.hooks.onStroke = (s) => this.shown?.save(s, this.waiting);
    this.editor.hooks.onUndo = (g) => {
      this.sender?.drop(g);
      this.shown?.undo(g);
    };
    this.editor.hooks.onInterrupt = () => this.absence?.interrupt();
    this.editor.hooks.onAppeared = (began) => this.appeared(began, serverNow());
    this.editor.doc.onChange(() => this.absence?.changed());
    this.editor.addClear((opener) => this.openClear(opener));
    byId('back').addEventListener('click', () => this.back());
    for (const id of ['people-btn', 'peek']) {
      byId(id).addEventListener('click', (e) => {
        const s = this.shown;
        if (!s) return;
        openPeople({
          canvas: s.canvas,
          me: this.me,
          drawingName: s.name,
          opener: e.currentTarget as HTMLElement,
          here: this.here,
          linesSaved: () => this.linesSaved(s),
          end: (how) => this.end(s, how),
        });
      });
    }
    for (const id of ['people', 'clear']) wireSheet(byId<HTMLDialogElement>(id));
    this.retry.addEventListener('click', () => this.syncs.forEach((s) => s.retryNow()));
    this.close.addEventListener('click', () => this.say(''));
    addEventListener('hashchange', () => {
      if (this.me) void this.route();
      // Another invite opened over the steps, which show the code of the one before.
      else if (this.screen.querySelector('.steps')) this.welcome();
    });
    addEventListener('online', () => {
      this.syncs.forEach((s) => s.retryNow());
      if (this.shown) void this.readSettings();
      const again = this.again;
      this.again = null;
      again?.();
    });
    addEventListener('offline', () => this.saving());
    onOffline(() => this.showOffline());
    this.showOffline();
    addEventListener('beforeunload', (e) => {
      // Lines that are on the phone are sent by a later visit, so closing loses nothing.
      if (!this.outbox.safe && [...this.syncs.values()].some((s) => s.unsaved)) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
    listenToApp({
      back: () => this.deviceBack(),
      open: (hash) => (location.hash = hash),
      needKey: () => {
        this.keyWanted = true;
        void this.giveKey();
      },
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
      // Asked first, so that a version that is too old sends none of the lines it kept.
      const [profile] = await Promise.all([this.findProfile(), this.checkVersion()]);
      if (this.stale) return;
      if (!profile) return this.welcome();
      this.nickname = profile.nickname;
      // Before `me` is set, so no drawing is opened without the lines waiting for it.
      await this.restore(profile.id);
      this.me = profile.id;
      void this.giveKey();
      this.measured();
      await this.route();
    } catch (e) {
      this.fail(e, () => void this.enter());
    }
  }

  /** Somebody not signed in yet cannot read the settings, and has nothing to send. */
  private async checkVersion(): Promise<void> {
    if (await this.session().catch(() => null)) await this.readSettings();
  }

  /**
   * This version is too old. The app asks for the update. The page reloads itself, but only once for
   * each version asked for, so that it does not go round and round when the new page is not online yet.
   */
  private retire(): void {
    if (this.stale) return;
    // The line under the finger is finished first, and kept.
    if (this.editor.view.drawing) return void setTimeout(() => this.retire(), 300);
    this.stale = true;
    this.visit++;
    this.syncs.forEach((s) => s.halt());
    this.leave();
    if (inApp()) return this.show(updateScreen(appLink));
    if (this.mayReload()) return location.reload();
    this.show(messageScreen('This page is out of date', 'A new version should be ready in a few minutes. Lines that were not sent yet are kept on this phone.', [['Reload', () => location.reload()]]));
  }

  private mayReload(): boolean {
    // Lines that are only in memory would be lost.
    if (!this.outbox.safe && [...this.syncs.values()].some((s) => s.unsaved)) return false;
    try {
      if (sessionStorage.getItem(RELOADED_KEY) === String(oldest)) return false;
      sessionStorage.setItem(RELOADED_KEY, String(oldest));
      return true;
    } catch {
      return false;
    }
  }

  /** Somebody who has not chosen a nickname yet has no drawings, so this waits until they have. */
  private async giveKey(): Promise<void> {
    if (!this.keyWanted || !this.me || this.stale) return;
    this.keyWanted = false;
    try {
      tellApp({ type: 'key', key: String(await authed(() => rpc('draw_new_widget_key', {}))) });
    } catch {
      // The app asks again the next time it is opened.
    }
  }

  /** The phone's Back button in the app: closes what is open, then goes to the list, then leaves. */
  private deviceBack(): void {
    const panel = document.querySelector<HTMLDialogElement>('dialog[open]');
    if (panel) panel.close();
    else if (document.querySelector('#tray:not([hidden])')) this.editor.closeTray();
    else if (this.me && !this.stale && !this.atList) this.home();
    else tellApp({ type: 'leave' });
  }

  /** Takes up every drawing's unsent lines of this person and sends them, whichever screen is open. */
  private restore(user: string): Promise<void> {
    this.remember(user);
    return (this.restoring ??= this.outbox.load(user).then((items) => {
      const drawings = new Map<string, Stored[]>();
      for (const i of items) drawings.set(i.canvas, [...(drawings.get(i.canvas) ?? []), i]);
      for (const [canvas, kept] of drawings) this.syncFor(canvas, kept[0].name, user).restore(kept);
    }));
  }

  /** What was measured may be sent now. A server that does not take it is not asked again with the same. */
  private measured(): void {
    sendMeasurements((body) =>
      authed(() => rpc('draw_measure', body)).then(
        () => true,
        (e) => e instanceof ServerError && e.kind === 'refused' && e.code !== 'session_lost',
      ),
    );
  }

  private remember(user: string): void {
    try {
      localStorage.setItem(USER_KEY, user);
    } catch {
      // Then an unreachable server's screen cannot mention the kept lines.
    }
  }

  /** Somebody this browser does not know: on an iPhone an invite first shows the way to the Home Screen. */
  private welcome(): void {
    const invite = codeInHash(location.hash);
    if (invite && invite !== 'bad' && wantsSteps()) this.show(stepsScreen(invite.code, () => this.askNickname()));
    else if (invite && invite !== 'bad' && wantsApp()) this.show(appScreen(invite.code, () => this.askNickname()));
    else this.askNickname();
  }

  private askNickname(change = false): void {
    const invited = codeInHash(location.hash) ? 'You have been invited to a drawing. Choose a nickname to join it.' : undefined;
    this.show(
      nicknameScreen({
        current: change ? this.nickname : undefined,
        intro: invited ?? (!change && (onHomeScreen() || inApp()) ? 'After this you can paste your invite code.' : undefined),
        cancel: change ? () => void this.route() : undefined,
        submit: async (name) => {
          try {
            // Signing in happens here and not on opening, so visitors who never choose a name leave nothing on the server.
            let session = await this.session();
            if (!session) {
              const { data, error } = await db().auth.signInAnonymously();
              if (error) throw authFailure(error);
              session = data.session;
              // A key the app still has belongs to somebody else.
              this.keyWanted = inApp();
            } else {
              // A sign-in from before may have left lines; a new one cannot have.
              await this.restore(session.user.id);
            }
            await Promise.all([authed(() => rpc('draw_set_nickname', { nickname: name })), change ? null : this.readSettings()]);
            if (this.stale) return null;
            this.me = session!.user.id;
            void this.giveKey();
            this.remember(this.me);
            this.measured();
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
    if (this.stale) return;
    const visit = ++this.visit;
    this.again = null;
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
      this.show(messageScreen('Could not join', inviteProblem(r?.result ?? 'wrong'), [['My drawings', () => this.home()]], r?.result === 'full' ? 'full' : undefined));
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
    // The app keeps no history of its own to go back in.
    if (this.cameFromList && !inApp()) history.back();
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
      this.atList = true;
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

  /** A line begun at one moment showed here at another. */
  private appeared(began: Moment, shown: Moment | null): void {
    if (!shown) return;
    const [ms, give] = [shown.at - began.at, shown.give + began.give];
    // Two estimates can put it a little before it was drawn.
    if (ms >= -give && ms <= MAX_DELAY_MS) noteLine(Math.max(0, ms), give);
  }

  /** Remembers when friends' saved lines came onto the canvas, for those whose live messages are later still. */
  private land(strokes: Stroke[]): void {
    const now = serverNow();
    if (!now || document.hidden) return;
    for (const s of strokes) if (s.author !== this.me && !this.landed.has(s.group)) this.landed.set(s.group, now);
    for (const g of [...this.landed.keys()].slice(0, -MAX_LANDED)) this.landed.delete(g);
  }

  private syncFor(id: string, name: string, user = this.me): Sync {
    let sync = this.syncs.get(id);
    // A restored queue knows the name from the last visit.
    if (sync) sync.name = name;
    else {
      sync = new Sync(id, name, this.outbox.for(user, id), {
        onChange: () => this.saving(),
        onRefused: (group, code) => this.refused(sync!, group, code),
        onSaved: (stroke, position, revision, first, sentAt, deleted) => {
          if (this.shown !== sync) return;
          this.place?.saved(sentAt);
          this.follower?.saved(stroke, position, revision, first, deleted);
          this.pictures?.changed(true);
        },
        onUndone: (_group, revision) => {
          if (this.shown !== sync) return;
          this.follower?.heard(revision);
          this.pictures?.changed(true);
        },
      });
      this.syncs.set(id, sync);
    }
    return sync;
  }

  private async openDrawing(id: string, visit: number): Promise<void> {
    this.leave();
    const ctl = (this.opening = new AbortController());
    const took = stopwatch();
    this.title.textContent = '';
    this.loading.hidden = false;
    this.screen.hidden = true;
    this.atList = false;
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
      const asked = Date.now();
      // The settings read never stops a drawing from opening: the last good row, or the built-in values, stay.
      const settingsRead = this.readSettings(ctl.signal);
      const loaded = await authed(() => loadDrawing(id, this.me, ctl.signal));
      await settingsRead;
      if (!loaded || visit !== this.visit) return;
      const sync = this.syncFor(id, loaded.name);
      this.title.textContent = loaded.name;
      document.title = `${loaded.name} - Doodly`;
      this.adopt(sync, loaded, waiting);
      this.shown = sync;
      // Before the cover comes off, so the finished picture is never seen ahead of a replay.
      this.follow(sync, loaded, asked);
      this.opened(id);
      this.loading.hidden = true;
      const ms = took();
      if (ms !== null) noteOpening(ms);
      this.turnPage();
      this.saving();
    } catch (e) {
      if (ctl.signal.aborted || visit !== this.visit) return;
      this.leave();
      this.shell.hidden = true;
      this.fail(e, () => void this.route());
    }
  }

  /** Leaves or deletes the open drawing. Throws when it did not work, and then the drawing stays open. */
  private async end(sync: Sync, how: 'leave' | 'delete'): Promise<void> {
    this.ending = sync.canvas;
    try {
      await authed(() => rpc(how === 'leave' ? 'draw_leave' : 'draw_delete_canvas', { canvas: sync.canvas }));
    } catch (e) {
      this.ending = '';
      // It may have worked, or somebody else may have been first: the database knows.
      this.follower?.check();
      throw e;
    }
    this.ending = '';
    if (this.shown === sync) this.pictures?.drop();
    this.forget(sync);
    this.confirmation = how === 'leave' ? `You left "${sync.name}".` : `"${sync.name}" was deleted.`;
    if (this.shown === sync) this.home();
  }

  /** Drops the save queue of a drawing that is not this person's any more. */
  private forget(sync: Sync): void {
    sync.discard();
    if (this.syncs.get(sync.canvas) === sync) this.syncs.delete(sync.canvas);
  }

  /** The open drawing was deleted, or this person was removed from it. */
  private closed(sync: Sync): void {
    if (this.shown !== sync || this.ending === sync.canvas) return;
    this.pictures?.drop();
    this.forget(sync);
    this.visit++;
    this.leave();
    this.say('');
    // So that a reload, or going back, does not try to open it again.
    history.replaceState(null, '', location.pathname + location.search);
    this.cameFromList = false;
    this.show(messageScreen('Drawing closed', `You can no longer open "${sync.name}". You were removed from it, or it was deleted.`, [['My drawings', () => this.home()]]));
  }

  /** Reads the settings row. Failing is silent: the values already in use stay. */
  private readSettings(signal?: AbortSignal): Promise<void> {
    return authed(async () => {
      const q = db().from('draw_settings').select('*').limit(1);
      return unwrap(await (signal ? q.abortSignal(signal) : q));
    })
      .then((rows) => applyServerSettings(rows?.[0]))
      .catch(() => {})
      // Also when the read failed: the last row read is remembered.
      .then(() => {
        if (outdated()) this.retire();
      });
  }

  /** Tells the database that this person has opened the drawing, for who is in charge. Failing is silent. */
  private opened(canvas: string): void {
    void authed(() => rpc('draw_opened', { canvas })).catch(() => {});
  }

  private openClear(opener: HTMLElement): void {
    const sync = this.shown;
    if (!sync) return;
    openClear({
      canvas: sync.canvas,
      opener,
      drawn: () => this.editor.doc.strokes.length > 0,
      seen: () => this.follower?.revision ?? 0,
      linesSaved: () => this.linesSaved(sync),
      // What shows on the canvas comes from the usual catch-up, as for anybody else's change.
      changed: (revision) => {
        if (this.shown !== sync) return;
        this.follower?.heard(revision);
        this.pictures?.changed(true);
      },
    });
  }

  /** Waits a few seconds at most for this person's lines on a drawing to reach the server. */
  private async linesSaved(sync: Sync): Promise<boolean> {
    sync.retryNow();
    const until = performance.now() + settings.clearWaitMs;
    while (sync.pending.length) {
      if (performance.now() >= until) return false;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return true;
  }

  /**
   * Puts a drawing that was read onto the canvas. Opening and reading again after a fault share
   * this, so both keep the lines that are not saved (`extra`, which the read may not hold), leave
   * out lines that were taken back here, and rebuild the undo list to match.
   */
  private adopt(sync: Sync, loaded: Loaded, extra: Stroke[]): void {
    const saved = loaded.strokes.filter((s) => !sync.isGone(s.group));
    const have = new Set(saved.map((s) => s.id));
    const kept = extra.filter((s) => !have.has(s.id) && !sync.isGone(s.group) && !sync.covered(s.id, loaded.revision));
    for (const g of loaded.hidden) this.hidden.add(g);
    const lines = loaded.mine.filter((g) => !sync.isGone(g));
    // Unsaved lines go last, in the order they were drawn, which the old undo list still knows.
    const drawn = this.editor.undoStack.all;
    const rank = (g: string) => (drawn.includes(g) ? drawn.indexOf(g) : drawn.length);
    const groups = [...new Set(kept.map((s) => s.group))].filter((g) => !lines.includes(g));
    lines.push(...groups.sort((a, b) => rank(a) - rank(b)));
    this.editor.doc.replaceAll([...saved, ...kept]);
    this.editor.undoStack.replace(lines);
    this.editor.refresh();
  }

  /** Starts keeping the open drawing up to date, from what was read, and replays what was missed. */
  private follow(sync: Sync, read: Loaded, asked: number): void {
    const id = sync.canvas;
    // First, so that it hears of a return before the follower asks the database about it.
    const absence: Absence = new Absence(this.me, id, this.editor.doc, this.editor.view, () => follower.position);
    const follower: Follower = new Follower(id, read.revision, lastPosition(read.strokes), asked, {
      advanced: () => absence.keep(),
      current: (at) => absence.current(at),
      flight: () => sync.flight,
      apply: (rows) => this.apply(sync, rows),
      place: (stroke, position) => this.editor.doc.merge({ place: [[stroke.id, position]] }),
      load: (signal) => authed(() => loadDrawing(id, this.me, signal)),
      drop: (stroke) => this.drop(stroke),
      gone: () => this.closed(sync),
      cleared: () => {
        // A replay under way still holds the cleared lines, and cleared lines are not replayed.
        this.editor.view.stopFullReplay();
        this.say(CLEARED);
      },
      adopt: (loaded, confirmed) => {
        const ids = new Set(confirmed.map((s) => s.id));
        // Not saved, or saved while the read was going on: either way the read may not have them.
        this.adopt(sync, loaded, this.editor.doc.strokes.filter((s) => s.position === undefined || ids.has(s.id)));
      },
    });
    const here = new Here(id, this.me);
    here.subscribe(() => this.showHere());
    const live = new Live(id, this.me, {
      announce: (message) => follower.announce(message),
      people: () => {
        // The check finds out whether this person is still one of them.
        follower.check();
        here.refresh();
      },
      line: (message) => {
        const line = readLine(message);
        if (!line) return;
        const playing = this.editor.view.playLine(line);
        // The saved line overtook its own live messages. Left out, the slowest lines would be missing.
        const landed = playing || line.n > 0 || line.at === undefined ? null : this.landed.get(line.id);
        if (landed) this.appeared({ at: line.at!, give: line.give! }, landed);
        if (line.end) this.arriving.done(line.id);
        else if (playing) this.arriving.heard(line.id);
      },
      joined: (again) => {
        // Whatever was missed before the channel was joined, or while it was lost, shows up now.
        follower.check();
        // The connection is back, so queues waiting out a failure go now. An answer alone does not
        // show that: a single lost reply would then cancel the wait after it.
        this.syncs.forEach((s) => s.retryNow());
        if (again) {
          void this.readSettings();
          here.refresh();
        }
      },
      present: (keys) => here.setKeys(keys),
      cut: () => {
        noteError('live too_many');
        this.pace.cut();
      },
      // Probes the server, so a quiet phone learns whether it is still connected.
      lost: () => {
        noteError('live lost');
        follower.check();
      },
    });
    this.follower = follower;
    this.pictures = new Pictures(id, {
      strokes: () => this.editor.doc.strokes,
      revision: () => follower.revision,
      busy: () => this.editor.view.drawing || sync.unsaved || follower.behind,
      published: () => tellApp({ type: 'picture', canvas: id }),
    });
    // The last person to draw may have gone before a picture was made.
    if (read.revision > 0) this.pictures.changed(false);
    this.absence = absence;
    absence.open();
    this.here = here;
    this.live = live;
    const sender = new LineSender(
      (message) => live.sendLine(message),
      () => live.canSend && here.others.length > 0,
      () => this.pace.rate,
    );
    const place = new Place(id, (answer) => this.answered(answer));
    this.sender = sender;
    this.place = place;
    this.editor.hooks.line = {
      start: (line) => {
        // Asked for every line, also while waiting, so the wait is for the request now on its way.
        if (place.claim()) this.waiting = true;
        if (this.waiting) sender.hold();
        void keepClock();
        sender.start(line, Math.random() * settings.measureOneIn < 1 ? serverNow() : null);
      },
      point: (x, y, t) => {
        place.keep();
        sender.point(x, y, t);
      },
      end: (x, y, parts) => sender.end(x, y, parts),
      abort: () => sender.abort(),
    };
    live.start();
  }

  /** The server has said whether there is a place, or has not said in time. */
  private answered(answer: Answer): void {
    const waited = this.waiting;
    this.waiting = false;
    if (answer !== 'no') {
      if (!waited) return;
      // The messages first, so the others start playing before the saved line reaches them.
      this.sender?.release();
      this.shown?.release();
      return;
    }
    const groups = this.shown?.refuseHeld() ?? [];
    // A place lost between two lines takes nothing away.
    if (!groups.length && !this.editor.view.drawing) return void this.sender?.release();
    this.sender?.discard();
    for (const g of groups) this.editor.undoStack.remove(g);
    this.editor.view.refuseLines(groups);
    this.editor.refresh();
    this.say(noPlaceText());
  }

  /** Rows the database sent: lines to show and lines taken back. Lines this person took back here stay off. */
  private apply(sync: Sync, rows: Row[]): void {
    if (rows.some((r) => r.author_id !== this.me)) this.pictures?.changed(false);
    const put: Stroke[] = [];
    const remove: string[] = [];
    // A clear turns the old page over, so it is copied before the lines go.
    if (rows.some((r) => r.deleted && r.clear_revision !== null)) this.turnPage(true);
    for (const r of rows) {
      // Saved or taken back, the line is no longer on its way.
      this.arriving.done(r.group_id);
      if (r.deleted) {
        remove.push(r.id);
        continue;
      }
      const s = rowStroke(r);
      if (s && !sync.isGone(s.group)) put.push(s);
    }
    this.editor.doc.merge({ put, remove });
    this.land(put);
    const left = new Set(this.editor.doc.strokes.map((s) => s.group));
    for (const r of rows) {
      // A line saved partly after a clear stays, with its place in the undo list.
      if (!r.deleted || left.has(r.group_id)) continue;
      // Only a cleared line can come back. One taken back on another phone or tab cannot.
      if (r.clear_revision === null) this.hidden.delete(r.group_id);
      else if (this.editor.undoStack.all.includes(r.group_id)) this.hidden.add(r.group_id);
      this.editor.undoStack.remove(r.group_id);
      // A line taken back stops playing, even when none of it ever reached the drawing here.
      this.editor.view.dropLine(r.group_id);
    }
    this.relist(put.map((s) => s.group).filter((g) => this.hidden.has(g)));
    this.editor.refresh();
  }

  /** Takes away a line that was sent again and turns out to be undone or cleared. */
  private drop(stroke: Stroke): void {
    const here = this.editor.doc.strokes.find((s) => s.id === stroke.id);
    if (!here || here.position !== undefined) return;
    this.editor.doc.merge({ remove: [here.id] });
    if (!this.editor.doc.strokes.some((s) => s.group === here.group)) {
      this.hidden.add(here.group);
      this.editor.undoStack.remove(here.group);
    }
    this.editor.refresh();
  }

  /** Puts restored lines of this person back in the undo list, in the order they were saved. */
  private relist(back: string[]): void {
    if (!back.length) return;
    const at = new Map<string, number>();
    for (const s of this.editor.doc.strokes) if (s.position !== undefined && !at.has(s.group)) at.set(s.group, s.position);
    // Lines not saved yet are the newest and keep their order.
    const place = (g: string) => at.get(g) ?? Number.MAX_SAFE_INTEGER;
    for (const g of back) this.hidden.delete(g);
    this.editor.undoStack.replace([...new Set([...this.editor.undoStack.all, ...back])].sort((a, b) => place(a) - place(b)));
  }

  private showHere(): void {
    const others = this.here?.others ?? [];
    // Both ends of a measured line need it, so it is asked for as soon as there is somebody to draw with.
    if (others.length) void keepClock();
    // The line of somebody who has left must not pass to whoever stayed; one still coming is heard again at once.
    if (this.present.some((id) => !others.some((p) => p.id === id))) this.arriving.clear();
    this.present = others.map((p) => p.id);
    this.hereLine.textContent = hereText(others.map((p) => p.nickname));
    this.peek.show(others, this.arriving.any);
  }

  /**
   * A page turns over: a blank one on opening a drawing, or the old picture after a clear. It lies
   * over the paper only while it moves, and takes no taps.
   */
  private turnPage(old = false): void {
    const leaf = byId('leaf');
    arrest(leaf);
    leaf.replaceChildren();
    const turning = move(leaf, [{ visibility: 'visible', transform: 'none' }, { opacity: 1, offset: 0.8 }, { visibility: 'visible', transform: 'rotateX(100deg)', opacity: 0.3 }], 420, { easing: 'ease-in' });
    if (!turning || !old) return;
    const copy = document.createElement('canvas');
    const cache = byId('paper').querySelector('canvas')!;
    copy.width = copy.height = cache.width;
    copy.getContext('2d')!.drawImage(cache, 0, 0);
    leaf.append(copy);
    turning.onfinish = () => leaf.replaceChildren();
  }

  /** Stops showing the drawing. A line being drawn is dropped, so it can never land in the next drawing. */
  private leave(): void {
    const owed = this.pictures?.stop() ? this.shown : null;
    this.pictures = null;
    // Nothing drawn is lost by leaving: lines still waiting for a place are saved.
    this.shown?.release();
    if (owed) void this.pictureLater(owed);
    this.place?.leave();
    this.place = this.sender = null;
    this.waiting = false;
    this.shown = null;
    this.hidden.clear();
    this.follower?.stop();
    this.live?.stop();
    this.here?.stop();
    this.follower = this.live = this.here = null;
    this.absence?.stop();
    this.absence = null;
    this.arriving.clear();
    this.landed.clear();
    this.present = [];
    this.peek.reset();
    this.hereLine.textContent = '';
    this.editor.closeTray();
    closePeople();
    closeClear();
    this.editor.view.abort();
    this.editor.hooks.line = undefined;
    this.editor.view.clearLines();
    this.editor.view.stopReplay();
    this.shell.hidden = true;
    this.top.hidden = true;
    this.loading.hidden = true;
    document.body.classList.remove('drawing');
    document.title = 'Doodly';
    this.saving();
  }

  /** The drawing was left before its last line or undo was saved. Once it is, the picture is made from what the server has. */
  private async pictureLater(sync: Sync): Promise<void> {
    const until = performance.now() + settings.requestTimeoutMs;
    while (sync.unsaved && performance.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
    if (sync.unsaved || this.stale || this.shown === sync || this.syncs.get(sync.canvas) !== sync) return;
    try {
      const read = await authed(() => loadDrawing(sync.canvas, this.me, new AbortController().signal));
      if (!read) return;
      await publish(sync.canvas, read.revision, read.strokes);
      tellApp({ type: 'picture', canvas: sync.canvas });
    } catch {
      // The next person to open the drawing makes it.
    }
  }

  private refused(sync: Sync, group: string, code: string): void {
    if (code === 'not_found' && this.shown === sync) return this.closed(sync);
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
    this.atList = false;
    this.again = null;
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
    const screen = messageScreen(title, say(e), actions, e instanceof ServerError && e.kind === 'unreachable' ? 'offline' : undefined);
    this.show(screen);
    if (e instanceof ServerError && e.kind === 'unreachable') {
      this.again = again;
      void this.sayKept(screen);
    }
  }

  private async sayKept(screen: HTMLElement): Promise<void> {
    let user = this.me;
    try {
      user ||= localStorage.getItem(USER_KEY) ?? '';
    } catch {
      // Storage is blocked, so nothing is kept either.
    }
    if (user && (await this.outbox.load(user)).length) screen.querySelector('p')?.after(h('p', null, 'Your unsent lines are kept on this phone.'));
  }

  private showOffline(): void {
    this.offlineLabel.textContent = offline() ? 'Offline' : '';
    this.saving();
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
    const kept = stuck === 'unreachable' && navigator.onLine === false && this.outbox.safe;
    const text = this.note || (kept ? KEPT_OFFLINE : stuck ? say(PROBLEMS[stuck]) : this.waited ? 'Saving…' : '');
    // Only a change is written, so the same words are not read out again.
    if (this.noticeText.textContent !== text) {
      // Kept only for the eye, while the message slips away.
      this.noticeText.dataset.last = text ? '' : (this.noticeText.textContent ?? '');
      this.noticeText.textContent = text;
    }
    // A small drawing goes with the messages about being offline or full.
    this.notice.dataset.mood = !this.note && stuck === 'unreachable' ? 'offline' : /is full|drawing right now/.test(text) ? 'full' : '';
    this.notice.dataset.empty = String(!text);
    this.retry.hidden = this.note !== '' || stuck !== 'unreachable';
    this.close.hidden = this.note === '';
  }
}

export function startApp(editor: Editor): void {
  new App(editor).start();
}
