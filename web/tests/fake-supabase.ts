import { createHash, randomUUID } from 'node:crypto';
import type { BrowserContext, Route, WebSocketRoute } from '@playwright/test';

/**
 * A stand-in for the Supabase project, answering the page's requests inside the browser. It holds
 * one in-memory state, so several browser contexts (several people) can share it, and it follows
 * the rules and error codes of supabase/migrations/20261217120000_draw_save_drawings.sql, with
 * clearing, restoring and the clean-up of 20261224140000_draw_clear_and_restore.sql, and removing,
 * leaving, deleting and who takes over of 20261225120000_draw_manage.sql.
 * It also plays the part of the Realtime service on a websocket, with the messages the client
 * library really sends and expects (protocol 2.0.0): joins that check membership from the access
 * token, heartbeats, presence, leaving, and the database's `changed` announcement each time a
 * drawing's revision rises. Nothing here ever reaches the network.
 */

const ORIGIN = /^https:\/\/tpdngjniapvciaykeozw\.supabase\.co\//;
const SOCKET = /^wss:\/\/tpdngjniapvciaykeozw\.supabase\.co\/realtime\/v1\/websocket/;
const TOPIC = /^realtime:draw:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const COLOURS = ['#000000', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#6d4c41'];

export interface Req {
  method: string;
  /** Such as auth/signup, rest/draw_strokes or rpc/draw_save_stroke. */
  path: string;
  query: URLSearchParams;
  body: any;
  /** The signed-in person, or null. */
  user: string | null;
}

export type Fault =
  /** An answer with this status, in place of the real one. A 540 has a plain text body. */
  | { kind: 'status'; status: number; body?: unknown }
  /** The connection fails before the server sees the request. */
  | { kind: 'abort' }
  /** The server applies the request and the reply never arrives. */
  | { kind: 'lose' }
  /** The server answers late. */
  | { kind: 'delay'; ms: number }
  /** The server reads its data at once and the reply is slow to arrive, so it can be out of date. */
  | { kind: 'late'; ms: number };

export interface Injection {
  when: (r: Req) => boolean;
  fault: Fault;
  times: number;
  hits: number;
  clear(): void;
}

export interface StrokeRow {
  id: string;
  canvas_id: string;
  author_id: string;
  group_id: string;
  part: number;
  position: number;
  revision: number;
  kind: 'pen' | 'eraser';
  colour: string;
  width: number;
  points: number[];
  deleted: boolean;
  clear_revision: number | null;
  /** Date.now() when the stroke was undone or cleared. */
  removed_at: number | null;
  created_at: string;
}

interface Canvas {
  id: string;
  name: string;
  created_by: string | null;
  created_at: string;
  revision: number;
  last_position: number;
  stroke_count: number;
  clear_revision: number | null;
  cleared_at: string | null;
}

/** One phone's websocket. A person may have several, and one socket may carry several channels. */
interface Sock {
  ws: WebSocketRoute;
  user: string | null;
  /** The channels joined on this socket, by topic. */
  topics: Map<string, { joinRef: string; canvas: string; key: string }>;
}

/** Someone tracked on a drawing's channel. `sock` is null for an entry put there by a test. */
interface Here {
  canvas: string;
  sock: Sock | null;
  key: string;
  ref: string;
  meta: Record<string, unknown>;
}

/** A `line` message as it went through the fake. */
export interface SentLine {
  from: string | null;
  canvas: string;
  payload: any;
  /** Date.now() when it reached the fake. */
  at: number;
}

interface Reply {
  status: number;
  body?: unknown;
  /** A string body that is JSON (a function that returns text), not plain text. */
  json?: boolean;
}

const fail = (status: number, message: string): Reply => ({
  status,
  body: { code: `PT${status}`, message, details: null, hint: null },
});
const authFail = (status: number, code: string, msg: string): Reply => ({ status, body: { code: status, error_code: code, msg } });
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Postgres btrim: spaces only. */
const btrim = (s: string) => s.replace(/^ +| +$/g, '');

export class FakeSupabase {
  users = new Map<string, { epoch: number; refresh: Set<string> }>();
  profiles = new Map<string, { id: string; nickname: string; created_at: string }>();
  canvases = new Map<string, Canvas>();
  /** `seen` is Date.now() when the member last opened the drawing. */
  members: Array<{ canvas_id: string; user_id: string; role: string; joined_at: string; seen: number }> = [];
  creators = new Map<string, { note: string }>();
  creatorCodes = new Map<string, { note: string; expires: number }>();
  invites = new Map<string, { hash: string; created_at: string; expires_at: string }>();
  wrongCodes: Array<{ user: string; at: number }> = [];
  /** Approve everybody who sets a nickname, as most tests are not about approval. */
  approveNewPeople = false;
  private tick = 0;
  strokes: StrokeRow[] = [];
  /** The places to draw that are held, as draw_places; `drawnAt` is Date.now() of the last renewal. */
  places: Array<{ canvas_id: string; user_id: string; drawnAt: number }> = [];
  settings: Record<string, unknown> = {
    id: true,
    updates_per_second: 10,
    smoothing_delay_ms: 100,
    people_drawing_at_once: 2,
    members_per_drawing: 5,
    points_before_split: 2000,
    place_idle_seconds: 30,
    abandoned_line_seconds: 10,
    longest_replay_seconds: 15,
    picture_quiet_seconds: 5,
    picture_size: 512,
    oldest_version: 1,
    app_link: null,
  };
  /** The limits of the real functions; lowered by tests that would otherwise need thousands of strokes. */
  perMinute = 300;
  maxStrokes = 10000;
  anonymousDisabled = false;
  /** What draw_measure took, by entry id, with what came with it. */
  measured = new Map<string, { version: string; phone: string; device: string; kind: string; ago: number; ms?: number; give_ms?: number; what?: string }>();
  /** The functions of ticket 14 are not there, as for a project whose migration is not applied. */
  withoutMeasuring = false;
  /** The newest picture of each drawing, and the widget keys by person. */
  pictures = new Map<string, { revision: number; png: string }>();
  widgetKeys: Array<{ user: string; key: string }> = [];
  /** The table and functions of ticket 17 are not there. */
  withoutPictures = false;
  /** The space for everybody together is used up. */
  full = false;
  calls: Req[] = [];
  private injections: Injection[] = [];

  // Realtime
  sockets: Sock[] = [];
  /** Every websocket the browsers opened. */
  connections = 0;
  /** Every join asked for, with the answer. */
  joins: Array<{ topic: string; user: string | null; ok: boolean }> = [];
  /** Announcements made, with whether they were sent. */
  announcements: Array<{ canvas: string; revision: number; sent: boolean }> = [];
  /** Joins are refused, as for a project whose migration is not applied. */
  refuseJoins = false;
  /** New websockets are closed as soon as they open. */
  rejectSockets = false;
  /** Announcements are lost: none are sent while this is on. */
  muted = false;
  /** The next this many announcements are lost. */
  private dropNext = 0;
  private cut = new Set<string>();
  /** Questions about places wait here until `answerPlaces`; null when they go straight through. */
  private placeGate: { open: Promise<void>; release: () => void } | null = null;
  /** Every `line` message a phone sent. */
  lines: SentLine[] = [];
  /** Returning true loses a `line` message on its way. */
  dropLine: ((line: SentLine) => boolean) | null = null;
  /** `line` messages waiting to be delivered; null when they go straight through. */
  private held: Array<() => void> | null = null;
  private present: Here[] = [];
  private presenceRef = 0;

  // ---------------------------------------------------------------- wiring

  async attach(context: BrowserContext): Promise<void> {
    await context.route(ORIGIN, (route) => this.handle(route));
    await context.routeWebSocket(SOCKET, (ws) => this.accept(ws));
  }

  /** Makes matching requests fail, for `times` requests (default: until cleared). */
  inject(when: (r: Req) => boolean, fault: Fault, times = Infinity): Injection {
    const inj: Injection = { when, fault, times, hits: 0, clear: () => (this.injections = this.injections.filter((i) => i !== inj)) };
    this.injections.push(inj);
    return inj;
  }

  /** Requests to the database function `name`. */
  rpc = (name: string) => (r: Req) => r.path === `rpc/${name}`;

  /** Requests that reached the server for one of the four functions, in order. */
  rpcCalls(name: string): Req[] {
    return this.calls.filter(this.rpc(name));
  }

  // ---------------------------------------------------------------- state for tests

  userByNickname(nickname: string): string {
    const p = [...this.profiles.values()].find((x) => x.nickname === nickname);
    if (!p) throw new Error(`no person called ${nickname}`);
    return p.id;
  }

  canvasByName(name: string): Canvas {
    const c = [...this.canvases.values()].find((x) => x.name === name);
    if (!c) throw new Error(`no drawing called ${name}`);
    return c;
  }

  /** The saved, not undone strokes of a drawing, in order. */
  live(canvas: string): StrokeRow[] {
    return this.strokes.filter((s) => s.canvas_id === canvas && !s.deleted).sort((a, b) => a.position - b.position);
  }

  addCanvas(owner: string, name: string): string {
    const id = randomUUID();
    this.canvases.set(id, { id, name, created_by: owner, created_at: new Date().toISOString(), revision: 0, last_position: 0, stroke_count: 0, clear_revision: null, cleared_at: null });
    this.join(id, owner, 'creator');
    return id;
  }

  /** A person joins a drawing; joined_at never repeats, so the order is certain. */
  join(canvas: string, user: string, role = 'member'): void {
    this.members.push({ canvas_id: canvas, user_id: user, role, joined_at: new Date(Date.now() + this.tick++).toISOString(), seen: Date.now() });
    this.announcePeople(canvas);
  }

  approve(user: string, note = 'test'): void {
    this.creators.set(user, { note });
  }

  /** What the owner gets from draw_private.new_creator_code. */
  newCreatorCode(note = 'test', expiresInMs = 7 * 86400000): string {
    const code = this.randomCode(16);
    this.creatorCodes.set(this.hash(code), { note, expires: Date.now() + expiresInMs });
    return code.replace(/(.{4})(?!$)/g, '$1-');
  }

  /** The drawing's current invite code is not stored, so tests read it from what the page showed. Makes it run out. */
  expireInvite(canvas: string): void {
    this.invites.get(canvas)!.expires_at = new Date(Date.now() - 1000).toISOString();
  }

  /** Makes the drawing a new invite as if from another phone, and returns its code. */
  replaceInvite(canvas: string): string {
    const creator = this.members.find((m) => m.canvas_id === canvas && m.role === 'creator')!.user_id;
    const reply = this.newInvite({ canvas }, creator);
    return (reply.body as Array<{ code: string }>)[0].code;
  }

  /** Wrong codes already tried by a person within the hour. */
  addWrongCodes(user: string, n: number): void {
    for (let i = 0; i < n; i++) this.wrongCodes.push({ user, at: Date.now() });
  }

  private randomCode(n: number): string {
    const letters = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    return Array.from({ length: n }, () => letters[Math.floor(Math.random() * 32)]).join('');
  }

  private hash(code: string): string {
    return createHash('sha256').update(code.slice(0, 100).toUpperCase().replace(/[^0-9A-Z]/g, '')).digest('hex');
  }

  /** Puts a stroke in a drawing the way a save would, without any checks. */
  insertStroke(canvas: string, author: string, s: Partial<StrokeRow> & Pick<StrokeRow, 'points'>): StrokeRow {
    const c = this.canvases.get(canvas)!;
    this.bump(c);
    c.last_position++;
    c.stroke_count++;
    const id = s.id ?? randomUUID();
    const row: StrokeRow = {
      id,
      canvas_id: canvas,
      author_id: author,
      group_id: s.group_id ?? id,
      part: s.part ?? 0,
      position: c.last_position,
      revision: c.revision,
      kind: s.kind ?? 'pen',
      colour: s.colour ?? '#000000',
      width: s.width ?? 100,
      points: s.points,
      deleted: false,
      clear_revision: null,
      removed_at: null,
      created_at: new Date().toISOString(),
    };
    this.strokes.push(row);
    // The trigger: a saved line renews its author's place if it is still held, and never makes one.
    const place = this.placesHeld(canvas).find((p) => p.user_id === author);
    if (place) place.drawnAt = Date.now();
    return row;
  }

  /** The places of a drawing that have not run out. Those of removed members are gone with the membership. */
  private placesHeld(canvas: string) {
    const idle = Number(this.settings.place_idle_seconds) * 1000;
    return this.places.filter((p) => p.canvas_id === canvas && Date.now() - p.drawnAt <= idle && this.member(canvas, p.user_id));
  }

  /** The nicknames of the people holding a place. */
  holders(canvas: string): string[] {
    return this.placesHeld(canvas)
      .map((p) => this.profiles.get(p.user_id)!.nickname)
      .sort();
  }

  /** Keeps every draw_take_place from reaching the server until `answerPlaces`. */
  holdPlaces(): void {
    let release = () => {};
    const open = new Promise<void>((resolve) => (release = resolve));
    this.placeGate ??= { open, release };
  }

  answerPlaces(): void {
    this.placeGate?.release();
    this.placeGate = null;
  }

  /** Makes every place older, as time passing without a renewal would. */
  agePlaces(ms: number): void {
    for (const p of this.places) p.drawnAt -= ms;
  }

  /** Makes every clear and removal older, as time passing would. */
  ageClears(ms: number): void {
    for (const s of this.strokes) if (s.removed_at !== null) s.removed_at -= ms;
    for (const c of this.canvases.values()) if (c.cleared_at !== null) c.cleared_at = new Date(Date.parse(c.cleared_at) - ms).toISOString();
  }

  /** The hourly job, draw_private.clean_up: no revision rises. */
  cleanUp(): void {
    const older = (s: StrokeRow, ms: number) => s.deleted && s.removed_at !== null && s.removed_at <= Date.now() - ms;
    for (const s of this.strokes) {
      if (!older(s, 24 * 3600000) || !s.points.length) continue;
      s.points = [];
      this.canvases.get(s.canvas_id)!.stroke_count--;
    }
    this.strokes = this.strokes.filter((s) => !(older(s, 7 * 86400000) && !s.points.length));
  }

  /** Makes every access token handed out so far run out, as an hour passing would. */
  expireTokens(): void {
    for (const u of this.users.values()) u.epoch++;
  }

  deleteUser(id: string): void {
    this.users.delete(id);
  }

  /** A friend undoes their line, as if from another phone. */
  undoAs(canvas: string, group: string, user: string): void {
    this.undoLine({ canvas, stroke_group: group }, user);
  }

  // ---------------------------------------------------------------- realtime, for tests

  /** Cuts a person off: their requests fail, their sockets close and their joins are refused, until `restore`. */
  cutOff(user: string): void {
    this.cut.add(user);
    this.sockets.filter((s) => s.user === user).forEach((s) => s.ws.close());
  }

  restore(user: string): void {
    this.cut.delete(user);
  }

  /** Loses the next `n` announcements. */
  dropAnnouncements(n: number): void {
    this.dropNext = n;
  }

  /** Closes every websocket from the server's side, as a restart would. */
  closeSockets(): void {
    this.sockets.slice().forEach((s) => s.ws.close({ code: 1012, reason: 'restart' }));
  }

  /** Closes every channel on a drawing but not the sockets, as when the access token runs out on the server. */
  closeChannels(canvas?: string): void {
    for (const s of this.sockets)
      for (const [topic, t] of [...s.topics]) if (!canvas || t.canvas === canvas) this.closeTopic(s, topic);
  }

  /** What the service does to a phone that sends too many messages: says why, then closes its channels. */
  cutForMessages(user: string, message = 'Too many messages per second'): void {
    for (const s of this.sockets.filter((x) => x.user === user))
      for (const [topic, t] of [...s.topics]) {
        this.push(s, t.joinRef, null, topic, 'system', { extension: 'system', status: 'error', message, channel: topic.slice(9) });
        this.closeTopic(s, topic);
      }
  }

  /** The people who have this drawing's channel joined, by key. */
  keysHere(canvas: string): string[] {
    return this.present.filter((p) => p.canvas === canvas).map((p) => p.key);
  }

  /** Channels joined on a drawing now. */
  joined(canvas: string): number {
    return this.sockets.reduce((n, s) => n + [...s.topics.values()].filter((t) => t.canvas === canvas).length, 0);
  }

  /** Somebody who is not a member shows up on the channel, as a hostile phone would make it. */
  spoofPresence(canvas: string, key: string): void {
    this.track(null, canvas, key, {});
  }

  /** Keeps `line` messages back until `releaseLines`, as a connection that stalls does. */
  holdLines(): void {
    this.held ??= [];
  }

  /** Delivers what was held, all at once and in order. */
  releaseLines(): void {
    const held = this.held ?? [];
    this.held = null;
    held.forEach((deliver) => deliver());
  }

  /** Puts a `line` message with any payload at all on the drawing's channel, as a hostile phone could. */
  sendLine(canvas: string, payload: unknown): void {
    this.relayLine(null, canvas, Buffer.from(JSON.stringify(payload ?? null)));
  }

  /** A phone's binary broadcast (kind 3): the service passes it on to the others on the channel. */
  private pushed(from: Sock, frame: Buffer): void {
    if (frame[0] !== 3) return;
    const [, joinRef, ref, topicLen, eventLen, meta, encoding] = frame;
    let at = 7 + joinRef + ref;
    const topic = frame.subarray(at, (at += topicLen)).toString();
    const event = frame.subarray(at, (at += eventLen)).toString();
    const body = frame.subarray(at + meta);
    const joined = from.topics.get(topic);
    if (!joined || encoding !== 1 || event !== 'line') return;
    const line: SentLine = { from: from.user, canvas: joined.canvas, payload: JSON.parse(body.toString()), at: Date.now() };
    this.lines.push(line);
    if (!this.dropLine?.(line)) this.relayLine(from, joined.canvas, body);
  }

  private relayLine(from: Sock | null, canvas: string, body: Buffer): void {
    const topic = Buffer.from(`realtime:draw:${canvas}`);
    const event = Buffer.from('line');
    const frame = Buffer.concat([Buffer.from([4, topic.length, event.length, 0, 1]), topic, event, body]);
    const deliver = () => {
      for (const s of this.sockets) if (s !== from && s.topics.has(topic.toString())) this.send(s, () => s.ws.send(frame));
    };
    if (this.held) this.held.push(deliver);
    else deliver();
  }

  /** A drawing's revision rises: the announcement goes to everybody on its channel, in the same step. */
  private bump(c: Canvas): void {
    c.revision++;
    const lost = this.muted || this.dropNext > 0;
    if (this.dropNext > 0) this.dropNext--;
    this.announcements.push({ canvas: c.id, revision: c.revision, sent: !lost });
    if (lost) return;
    this.announceRaw(c.id, { revision: c.revision, id: randomUUID() });
  }

  /** Sends a `changed` message with any payload at all to everybody on the drawing's channel. */
  announceRaw(canvas: string, payload: unknown, name = 'changed'): void {
    // What the real service sends for realtime.send: a binary user broadcast, with an id it adds.
    const topic = Buffer.from(`realtime:draw:${canvas}`);
    const event = Buffer.from(name);
    const body = Buffer.from(JSON.stringify(payload ?? null));
    const frame = Buffer.concat([Buffer.from([4, topic.length, event.length, 0, 1]), topic, event, body]);
    for (const s of this.sockets) if (s.topics.has(topic.toString())) this.send(s, () => s.ws.send(frame));
  }

  /** The trigger on the members. The service remembers who may listen, so a removed person hears it too. */
  private announcePeople(canvas: string): void {
    if (!this.muted) this.announceRaw(canvas, { id: randomUUID() }, 'people');
  }

  private send(s: Sock, how: () => void): void {
    try {
      how();
    } catch {
      // The socket is already gone.
    }
  }

  private push(s: Sock, joinRef: string | null, ref: string | null, topic: string, event: string, payload: unknown): void {
    this.send(s, () => s.ws.send(JSON.stringify([joinRef, ref, topic, event, payload])));
  }

  private accept(ws: WebSocketRoute): void {
    this.connections++;
    const sock: Sock = { ws, user: null, topics: new Map() };
    if (this.rejectSockets) {
      ws.close({ code: 1013, reason: 'try again later' });
      return;
    }
    this.sockets.push(sock);
    ws.onClose(() => {
      this.sockets = this.sockets.filter((s) => s !== sock);
      for (const topic of [...sock.topics.keys()]) this.leaveTopic(sock, topic);
    });
    ws.onMessage((raw) => {
      if (typeof raw !== 'string') return this.pushed(sock, raw);
      const [joinRef, ref, topic, event, payload] = JSON.parse(raw);
      this.message(sock, joinRef, ref, topic, event, payload ?? {});
    });
  }

  private message(sock: Sock, joinRef: string | null, ref: string | null, topic: string, event: string, payload: any): void {
    const reply = (status: 'ok' | 'error', response: unknown = {}) => this.push(sock, joinRef, ref, topic, 'phx_reply', { status, response });
    if (topic === 'phoenix' && event === 'heartbeat') return this.push(sock, null, ref, 'phoenix', 'phx_reply', { status: 'ok', response: {} });
    const joined = sock.topics.get(topic);
    switch (event) {
      case 'phx_join': {
        const canvas = TOPIC.exec(topic)?.[1] ?? '';
        const who = this.who(String(payload.access_token ?? ''));
        sock.user = who.user;
        // A private channel: only a signed-in member who has not been cut off may join.
        const ok = !this.refuseJoins && !!canvas && payload.config?.private === true && !!who.user && !this.cut.has(who.user) && this.member(canvas, who.user);
        this.joins.push({ topic, user: who.user, ok });
        if (who.user && this.cut.has(who.user)) return sock.ws.close();
        if (!ok) return reply('error', { reason: 'Unauthorized: You do not have permissions to read from this Channel topic' });
        // Joining again on the same socket starts from nothing, as a new channel process does.
        if (joined) this.leaveTopic(sock, topic);
        sock.topics.set(topic, { joinRef: joinRef!, canvas, key: payload.config?.presence?.key || randomUUID() });
        reply('ok', { postgres_changes: [] });
        const state: Record<string, { metas: unknown[] }> = {};
        for (const p of this.present.filter((x) => x.canvas === canvas)) (state[p.key] ??= { metas: [] }).metas.push({ ...p.meta, phx_ref: p.ref });
        this.push(sock, joinRef, null, topic, 'presence_state', state);
        return;
      }
      case 'presence': {
        if (!joined) return;
        if (payload.event === 'track') this.track(sock, joined.canvas, joined.key, payload.payload ?? {});
        else if (payload.event === 'untrack') this.untrack(sock, topic);
        return reply('ok');
      }
      case 'access_token': {
        if (!joined) return;
        const who = this.who(String(payload.access_token ?? ''));
        sock.user = who.user;
        // The service closes a channel whose token is no longer good, and does not join it again.
        if (!who.user || this.cut.has(who.user)) return this.closeTopic(sock, topic);
        return reply('ok');
      }
      case 'phx_leave':
        if (!joined) return reply('ok');
        this.leaveTopic(sock, topic);
        reply('ok');
        this.push(sock, joinRef, null, topic, 'phx_close', {});
        return;
      default:
        // Nothing else a phone pushes is allowed. A line arrives as a binary frame instead.
        return reply('error', { reason: 'not allowed' });
    }
  }

  private track(sock: Sock | null, canvas: string, key: string, meta: Record<string, unknown>): void {
    const topic = `realtime:draw:${canvas}`;
    this.present = this.present.filter((p) => !(p.sock === sock && p.canvas === canvas && p.key === key && sock !== null));
    const entry: Here = { canvas, sock, key, ref: String(++this.presenceRef), meta };
    this.present.push(entry);
    this.diff(topic, { joins: { [key]: { metas: [{ ...meta, phx_ref: entry.ref }] } }, leaves: {} });
  }

  private untrack(sock: Sock, topic: string): void {
    const gone = this.present.filter((p) => p.sock === sock && `realtime:draw:${p.canvas}` === topic);
    this.present = this.present.filter((p) => !gone.includes(p));
    for (const p of gone) this.diff(topic, { joins: {}, leaves: { [p.key]: { metas: [{ ...p.meta, phx_ref: p.ref }] } } });
  }

  private leaveTopic(sock: Sock, topic: string): void {
    this.untrack(sock, topic);
    sock.topics.delete(topic);
  }

  private closeTopic(sock: Sock, topic: string): void {
    const t = sock.topics.get(topic);
    if (!t) return;
    this.leaveTopic(sock, topic);
    this.push(sock, t.joinRef, null, topic, 'phx_close', {});
  }

  /** Tells everybody on the channel who came and who left. */
  private diff(topic: string, payload: unknown): void {
    for (const s of this.sockets) {
      const t = s.topics.get(topic);
      if (t) this.push(s, t.joinRef, null, topic, 'presence_diff', payload);
    }
  }

  // ---------------------------------------------------------------- requests

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': '*' };
    if (request.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          ...cors,
          'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? '*',
          'access-control-allow-methods': '*',
        },
      });
      return;
    }
    const url = new URL(request.url());
    const auth = (request.headers()['authorization'] ?? '').replace(/^Bearer /, '');
    const req: Req = {
      method: request.method(),
      path: url.pathname.replace(/^\/(auth|rest)\/v1\//, '$1/').replace(/^rest\/rpc\//, 'rpc/'),
      query: url.searchParams,
      body: request.postData() ? request.postDataJSON() : null,
      user: null,
    };
    const who = this.who(auth);
    req.user = who.user;
    this.calls.push(req);

    if (req.user && this.cut.has(req.user)) {
      await route.abort('failed').catch(() => {});
      return;
    }
    const inj = this.injections.find((i) => i.hits < i.times && i.when(req));
    if (inj) inj.hits++;
    const fault = inj?.fault;
    const send = async (r: Reply) => {
      const text = typeof r.body === 'string' && !r.json;
      await route
        .fulfill({
          status: r.status,
          headers: { ...cors, 'content-type': text ? 'text/plain' : 'application/json' },
          body: r.body === undefined ? '' : text ? (r.body as string) : JSON.stringify(r.body),
        })
        .catch(() => {});
    };
    const lose = () => route.abort('failed').catch(() => {});

    if (fault?.kind === 'abort') return lose();
    if (fault?.kind === 'status') return send({ status: fault.status, body: fault.body ?? (fault.status === 540 ? 'Project paused' : { message: 'fault' }) });
    if (fault?.kind === 'delay') await sleep(fault.ms);
    if (req.path === 'rpc/draw_take_place') await this.placeGate?.open;

    const reply = who.expired && req.path !== 'auth/token' && req.path !== 'auth/signup'
      ? { status: 401, body: { code: 'PGRST301', message: 'JWT expired' } }
      : this.dispatch(req);
    if (fault?.kind === 'lose') return lose();
    if (fault?.kind === 'late') {
      const then = JSON.stringify(reply.body);
      await sleep(fault.ms);
      return send({ status: reply.status, body: JSON.parse(then) });
    }
    await send(reply);
  }

  /** Who a bearer token belongs to. A token of a deleted person or from before an expiry is `expired`. */
  private who(token: string): { user: string | null; expired: boolean } {
    const parts = token.split('.');
    if (parts.length !== 3) return { user: null, expired: false };
    try {
      const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
      const u = this.users.get(p.sub);
      return u && u.epoch === p.epoch ? { user: p.sub, expired: false } : { user: null, expired: true };
    } catch {
      return { user: null, expired: false };
    }
  }

  private session(id: string): Reply {
    const u = this.users.get(id)!;
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const refresh = randomUUID();
    u.refresh.add(refresh);
    return {
      status: 200,
      body: {
        access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, role: 'authenticated', aud: 'authenticated', exp, epoch: u.epoch, is_anonymous: true })}.sig`,
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: exp,
        refresh_token: refresh,
        user: { id, aud: 'authenticated', role: 'authenticated', is_anonymous: true, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
      },
    };
  }

  private dispatch(req: Req): Reply {
    if (req.path === 'auth/signup') {
      if (this.anonymousDisabled) return authFail(422, 'anonymous_provider_disabled', 'Anonymous sign-ins are disabled');
      const id = randomUUID();
      this.users.set(id, { epoch: 0, refresh: new Set() });
      return this.session(id);
    }
    if (req.path === 'auth/token') {
      const token = req.body?.refresh_token;
      for (const [id, u] of this.users) if (u.refresh.has(token)) return this.session(id);
      return authFail(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
    }
    if (req.path === 'auth/logout') return { status: 204 };
    if (req.path.startsWith('rpc/') && req.method === 'POST') return this.call(req.path.slice(4), req.body ?? {}, req.user);
    if (req.path.startsWith('rest/') && req.method === 'GET') return this.select(req.path.slice(5), req.query, req.user);
    return { status: 404, body: { message: 'not found' } };
  }

  // ---------------------------------------------------------------- reading, with row security

  private member(canvas: string, user: string | null): boolean {
    return user !== null && this.members.some((m) => m.canvas_id === canvas && m.user_id === user);
  }

  private isCreator(canvas: string, user: string | null): boolean {
    return user !== null && this.members.some((m) => m.canvas_id === canvas && m.user_id === user && m.role === 'creator');
  }

  private select(table: string, q: URLSearchParams, user: string | null): Reply {
    if (!user) return { status: 401, body: { code: '42501', message: 'permission denied' } };
    let rows: Array<Record<string, any>>;
    switch (table) {
      case 'draw_settings':
        rows = [this.settings];
        break;
      case 'draw_profiles':
        rows = [...this.profiles.values()].filter((p) => p.id === user || this.members.some((a) => a.user_id === user && this.members.some((b) => b.canvas_id === a.canvas_id && b.user_id === p.id)));
        break;
      case 'draw_canvases':
        rows = [...this.canvases.values()].filter((c) => this.member(c.id, user));
        break;
      case 'draw_members':
        rows = this.members.filter((m) => m.user_id === user || this.member(m.canvas_id, user));
        break;
      case 'draw_creators':
        // Only the person's own row, and only the user_id column: anything else is refused, as the grant does.
        if ((q.get('select') ?? '*') !== 'user_id') return { status: 403, body: { code: '42501', message: 'permission denied for table draw_creators' } };
        rows = this.creators.has(user) ? [{ user_id: user }] : [];
        break;
      case 'draw_invites':
        if (!(q.get('select') ?? '*').split(',').every((c) => ['canvas_id', 'created_at', 'expires_at'].includes(c))) return { status: 403, body: { code: '42501', message: 'permission denied for table draw_invites' } };
        rows = [...this.invites].filter(([c]) => this.isCreator(c, user)).map(([c, i]) => ({ canvas_id: c, created_at: i.created_at, expires_at: i.expires_at }));
        break;
      case 'draw_pictures':
        if (this.withoutPictures) return { status: 404, body: { code: 'PGRST205', message: 'Could not find the table' } };
        if ((q.get('select') ?? '*') !== 'revision') return { status: 403, body: { code: '42501', message: 'permission denied for table draw_pictures' } };
        rows = [...this.pictures].filter(([c]) => this.member(c, user)).map(([c, p]) => ({ canvas_id: c, revision: p.revision }));
        break;
      case 'draw_strokes':
        rows = this.strokes.filter((s) => this.member(s.canvas_id, user));
        break;
      default:
        return { status: 404, body: { code: '42P01', message: `no table ${table}` } };
    }
    for (const [key, value] of q) {
      if (['select', 'order', 'limit', 'offset'].includes(key)) continue;
      const dot = value.indexOf('.');
      const op = value.slice(0, dot);
      const arg = value.slice(dot + 1);
      rows = rows.filter((r) => {
        const v = r[key];
        const a = typeof v === 'number' ? Number(arg) : typeof v === 'boolean' ? arg === 'true' : arg;
        if (op === 'in') return arg.slice(1, -1).split(',').includes(String(v));
        return op === 'eq' ? v === a : op === 'neq' ? v !== a : op === 'gt' ? v > a : op === 'gte' ? v >= a : op === 'lt' ? v < a : op === 'lte' ? v <= a : false;
      });
    }
    for (const spec of (q.get('order') ?? '').split(',').filter(Boolean).reverse()) {
      const [col, dir] = spec.split('.');
      const sign = dir === 'desc' ? -1 : 1;
      rows = [...rows].sort((a, b) => (a[col] < b[col] ? -sign : a[col] > b[col] ? sign : 0));
    }
    // PostgREST sends at most 1000 rows whatever the page asks for.
    rows = rows.slice(0, Math.min(Number(q.get('limit') ?? 1000), 1000));
    const cols = (q.get('select') ?? '*').split(',');
    return {
      status: 200,
      body: cols.includes('*') ? rows : rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]]))),
    };
  }

  // ---------------------------------------------------------------- the database functions

  private call(name: string, a: any, user: string | null): Reply {
    if (!user) return fail(401, 'not_signed_in');
    switch (name) {
      case 'draw_set_nickname':
        return this.setNickname(a, user);
      case 'draw_create_canvas':
        return this.createCanvas(a, user);
      case 'draw_save_stroke':
        return this.saveStroke(a, user);
      case 'draw_undo_line':
        return this.undoLine(a, user);
      case 'draw_clear':
        return this.clear(a, user);
      case 'draw_restore':
        return this.restoreClear(a, user);
      case 'draw_use_creator_code':
        return this.useCreatorCode(a, user);
      case 'draw_new_invite':
        return this.newInvite(a, user);
      case 'draw_join':
        return this.joinWith(a, user);
      case 'draw_remove_member': {
        if (!this.isCreator(a.canvas, user)) return fail(404, 'not_found');
        if (!a.person || a.person === user) return fail(400, 'bad_request');
        if (this.member(a.canvas, a.person)) {
          this.invites.delete(a.canvas);
          this.endMembership(a.canvas, a.person);
        }
        return { status: 204 };
      }
      case 'draw_make_creator': {
        if (!this.isCreator(a.canvas, user)) return fail(404, 'not_found');
        const m = this.members.find((x) => x.canvas_id === a.canvas && x.user_id === a.person);
        if (!m) return fail(404, 'not_member');
        m.role = 'creator';
        this.announcePeople(a.canvas);
        return { status: 204 };
      }
      case 'draw_leave':
        if (this.member(a.canvas, user)) this.endMembership(a.canvas, user);
        return { status: 204 };
      case 'draw_delete_canvas':
        if (!this.isCreator(a.canvas, user)) return fail(404, 'not_found');
        this.deleteCanvas(a.canvas);
        return { status: 204 };
      case 'draw_clock':
        if (this.withoutMeasuring) break;
        return { status: 200, body: Date.now() };
      case 'draw_measure':
        if (this.withoutMeasuring) break;
        return this.measure(a);
      case 'draw_publish_picture':
        if (this.withoutPictures) break;
        return this.publish(a, user);
      case 'draw_new_widget_key': {
        if (this.withoutPictures) break;
        const key = Array.from({ length: 32 }, () => '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 32)]).join('');
        this.widgetKeys.push({ user, key });
        return { status: 200, body: key, json: true };
      }
      case 'draw_opened':
        return this.opened(a, user);
      case 'draw_take_place':
        return this.takePlace(a, user);
      case 'draw_leave_place':
        this.places = this.places.filter((p) => !(p.canvas_id === a.canvas && p.user_id === user));
        return { status: 204 };
    }
    return { status: 404, body: { code: 'PGRST202', message: `Could not find the function ${name}` } };
  }

  private publish(a: any, user: string): Reply {
    if (!this.member(a.canvas, user)) return fail(404, 'not_found');
    const png = Buffer.from(String(a.png), 'base64');
    const size = Number(this.settings.picture_size);
    if (png.toString('latin1', 1, 4) !== 'PNG' || png.readUInt32BE(16) !== size || png.readUInt32BE(20) !== size || png.length > 1048576) return fail(400, 'bad_picture');
    if (!(a.revision >= 1 && a.revision <= this.canvases.get(a.canvas)!.revision)) return fail(400, 'bad_request');
    const newer = a.revision > (this.pictures.get(a.canvas)?.revision ?? 0);
    if (newer) this.pictures.set(a.canvas, { revision: a.revision, png: a.png });
    return { status: 200, body: newer };
  }

  private measure(a: any): Reply {
    const { version, phone, device, entries } = a;
    const whole = (v: unknown, hi: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= hi;
    const good = (e: any) =>
      Object.keys(e).every((k) => ['id', 'ago', 'kind', 'ms', 'give_ms', 'what'].includes(k)) && typeof e.id === 'string' && whole(e.ago, Number.MAX_SAFE_INTEGER) &&
      (e.kind === 'line' ? whole(e.ms, 600000) && whole(e.give_ms, 120000) && e.what === undefined
      : e.kind === 'open' ? whole(e.ms, 600000) && e.give_ms === undefined && e.what === undefined
      : e.kind === 'error' && e.ms === undefined && /^[0-9A-Za-z_:. ]{1,80}$/.test(e.what));
    if (!/^[0-9A-Za-z.-]{1,40}$/.test(version) || !['iphone', 'ipad', 'android', 'computer'].includes(phone) || !device || !Array.isArray(entries) || entries.length > 50 || !entries.every(good)) return fail(400, 'bad_request');
    for (const { id, ...e } of entries) if (!this.measured.has(id)) this.measured.set(id, { version, phone, device, ...e });
    return { status: 204 };
  }

  deleteCanvas(id: string): void {
    this.pictures.delete(id);
    this.canvases.delete(id);
    this.invites.delete(id);
    this.members = this.members.filter((m) => m.canvas_id !== id);
    this.strokes = this.strokes.filter((s) => s.canvas_id !== id);
    this.places = this.places.filter((p) => p.canvas_id !== id);
    this.announcePeople(id);
  }

  /** A membership ends, and somebody stays in charge or the drawing goes. */
  endMembership(canvas: string, user: string): void {
    this.members = this.members.filter((m) => !(m.canvas_id === canvas && m.user_id === user));
    this.places = this.places.filter((p) => !(p.canvas_id === canvas && p.user_id === user));
    const left = this.members.filter((m) => m.canvas_id === canvas).sort((a, b) => (a.joined_at < b.joined_at ? -1 : 1));
    if (!left.length) return this.deleteCanvas(canvas);
    if (!left.some((m) => m.role === 'creator')) left[0].role = 'creator';
    const c = this.canvases.get(canvas)!;
    if (c.created_by === user) c.created_by = null;
    this.announcePeople(canvas);
  }

  private opened(a: any, me: string): Reply {
    const here = this.members.filter((m) => m.canvas_id === a.canvas);
    const mine = here.find((m) => m.user_id === me);
    if (!mine) return fail(404, 'not_found');
    mine.seen = Date.now();
    const since = Date.now() - 14 * 86400000;
    if (mine.role === 'creator' || here.some((m) => m.seen > since && (m.role === 'creator' || m.joined_at < mine.joined_at))) return { status: 204 };
    mine.role = 'creator';
    this.announcePeople(a.canvas);
    return { status: 204 };
  }

  private cleanName(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const s = btrim(raw);
    return [...s].length >= 1 && [...s].length <= 40 ? s : null;
  }

  private setNickname(a: any, me: string): Reply {
    const nickname = this.cleanName(a.nickname);
    if (!nickname) return fail(400, 'bad_name');
    if (this.approveNewPeople) this.approve(me, 'test default');
    this.profiles.set(me, { id: me, nickname, created_at: this.profiles.get(me)?.created_at ?? new Date().toISOString() });
    return { status: 204 };
  }

  private createCanvas(a: any, me: string): Reply {
    const name = this.cleanName(a.name);
    if (!name) return fail(400, 'bad_name');
    if (!a.canvas) return fail(400, 'bad_request');
    if (!this.profiles.has(me)) return fail(403, 'no_profile');
    const old = this.canvases.get(a.canvas);
    if (old) return old.created_by === me ? { status: 204 } : fail(400, 'bad_request');
    if (!this.creators.has(me)) return fail(403, 'not_approved');
    if ([...this.canvases.values()].filter((c) => c.created_by === me).length >= 20) return fail(403, 'too_many_drawings');
    if (this.full) return fail(403, 'storage_full');
    this.canvases.set(a.canvas, {
      id: a.canvas, name, created_by: me, created_at: new Date().toISOString(), revision: 0, last_position: 0, stroke_count: 0,
      clear_revision: null, cleared_at: null,
    });
    this.join(a.canvas, me, 'creator');
    return { status: 204 };
  }

  /** The shared wrong-code limit: 10 in an hour. Needs a profile, as the SQL does. */
  private tooManyWrong(me: string): boolean | Reply {
    if (!this.profiles.has(me)) return fail(403, 'no_profile');
    return this.wrongCodes.filter((w) => w.user === me && w.at > Date.now() - 3600000).length >= 10;
  }

  private useCreatorCode(a: any, me: string): Reply {
    const many = this.tooManyWrong(me);
    if (typeof many !== 'boolean') return many;
    const word = (w: string): Reply => ({ status: 200, body: w, json: true });
    if (many) return word('too_many');
    if (this.creators.has(me)) return word('ok');
    const key = this.hash(String(a.code ?? ''));
    const hit = this.creatorCodes.get(key);
    if (!hit || hit.expires <= Date.now()) {
      this.wrongCodes.push({ user: me, at: Date.now() });
      return word('wrong');
    }
    this.creatorCodes.delete(key);
    this.creators.set(me, { note: hit.note });
    return word('ok');
  }

  private newInvite(a: any, me: string): Reply {
    if (!this.isCreator(a.canvas, me)) return fail(404, 'not_found');
    const code = this.randomCode(8);
    const now = new Date();
    const row = { hash: this.hash(code), created_at: new Date(now.getTime() + this.tick++).toISOString(), expires_at: new Date(now.getTime() + 7 * 86400000).toISOString() };
    this.invites.set(a.canvas, row);
    return { status: 200, body: [{ code, created_at: row.created_at, expires_at: row.expires_at }] };
  }

  private joinWith(a: any, me: string): Reply {
    const many = this.tooManyWrong(me);
    if (typeof many !== 'boolean') return many;
    const answer = (result: string, canvas: string | null = null): Reply => ({ status: 200, body: [{ result, canvas }] });
    if (many) return answer('too_many');
    const key = this.hash(String(a.code ?? ''));
    const found = [...this.invites].find(([, i]) => i.hash === key);
    if (!found) {
      this.wrongCodes.push({ user: me, at: Date.now() });
      return answer('wrong');
    }
    const [canvas, invite] = found;
    if (this.member(canvas, me)) return answer('ok', canvas);
    if (Date.parse(invite.expires_at) <= Date.now()) return answer('expired');
    if (this.members.filter((m) => m.canvas_id === canvas).length >= Number(this.settings.members_per_drawing)) return answer('full');
    this.join(canvas, me);
    return answer('ok', canvas);
  }

  private takePlace(a: any, me: string): Reply {
    if (!this.member(a.canvas, me)) return fail(404, 'not_found');
    const held = this.placesHeld(a.canvas);
    this.places = [...this.places.filter((p) => p.canvas_id !== a.canvas), ...held];
    const answer = (yes: boolean): Reply => ({ status: 200, body: yes });
    const mine = held.find((p) => p.user_id === me);
    if (mine) {
      mine.drawnAt = Date.now();
      return answer(true);
    }
    if (held.length >= Number(this.settings.people_drawing_at_once)) return answer(false);
    this.places.push({ canvas_id: a.canvas, user_id: me, drawnAt: Date.now() });
    return answer(true);
  }

  private validStroke(kind: unknown, colour: unknown, width: unknown, points: unknown): boolean {
    const ok =
      kind === 'pen' ? [40, 100, 220].includes(width as number) && COLOURS.includes(colour as string)
      : kind === 'eraser' ? [250, 600, 1200].includes(width as number) && colour === '#ffffff'
      : false;
    if (!ok || !Array.isArray(points)) return false;
    if (points.length < 3 || points.length > 15000 || points.length % 3 !== 0) return false;
    return points.every((v, i) => Number.isInteger(v) && v >= 0 && v <= (i % 3 === 2 ? 30000 : 10000));
  }

  private saveStroke(a: any, me: string): Reply {
    if (!this.member(a.canvas, me)) return fail(404, 'not_found');
    const canvas = this.canvases.get(a.canvas)!;
    const old = this.strokes.find((s) => s.id === a.stroke);
    if (old) {
      if (old.canvas_id !== a.canvas || old.author_id !== me) return fail(400, 'bad_stroke');
      return { status: 200, body: [{ saved_position: old.position, saved_revision: old.revision, saved_deleted: old.deleted }] };
    }
    const { stroke, stroke_group: group, part } = a;
    if (
      !stroke || !group || !Number.isInteger(part) || part < 0 || part > 1000 ||
      (part === 0) !== (stroke === group) || !this.validStroke(a.kind, a.colour, a.width, a.points)
    ) return fail(400, 'bad_stroke');
    if (part > 0 && !this.strokes.some((s) => s.canvas_id === a.canvas && s.group_id === group && s.part === part - 1 && s.author_id === me && (!s.deleted || s.clear_revision !== null))) {
      return fail(400, 'bad_stroke');
    }
    if (canvas.stroke_count >= this.maxStrokes) return fail(403, 'drawing_full');
    const minuteAgo = Date.now() - 60000;
    if (this.strokes.filter((s) => s.author_id === me && Date.parse(s.created_at) > minuteAgo).length >= this.perMinute) return fail(429, 'too_fast');
    if (this.full) return fail(403, 'storage_full');
    const row = this.insertStroke(a.canvas, me, { id: stroke, group_id: group, part, kind: a.kind, colour: a.colour, width: a.width, points: a.points });
    return { status: 200, body: [{ saved_position: row.position, saved_revision: row.revision, saved_deleted: false }] };
  }

  private undoLine(a: any, me: string): Reply {
    if (!this.member(a.canvas, me)) return fail(404, 'not_found');
    const canvas = this.canvases.get(a.canvas)!;
    // A cleared line still has its points, and is taken back too, so that a restore leaves it away.
    const hit = this.strokes.filter((s) => s.canvas_id === a.canvas && s.group_id === a.stroke_group && s.author_id === me && s.points.length > 0);
    if (!hit.length) return { status: 200, body: canvas.revision };
    this.bump(canvas);
    canvas.stroke_count -= hit.length;
    for (const s of hit) Object.assign(s, { deleted: true, points: [], clear_revision: null, removed_at: Date.now(), revision: canvas.revision });
    return { status: 200, body: canvas.revision };
  }

  private clear(a: any, me: string): Reply {
    if (!this.member(a.canvas, me)) return fail(404, 'not_found');
    if (a.seen === null || a.seen === undefined) return fail(400, 'bad_request');
    const canvas = this.canvases.get(a.canvas)!;
    const answer = (): Reply => ({ status: 200, body: canvas.revision });
    if (canvas.clear_revision !== null && canvas.clear_revision > a.seen) return answer();
    const hit = this.strokes.filter((s) => s.canvas_id === a.canvas && !s.deleted);
    // An empty drawing is not cleared again.
    if (!hit.length) return answer();
    const now = Date.now();
    this.bump(canvas);
    for (const s of hit) Object.assign(s, { deleted: true, clear_revision: canvas.revision, removed_at: now, revision: canvas.revision });
    Object.assign(canvas, { clear_revision: canvas.revision, cleared_at: new Date(now).toISOString() });
    return answer();
  }

  private restoreClear(a: any, me: string): Reply {
    if (!this.member(a.canvas, me)) return fail(404, 'not_found');
    const canvas = this.canvases.get(a.canvas)!;
    if (canvas.clear_revision === null || Date.parse(canvas.cleared_at!) <= Date.now() - 24 * 3600000) return fail(403, 'cannot_restore');
    const hit = this.strokes.filter((s) => s.canvas_id === a.canvas && s.clear_revision === canvas.clear_revision && s.points.length > 0);
    this.bump(canvas);
    for (const s of hit) Object.assign(s, { deleted: false, clear_revision: null, removed_at: null, revision: canvas.revision });
    Object.assign(canvas, { clear_revision: null, cleared_at: null });
    return { status: 200, body: canvas.revision };
  }
}
