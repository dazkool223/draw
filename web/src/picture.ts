import { CANVAS_UNITS, type Stroke } from './document';
import { drawStroke } from './ink';
import { authed, db, rpc, ServerError, unwrap } from './server';
import { settings } from './settings';

/** What the picture is made from. */
export interface PictureHost {
  strokes(): readonly Stroke[];
  /** Every change up to this number is on the canvas. */
  revision(): number;
  /** A line is being drawn, or something is not saved yet: a picture now would soon be old. */
  busy(): boolean;
  /** The server has a new picture of this drawing. */
  published(): void;
}

/** The server does not know pictures yet, so it is not asked again this visit. */
let without = false;

/** Lines with a place are saved. Previews and lines on their way are left out. */
function render(strokes: readonly Stroke[]): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = settings.pictureSize;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const s of strokes) if (s.position !== undefined) drawStroke(ctx, s, canvas.width / CANVAS_UNITS);
  return canvas.toDataURL('image/png').split(',')[1];
}

/** Sends a picture of these lines. The server keeps it when it has none as new. */
export async function publish(canvas: string, revision: number, strokes: readonly Stroke[]): Promise<void> {
  const png = render(strokes);
  await authed(() => rpc('draw_publish_picture', { canvas, revision, png }));
}

/**
 * Keeps the picture for the widgets up to date while a drawing is open. Whoever changed the drawing
 * sends one after a quiet moment. Everybody else waits twice as long and then sends one only if it is
 * still missing, so a phone that vanished, or two people who stopped at once, leave no old picture.
 */
export class Pictures {
  private timer = 0;
  /** This person changed something that no picture sent from here shows. */
  private mine = false;
  private stopped = false;
  private sent = 0;

  constructor(private canvas: string, private host: PictureHost) {
    document.addEventListener('visibilitychange', this.hidden);
  }

  /** The drawing changed, or was opened. */
  changed(byMe: boolean): void {
    if (this.stopped || without) return;
    this.mine ||= byMe;
    this.wait(byMe ? 1 : 2);
  }

  /** Leaving the drawing. What this person changed is sent on the way out. True when it could not be yet. */
  stop(): boolean {
    this.now();
    this.drop();
    return this.mine && !without;
  }

  /** The drawing is not this person's any more. */
  drop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    document.removeEventListener('visibilitychange', this.hidden);
  }

  private wait(times: number): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.due(), settings.pictureQuietMs * times);
  }

  private hidden = (): void => {
    if (document.hidden) this.now();
  };

  /** The page may not get another chance, so the server is not asked first whether it needs one. */
  private now(): void {
    if (this.stopped || !this.mine || without) return;
    // The last line is still being saved. The page mostly lives long enough for another try.
    if (this.host.busy()) return this.wait(0.1);
    clearTimeout(this.timer);
    void this.send().catch(() => {});
  }

  private async due(): Promise<void> {
    if (this.stopped) return;
    if (this.host.busy()) return this.wait(1);
    try {
      const rows = await authed(async () => unwrap(await db().from('draw_pictures').select('revision').eq('canvas_id', this.canvas).limit(1)));
      const there = Number(rows?.[0]?.revision ?? 0);
      if (this.stopped) return;
      if (this.host.busy()) return this.wait(1);
      if (this.host.revision() > there) await this.send();
      else this.mine = false;
    } catch (e) {
      this.failed(e);
    }
  }

  private async send(): Promise<void> {
    const revision = this.host.revision();
    if (revision <= this.sent) return;
    this.sent = revision;
    this.mine = false;
    try {
      await publish(this.canvas, revision, this.host.strokes());
      // Also when somebody else's was as new: this phone's own widget may not have it.
      this.host.published();
    } catch (e) {
      this.sent = 0;
      this.mine = true;
      throw e;
    }
  }

  /** Not reaching the server is no harm: the next change, or the next person to open the drawing, makes a picture. */
  private failed(e: unknown): void {
    if (e instanceof ServerError && e.kind === 'refused' && e.code !== 'not_found' && e.code !== 'bad_picture') without = true;
  }
}
