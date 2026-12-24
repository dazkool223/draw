import type { Page } from '@playwright/test';

export interface Shot {
  w: number;
  h: number;
  rgba: Buffer;
}

/** Screenshot of the paper as the user sees it, decoded to RGBA. */
/** `settle: false` skips waiting for frames, for pages whose clock is faked. */
export async function shot(page: Page, settle = true): Promise<Shot> {
  if (settle) await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  // A turning page, or a tray or panel on its way out, lies over the paper for a moment.
  if (settle) await page.evaluate(() => Promise.all(['leaf', 'tray', 'people', 'clear'].flatMap((id) => document.getElementById(id)?.getAnimations() ?? []).map((a) => a.finished.catch(() => {}))));
  const png = await page.locator('#paper').screenshot();
  const out = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let s = '';
    for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
    return { w: c.width, h: c.height, b64: btoa(s) };
  }, png.toString('base64'));
  return { w: out.w, h: out.h, rgba: Buffer.from(out.b64, 'base64') };
}

export function px(s: Shot, fx: number, fy: number): [number, number, number] {
  const x = Math.min(s.w - 1, Math.floor(fx * s.w));
  const y = Math.min(s.h - 1, Math.floor(fy * s.h));
  const i = (y * s.w + x) * 4;
  return [s.rgba[i], s.rgba[i + 1], s.rgba[i + 2]];
}

export const isWhite = (c: number[]) => c.every((v) => v >= 250);

/** Ink thickness down one column, in fractions of the canvas height (anti-aliased coverage, against white). */
export function thickness(s: Shot, fx: number): number {
  const x = Math.min(s.w - 1, Math.floor(fx * s.w));
  let sum = 0;
  for (let y = 0; y < s.h; y++) {
    const i = (y * s.w + x) * 4;
    sum += (255 * 3 - s.rgba[i] - s.rgba[i + 1] - s.rgba[i + 2]) / (255 * 3);
  }
  return sum / s.h;
}

/** Bounding box of non-white pixels as fractions of the canvas. */
export function inkBox(s: Shot) {
  let x0 = s.w, y0 = s.h, x1 = -1, y1 = -1;
  for (let y = 0; y < s.h; y++)
    for (let x = 0; x < s.w; x++) {
      const i = (y * s.w + x) * 4;
      if (s.rgba[i] < 128 || s.rgba[i + 1] < 128 || s.rgba[i + 2] < 128) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
  if (x1 < 0) return null;
  return { x0: x0 / s.w, y0: y0 / s.h, x1: (x1 + 1) / s.w, y1: (y1 + 1) / s.h };
}

export async function paperBox(page: Page) {
  // An undo nudges the paper for a moment; it is measured where it comes to rest.
  await page.evaluate(() => Promise.all((document.getElementById('paper')?.getAnimations() ?? []).map((a) => a.finished.catch(() => {}))));
  const b = await page.locator('#paper').boundingBox();
  if (!b) throw new Error('no paper');
  return b;
}

/** Point in the paper, as fractions 0..1, to page coordinates. */
export async function at(page: Page, fx: number, fy: number) {
  const b = await paperBox(page);
  return { x: b.x + fx * b.width, y: b.y + fy * b.height };
}

export async function drag(page: Page, from: [number, number], to: [number, number], steps = 20, delayMs = 0) {
  const a = await at(page, ...from);
  const b = await at(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps);
    if (delayMs) await page.waitForTimeout(delayMs);
  }
  await page.mouse.up();
}

/** The tray's opener. Colours and sizes share the one tray. */
export const colourButton = (page: Page) => page.getByRole('button', { name: /^Colour:/ });
export const moreButton = (page: Page) => page.getByRole('button', { name: 'More', exact: true });

async function open(button: ReturnType<typeof moreButton>) {
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
}
/** Waits for what opened to settle, so that its buttons have their own size. */
export async function openTray(page: Page) {
  await open(colourButton(page));
  await page.evaluate(() => Promise.all((document.getElementById('tray')!.getAnimations({ subtree: true })).map((a) => a.finished.catch(() => {}))));
}
export const openMore = (page: Page) => open(moreButton(page));

/** Chooses a tool, colour or size. Colours and sizes are in the tray, which is closed again after. */
export async function pick(page: Page, name: string) {
  const radio = page.getByRole('radio', { name, exact: true });
  if (name === 'Pen' || name === 'Eraser') return radio.click();
  await openTray(page);
  await radio.click();
  await colourButton(page).click();
}

/** True when any pixel within `r` pixels of the point is not white. */
export function inkNear(s: Shot, fx: number, fy: number, r = 4): boolean {
  const cx = Math.floor(fx * s.w), cy = Math.floor(fy * s.h);
  for (let y = Math.max(0, cy - r); y <= Math.min(s.h - 1, cy + r); y++)
    for (let x = Math.max(0, cx - r); x <= Math.min(s.w - 1, cx + r); x++) {
      const i = (y * s.w + x) * 4;
      if (s.rgba[i] < 250 || s.rgba[i + 1] < 250 || s.rgba[i + 2] < 250) return true;
    }
  return false;
}

/** Largest per-channel difference between two screenshots of the same size. */
export function maxDiff(a: Shot, b: Shot): number {
  let m = 0;
  for (let i = 0; i < a.rgba.length; i += 4)
    for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(a.rgba[i + c] - b.rgba[i + c]));
  return m;
}

/**
 * How far apart two pictures of the same line are: the largest distance, in device pixels, from an
 * inked pixel (more than half dark) in one picture to the nearest inked pixel in the other.
 */
export function inkGap(a: Shot, b: Shot, max = 4): number {
  const inked = (s: Shot, x: number, y: number) => s.rgba[(y * s.w + x) * 4] < 128;
  const one = (p: Shot, q: Shot) => {
    let worst = 0;
    for (let y = 0; y < p.h; y++)
      for (let x = 0; x < p.w; x++) {
        if (!inked(p, x, y)) continue;
        let r = 0;
        search: for (; r <= max; r++)
          for (let dy = -r; dy <= r; dy++)
            for (let dx = -r; dx <= r; dx++) {
              if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
              const qx = x + dx, qy = y + dy;
              if (qx >= 0 && qy >= 0 && qx < q.w && qy < q.h && inked(q, qx, qy)) break search;
            }
        worst = Math.max(worst, r);
      }
    return worst;
  };
  return Math.max(one(a, b), one(b, a));
}

export interface PointerRecord { type: string; t: number; x: number; y: number }

/** Records pointer events on the canvas with their browser timestamps, to know what was drawn when. */
export async function record(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { rec: PointerRecord[] };
    w.rec = [];
    const el = document.getElementById('drawing-canvas')!;
    for (const type of ['pointerdown', 'pointermove', 'pointerup'])
      el.addEventListener(type, (e) => w.rec.push({ type, t: e.timeStamp, x: (e as PointerEvent).clientX, y: (e as PointerEvent).clientY }));
  });
  return () => page.evaluate(() => (window as unknown as { rec: PointerRecord[] }).rec);
}

/** The one button that reads "Replay" in "more", and "Skip" above the toolbar while a replay plays. */
export const replayButton = (page: Page) => page.locator('[data-replay]');

/** Taps Replay, through "more", or Skip. */
export async function pressReplay(page: Page) {
  if ((await replayButton(page).getAttribute('aria-label')) === 'Replay') await openMore(page);
  await replayButton(page).click();
}
