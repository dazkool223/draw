import { Bake } from './bake';
import type { Stroke } from './document';
import type { LineMessage } from './line-message';
import type { Moment } from './clock';
import { settings } from './settings';

/** What playing needs from the canvas around it. */
export interface LinesHost {
  /** How many strokes of this line are on the drawing. */
  saved(id: string): number;
  /** False while a saved line may not take over yet. */
  canRelease(): boolean;
  /** The line is no longer held: its saved strokes are to be painted now, before the screen is next shown. */
  release(id: string): void;
  /** A line that is measured, and that began at this moment, is on the screen for the first time. */
  appeared(began: Moment): void;
}

interface Line {
  /** The points received so far; the third number of each is ms since the line began. */
  stroke: Stroke;
  /** The number, in the sender's counting, of the next point expected. */
  next: number;
  /** When playback starts, the moment in the line it starts from, and how far it has come. */
  start: number;
  from: number;
  head: number;
  /** When `head` was last moved on. */
  at: number;
  /** When the last message came. */
  heard: number;
  /** The last point the playhead has passed. */
  cursor: number;
  ended: boolean;
  /** How many strokes the whole line was saved as; 0 while not known. */
  parts: number;
  /** How many of them are on the drawing. */
  saved: number;
  /** Given up on for now, after a long silence. */
  hidden: boolean;
  /** When a measured line began, until it has been seen. */
  began: Moment | null;
  bake: Bake;
}

/** Lines held at once, and points held for one line. */
const MAX_LINES = 20;
const MAX_POINTS = 200_000;
/** The longest step one frame may take while playing, so a slow frame never makes a jump. */
const FRAME_CAP_MS = 100;
/** This far behind, or further, plays at double speed; nearer, in between. */
const CATCH_UP_MS = 250;
/** Where playback resumes before a point that came too late to be played at its own time. */
const LATE_LEAD_MS = 16;
/** With the last message lost, the saved strokes take over after this much silence. */
const END_LOST_MS = 500;

const lastTime = (l: Line) => l.stroke.points[l.stroke.points.length - 1];
const playedOut = (l: Line, now: number) => now >= l.start && l.head >= lastTime(l);

/**
 * Plays other people's lines as they were drawn, on a canvas of its own that is there only while
 * there is a line. A line is held until its saved strokes can take its place. Knows nothing about
 * the network or the document.
 */
export class LiveLines {
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private lines = new Map<string, Line>();
  /** Lines that are finished with, so late messages do not bring them back. */
  private over = new Set<string>();
  private frame = 0;
  private timer = 0;
  private px = 0;
  private scale = 1;

  constructor(private parent: HTMLElement, private before: HTMLElement, private host: LinesHost) {
    this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.dataset.testid = 'live-lines';
  }

  /** The canvas, while it is on the page. */
  get element(): HTMLCanvasElement | null {
    return this.canvas.isConnected ? this.canvas : null;
  }

  has(id: string): boolean {
    return this.lines.has(id);
  }

  receive(m: LineMessage): void {
    if (this.over.has(m.id)) return;
    const now = performance.now();
    const line = this.lines.get(m.id) ?? this.begin(m, now);
    if (!line || line.ended) return;
    this.advance(line, now);
    const points = m.points.slice(Math.max(0, line.next - m.n) * 3);
    const held = line.stroke.points;
    if (points.length && held.length) {
      if (points[2] < lastTime(line) || (held.length + points.length) / 3 > MAX_POINTS) return;
      // Behind the playhead: the points were late, so it goes back to meet them and catches up.
      if (points[2] < line.head) line.head = Math.max(lastTime(line), points[2] - LATE_LEAD_MS);
    }
    for (const v of points) held.push(v);
    line.next = Math.max(line.next, m.n + m.points.length / 3);
    if (m.end) {
      held[held.length - 3] = m.end.x;
      held[held.length - 2] = m.end.y;
      line.ended = true;
      line.parts = m.end.parts;
    }
    line.heard = now;
    line.hidden = false;
    this.step();
  }

  /** The saved strokes on the drawing may have changed, or they may be free to take over now. */
  check(): void {
    if (!this.lines.size) return;
    for (const [id, line] of this.lines) {
      const saved = this.host.saved(id);
      // Saved strokes that have gone again were taken back, so the line goes too.
      if (line.saved && !saved) this.forget(id);
      else line.saved = saved;
    }
    this.step();
  }

  /** The line was taken back: it goes at once, and does not come back. */
  drop(id: string): void {
    const had = this.lines.has(id);
    this.forget(id);
    if (had) this.step();
  }

  /** Takes off every line that is complete, without playing the rest of it. Says whether there was one. */
  dropFinished(): boolean {
    const done = [...this.lines].filter(([, l]) => l.ended || l.saved > 0);
    for (const [id] of done) this.forget(id);
    if (done.length) this.step();
    return done.length > 0;
  }

  clear(): void {
    this.lines.clear();
    this.over.clear();
    this.step();
  }

  resize(px: number, scale: number): void {
    this.px = px;
    this.scale = scale;
    this.lines.forEach((l) => l.bake.reset());
    if (!this.element) return;
    this.canvas.width = this.canvas.height = px;
    this.paint();
  }

  private forget(id: string): void {
    this.lines.delete(id);
    this.over.add(id);
  }

  private begin(m: LineMessage, now: number): Line | null {
    if (!m.points.length) return null;
    if (this.lines.size >= MAX_LINES) {
      // Room is made only by a line already given up on; otherwise the new one is left out.
      const stale = [...this.lines].find(([, l]) => l.hidden);
      if (!stale) return null;
      this.lines.delete(stale[0]);
    }
    // A phone that sends less often than usual is played further behind, so its line does not stop and start.
    const slower = Math.max(0, (m.every ?? 0) - 1000 / settings.updatesPerSecond);
    const start = now + settings.smoothingDelayMs + slower;
    const from = m.points[2];
    const line: Line = {
      stroke: { id: m.id, group: m.id, part: 0, kind: m.kind, colour: m.colour, width: m.width, points: [] },
      next: m.n,
      start,
      from,
      head: from,
      at: start,
      heard: now,
      cursor: 0,
      ended: false,
      parts: 0,
      saved: 0,
      hidden: false,
      // Only from its very start, and not while nobody is looking.
      began: m.n === 0 && m.at !== undefined && !document.hidden ? { at: m.at, give: m.give ?? 0 } : null,
      bake: new Bake(),
    };
    this.lines.set(m.id, line);
    if (!this.element) this.attach();
    return line;
  }

  private attach(): void {
    this.canvas.width = this.canvas.height = this.px;
    this.parent.insertBefore(this.canvas, this.before);
    document.addEventListener('visibilitychange', this.visible);
  }

  private detach(): void {
    this.canvas.remove();
    document.removeEventListener('visibilitychange', this.visible);
  }

  /** Moves the playhead on to `now`. */
  private advance(l: Line, now: number): void {
    if (now <= l.at || !l.stroke.points.length) return;
    const elapsed = now - l.at;
    l.at = now;
    // Where the playhead would be if every point had come in time.
    const target = l.from + (now - l.start);
    if (l.head >= lastTime(l)) {
      // Nothing to show: the clock just runs, so a pause in the drawing is a pause here.
      l.head = Math.max(l.head + elapsed, target);
    } else {
      const step = Math.min(elapsed, FRAME_CAP_MS);
      l.head += step * (1 + Math.max(0, Math.min(1, (target - l.head - step) / CATCH_UP_MS)));
    }
    if ((l.ended || l.saved > 0) && target - l.head > settings.behindMs) l.head = Math.max(l.head, lastTime(l));
  }

  /** After being away there is no point in watching what is already over. */
  private visible = (): void => {
    if (document.hidden) {
      for (const l of this.lines.values()) l.began = null;
      return;
    }
    const now = performance.now();
    for (const l of this.lines.values()) {
      const finished = l.ended || l.saved > 0;
      if (finished) l.start = Math.min(l.start, now);
      // A finished line is shown whole; one still being drawn jumps to where it would be by now.
      l.head = Math.max(l.head, finished ? lastTime(l) : l.from + (now - l.start));
      l.at = Math.max(l.at, now);
    }
    this.step();
  };

  /** Brings every line up to date, hands over those that are ready, paints, and arranges the next look. */
  private step = (): void => {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    const now = performance.now();
    let moving = false;
    let wake = Infinity;
    for (const [id, l] of this.lines) {
      this.advance(l, now);
      const done = playedOut(l, now);
      const silent = now - l.heard;
      if (!l.saved) l.hidden = done && silent >= settings.abandonedMs;
      else {
        const all = l.parts ? l.saved >= l.parts : silent >= END_LOST_MS;
        // A long silence also releases a line whose other parts never came, so none is held for ever.
        if (l.hidden || (done && (all || silent >= settings.abandonedMs))) {
          if (this.host.canRelease()) {
            this.forget(id);
            this.host.release(id);
            // A dot can be saved before it was ever played.
            this.seen(l);
            continue;
          }
          l.hidden = false;
        }
      }
      if (!l.hidden && !done) moving = true;
      for (const after of [END_LOST_MS, settings.abandonedMs]) if (l.heard + after > now) wake = Math.min(wake, l.heard + after);
    }
    if (!this.lines.size) return this.detach();
    this.paint();
    if (moving) this.frame = requestAnimationFrame(this.step);
    else if (wake < Infinity) this.timer = window.setTimeout(this.step, wake - now + 1);
  };

  private seen(l: Line): void {
    if (!l.began) return;
    this.host.appeared(l.began);
    l.began = null;
  }

  /** The lines in the order they arrived, each up to its playhead. */
  private paint(): void {
    const now = performance.now();
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const l of this.lines.values()) {
      const p = l.stroke.points;
      if (l.hidden || now < l.start) continue;
      this.seen(l);
      const n = p.length / 3;
      while (l.cursor + 1 < n && p[(l.cursor + 1) * 3 + 2] <= l.head) l.cursor++;
      const i = l.cursor * 3;
      if (l.cursor + 1 < n) {
        const span = p[i + 5] - p[i + 2];
        const f = span > 0 ? Math.max(0, (l.head - p[i + 2]) / span) : 1;
        const tip = [p[i] + (p[i + 3] - p[i]) * f, p[i + 1] + (p[i + 4] - p[i + 1]) * f, 0];
        l.bake.paint(this.ctx, l.stroke, l.cursor + 1, tip, this.scale);
      } else {
        l.bake.paint(this.ctx, l.stroke, l.cursor, p.slice(i, i + 3), this.scale);
      }
    }
  }
}
