import { randomUUID } from 'node:crypto';
import { test, expect as baseExpect, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { FakeSupabase } from './fake-supabase';
import { at, drag, maxDiff, paperBox, pick, px, pressReplay, record, replayButton, shot } from './helpers';

const expect = baseExpect.configure({ timeout: 15000 });
// Two or three browsers and many screenshots: a busy computer needs longer than usual.
test.describe.configure({ timeout: 60000 });

let fake: FakeSupabase;
let crashes: string[];
let people: BrowserContext[] = [];
test.beforeEach(() => {
  fake = new FakeSupabase();
  fake.approveNewPeople = true;
  crashes = [];
});
test.afterEach(async () => {
  // The worker's browser outlives the test, and a page left open goes on looking at its canvas every frame.
  await Promise.all(people.splice(0).map((c) => c.close()));
  // Nothing that arrives from another phone may make a page throw.
  expect(crashes).toEqual([]);
});

async function newPerson(browser: Browser, info: TestInfo, nickname: string, extra: Record<string, number> = {}): Promise<Page> {
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const ctx = await browser.newContext(use);
  people.push(ctx);
  await fake.attach(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => crashes.push(e.message));
  const query = new URLSearchParams(Object.entries({ retryBaseMs: 50, retryMaxMs: 200, liveRetryMs: 50, ...extra }).map(([k, v]) => [k, String(v)]));
  await page.goto(`/?${query}`);
  await page.getByLabel('Nickname').fill(nickname);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
  return page;
}

const drawingShown = async (page: Page) => {
  await expect(page.locator('#paper')).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
};
const openDrawing = async (page: Page, id: string) => {
  await page.evaluate((h) => (location.hash = h), `#/d/${id}`);
  await drawingShown(page);
};
async function create(page: Page): Promise<string> {
  await page.getByLabel('Name for a new drawing').fill('Sky');
  await page.getByRole('button', { name: 'Create drawing' }).click();
  await drawingShown(page);
  return fake.canvasByName('Sky').id;
}
async function guest(browser: Browser, info: TestInfo, id: string, nickname: string, extra: Record<string, number> = {}): Promise<Page> {
  const page = await newPerson(browser, info, nickname, extra);
  fake.join(id, fake.userByNickname(nickname));
  await openDrawing(page, id);
  return page;
}
/** Ann makes "Sky" and Bob is a member of it. Both have it open and know the other is there. */
async function pair(browser: Browser, info: TestInfo, extra: Record<string, number> = {}) {
  const ann = await newPerson(browser, info, 'Ann', extra);
  const id = await create(ann);
  const bob = await guest(browser, info, id, 'Bob', extra);
  await expect(ann.locator('#here')).toHaveText('Bob is here');
  await expect(bob.locator('#here')).toHaveText('Ann is here');
  return { ann, bob, id };
}

const isWhite = (c: number[]) => c.every((v) => v >= 250);
const colourAt = async (page: Page, fx: number, fy: number) => px(await shot(page), fx, fy);
const same = (a: Page, b: Page) => expect.poll(async () => maxDiff(await shot(a), await shot(b))).toBe(0);
/** The canvas other people's lines play on. It is there only while there is one. */
const preview = (page: Page) => page.getByTestId('live-lines');

interface Sample {
  /** Date.now() in the page, which is the same clock as the test's. */
  t: number;
  /** For each watched row, how far right and left the ink goes, as fractions of the width; 0 and 1 when there is none. */
  right: number[];
  left: number[];
  /** Whether a replay was playing. */
  replaying: boolean;
}

/**
 * Looks at what the paper shows once every frame: all its canvases, one over the other. A
 * screenshot takes far too long to see how a line grows.
 */
async function watch(page: Page, rows: number[]): Promise<() => Promise<Sample[]>> {
  await page.evaluate((rows) => {
    const size = 200;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = rows.length;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    const w = window as unknown as { samples: Sample[] };
    w.samples = [];
    const tick = () => {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, size, rows.length);
      // Only a thin band of each watched row is copied, which costs a slow machine little.
      for (const layer of document.querySelectorAll<HTMLCanvasElement>('#paper canvas'))
        rows.forEach((fy, i) => ctx.drawImage(layer, 0, Math.floor(fy * layer.height), layer.width, Math.max(1, Math.floor(layer.height / size)), 0, i, size, 1));
      const right: number[] = [];
      const left: number[] = [];
      for (let row = 0; row < rows.length; row++) {
        const d = ctx.getImageData(0, row, size, 1).data;
        let lo = size;
        let hi = -1;
        for (let x = 0; x < size; x++) {
          if (d[x * 4] > 200 && d[x * 4 + 1] > 200 && d[x * 4 + 2] > 200) continue;
          lo = Math.min(lo, x);
          hi = x;
        }
        right.push((hi + 1) / size);
        left.push(lo / size);
      }
      w.samples.push({ t: Date.now(), right, left, replaying: !!document.querySelector('[aria-label=Skip]') });
      requestAnimationFrame(tick);
    };
    tick();
  }, rows);
  return () => page.evaluate(() => (window as unknown as { samples: Sample[] }).samples);
}

const reach = async (samples: () => Promise<Sample[]>, row = 0) => (await samples()).at(-1)!.right[row];
/** When the first watched row first reached this far. */
const reached = (s: Sample[], fx: number) => s.find((v) => v.right[0] >= fx)!.t;

/** Moves the pen, already down, at an even speed. The place follows the clock, so a slow test machine does not change the speed. */
async function glide(page: Page, from: [number, number], to: [number, number], ms: number): Promise<void> {
  const a = await at(page, ...from);
  const b = await at(page, ...to);
  const t0 = Date.now();
  for (;;) {
    const f = Math.min(1, (Date.now() - t0) / ms);
    await page.mouse.move(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f);
    if (f === 1) return;
    await page.waitForTimeout(20);
  }
}
async function penDown(page: Page, fx: number, fy: number): Promise<void> {
  const p = await at(page, fx, fy);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
}
/** A whole line at an even speed. */
async function stroke(page: Page, from: [number, number], to: [number, number], ms: number): Promise<void> {
  await penDown(page, ...from);
  await glide(page, from, to, ms);
  await page.mouse.up();
}

test.describe('sending', () => {
  test('nothing is sent while alone, and someone who arrives mid-line gets only what follows', async ({ browser }, info) => {
    const ann = await newPerson(browser, info, 'Ann');
    const id = await create(ann);
    await expect.poll(() => fake.joined(id)).toBe(1);
    await stroke(ann, [0.1, 0.2], [0.9, 0.2], 600);
    await expect.poll(() => fake.live(id).length).toBe(1);
    expect(fake.lines).toEqual([]);
    await penDown(ann, 0.1, 0.5);
    await glide(ann, [0.1, 0.5], [0.4, 0.5], 500);
    await guest(browser, info, id, 'Bob');
    await expect(ann.locator('#here')).toHaveText('Bob is here');
    expect(fake.lines).toEqual([]);
    await glide(ann, [0.4, 0.5], [0.9, 0.5], 600);
    await ann.mouse.up();
    await expect.poll(() => fake.lines.at(-1)?.payload.end).toBeTruthy();
    expect(fake.lines[0].payload.n).toBeGreaterThan(0);
    expect(fake.lines[0].payload.points[0]).toBeGreaterThan(3000);
  });

  test('points are sent at the rate in the settings, with their own timing, and end where the finger left', async ({ browser }, info) => {
    fake.settings.updates_per_second = 4;
    const { ann, id } = await pair(browser, info);
    const events = await record(ann);
    await penDown(ann, 0.1, 0.5);
    const downAt = Date.now();
    await glide(ann, [0.1, 0.5], [0.9, 0.5], 2000);
    await ann.mouse.up();
    await expect.poll(() => fake.live(id).length).toBe(1);
    const sent = fake.lines.map((l) => l.payload);
    const rec = await events();
    const took = rec.at(-1)!.t - rec[0].t;
    // One message an interval of 250 ms, and the last one at once.
    expect(sent.length).toBeGreaterThanOrEqual(4);
    expect(sent.length).toBeLessThanOrEqual(Math.floor(took / 250) + 2);
    expect(fake.lines[0].at - downAt).toBeGreaterThan(150);
    let n = 0;
    const times: number[] = [];
    for (const [i, m] of sent.entries()) {
      expect(m.n).toBe(n);
      n += m.points.length / 3;
      for (let j = 2; j < m.points.length; j += 3) times.push(m.points[j]);
      expect(!!m.end).toBe(i === sent.length - 1);
    }
    expect(times).toEqual([...times].sort((a, b) => a - b));
    const lastMove = rec.filter((e) => e.type === 'pointermove').at(-1)!;
    expect(Math.abs(times.at(-1)! - (lastMove.t - rec[0].t))).toBeLessThan(100);
    const saved = fake.live(id)[0];
    const end = sent.at(-1).end;
    expect([sent[0].id, end.x, end.y, end.parts]).toEqual([saved.id, saved.points.at(-3), saved.points.at(-2), 1]);
  });
});

test.describe('playing', () => {
  test('playback starts after the smoothing delay in the settings', async ({ browser }, info) => {
    fake.settings.smoothing_delay_ms = 500;
    const { ann, bob } = await pair(browser, info);
    const samples = await watch(bob, [0.5]);
    await penDown(ann, 0.1, 0.5);
    await glide(ann, [0.1, 0.5], [0.5, 0.5], 800);
    await expect.poll(() => reach(samples)).toBeGreaterThan(0.45);
    const first = (await samples()).find((s) => s.right[0] > 0)!;
    expect(first.t - fake.lines[0].at).toBeGreaterThan(450);
    expect(first.t - fake.lines[0].at).toBeLessThan(2000);
    await ann.mouse.up();
  });

  test('late points are caught up at no more than twice the speed, with no jump', async ({ browser }, info) => {
    const { ann, bob } = await pair(browser, info);
    const samples = await watch(bob, [0.5]);
    await penDown(ann, 0.1, 0.5);
    const drawing = glide(ann, [0.1, 0.5], [0.9, 0.5], 4000);
    await ann.waitForTimeout(1000);
    fake.holdLines();
    await ann.waitForTimeout(1200);
    fake.releaseLines();
    await drawing;
    await expect.poll(() => reach(samples)).toBeGreaterThan(0.88);
    const inked = (await samples()).filter((s) => s.right[0] > 0);
    const own = 0.8 / 4000;
    // Speed over stretches of about a quarter second, as a share of the speed it was drawn at.
    const speeds = inked.flatMap((a, i) => {
      const b = inked.slice(i).find((s) => s.t - a.t >= 250);
      return b ? [(b.right[0] - a.right[0]) / (b.t - a.t) / own] : [];
    });
    expect(Math.min(...speeds)).toBeLessThan(0.2);
    expect(Math.max(...speeds)).toBeGreaterThan(1.4);
    expect(Math.max(...speeds)).toBeLessThan(2.8);
    await ann.mouse.up();
  });

  test('a finished line more than two seconds behind is shown whole at once', async ({ browser }, info) => {
    const { ann, bob } = await pair(browser, info);
    const samples = await watch(bob, [0.5]);
    await penDown(ann, 0.1, 0.5);
    await glide(ann, [0.1, 0.5], [0.3, 0.5], 600);
    await expect.poll(() => reach(samples)).toBeGreaterThan(0.25);
    fake.holdLines();
    await glide(ann, [0.3, 0.5], [0.9, 0.5], 5000);
    // No announcement of the saved line, so only the messages can finish it.
    fake.muted = true;
    await ann.mouse.up();
    await expect.poll(() => fake.lines.at(-1)?.payload.end).toBeTruthy();
    const released = Date.now();
    fake.releaseLines();
    await expect.poll(() => reach(samples)).toBeGreaterThan(0.88);
    // At double speed the 5 seconds would take about two and a half.
    expect(reached(await samples(), 0.88) - released).toBeLessThan(1500);
  });

  test('a slow stroke, a pause and a fast finish look the same in the other browser', async ({ browser }, info) => {
    const { ann, bob } = await pair(browser, info);
    const samples = await watch(bob, [0.5]);
    const events = await record(ann);
    await penDown(ann, 0.1, 0.5);
    await glide(ann, [0.1, 0.5], [0.4, 0.5], 1500);
    await ann.waitForTimeout(1500);
    await glide(ann, [0.4, 0.5], [0.9, 0.5], 500);
    await ann.mouse.up();
    await expect.poll(() => reach(samples)).toBeGreaterThan(0.88);
    const box = await paperBox(ann);
    const rec = await events();
    const drawn = (fx: number) => rec.find((e) => (e.x - box.x) / box.width >= fx)!.t;
    const seen = await samples();
    const stretch = (from: number, to: number) => ({ here: drawn(to) - drawn(from), there: reached(seen, to) - reached(seen, from) });
    const slow = stretch(0.15, 0.35);
    const pause = stretch(0.37, 0.48);
    const fast = stretch(0.48, 0.85);
    expect(Math.abs(slow.there - slow.here)).toBeLessThan(400);
    expect(pause.there).toBeGreaterThan(1000);
    expect(Math.abs(pause.there - pause.here)).toBeLessThan(400);
    expect(fast.there).toBeLessThan(800);
    expect(slow.there).toBeGreaterThan(fast.there);
  });

  test('a line that finished while the page was away is shown whole on return', async ({ browser }, info) => {
    const { ann, bob } = await pair(browser, info, { smoothingDelayMs: 1500 });
    const samples = await watch(bob, [0.5]);
    // Without the saved line, only the messages can finish it.
    fake.muted = true;
    const away = (hidden: boolean) =>
      bob.evaluate((h) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden);
    await away(true);
    await stroke(ann, [0.1, 0.5], [0.9, 0.5], 1000);
    await expect.poll(() => fake.lines.at(-1)?.payload.end).toBeTruthy();
    const back = Date.now();
    await away(false);
    await expect.poll(() => reach(samples)).toBeGreaterThan(0.88);
    expect(reached(await samples(), 0.88) - back).toBeLessThan(500);
  });

  test('two people drawing at once are played at the same time @core', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    const carol = await guest(browser, info, id, 'Carol');
    await expect(ann.locator('#here')).toHaveText('Bob and Carol are here');
    await expect(bob.locator('#here')).toHaveText('Ann and Carol are here');
    const samples = await watch(carol, [0.3, 0.7]);
    await Promise.all([stroke(ann, [0.1, 0.3], [0.9, 0.3], 2000), stroke(bob, [0.1, 0.7], [0.9, 0.7], 2000)]);
    await expect.poll(async () => Math.min(await reach(samples, 0), await reach(samples, 1))).toBeGreaterThan(0.88);
    const both = (await samples()).filter((s) => s.right.every((r) => r > 0.2 && r < 0.7));
    expect(both.length).toBeGreaterThan(1);
    await expect(preview(carol)).toHaveCount(0);
    await same(ann, carol);
  });

  test('erasing is seen while it happens', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await pick(ann, 'Large pen');
    await drag(ann, [0.1, 0.5], [0.9, 0.5]);
    await same(ann, bob);
    await pick(ann, 'Eraser');
    await pick(ann, 'Large eraser');
    await penDown(ann, 0.5, 0.2);
    await glide(ann, [0.5, 0.2], [0.5, 0.8], 600);
    await expect.poll(async () => isWhite(await colourAt(bob, 0.5, 0.5))).toBe(true);
    expect(isWhite(await colourAt(bob, 0.3, 0.5))).toBe(false);
    expect(fake.live(id)).toHaveLength(1);
    await ann.mouse.up();
    await expect(preview(bob)).toHaveCount(0);
    await same(ann, bob);
  });
});

test.describe('handing over to the saved line', () => {
  test('the saved line takes over after playback, with no frame that differs', async ({ browser }, info) => {
    fake.settings.smoothing_delay_ms = 500;
    const { ann, bob, id } = await pair(browser, info);
    const samples = await watch(bob, [0.5]);
    await stroke(ann, [0.1, 0.5], [0.9, 0.5], 1200);
    await expect.poll(() => fake.live(id).length).toBe(1);
    await expect(preview(bob)).toHaveCount(0);
    await expect.poll(() => reach(samples)).toBeGreaterThan(0.88);
    const seen = (await samples()).filter((s) => s.right[0] > 0);
    // The saved line arrived long before playback ended, and did not pop up whole.
    expect(reached(seen, 0.88) - seen[0].t).toBeGreaterThan(950);
    for (const [i, s] of seen.entries()) {
      expect(s.left[0]).toBeLessThan(0.12);
      if (i) expect(s.right[0]).toBeGreaterThan(seen[i - 1].right[0] - 0.015);
    }
    expect((await samples()).slice(-seen.length).every((s) => s.right[0] > 0)).toBe(true);
    await same(ann, bob);
  });

  test('a lost last message leaves the saved line to take over', async ({ browser }, info) => {
    const { ann, bob } = await pair(browser, info);
    fake.dropLine = (l) => !!l.payload.end;
    const samples = await watch(bob, [0.5]);
    await stroke(ann, [0.1, 0.5], [0.9, 0.5], 800);
    await expect.poll(() => reach(samples), { timeout: 4000 }).toBeGreaterThan(0.88);
    await expect(preview(bob)).toHaveCount(0, { timeout: 4000 });
    await same(ann, bob);
  });

  test('a line undone while it plays goes at once', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info, { smoothingDelayMs: 1500 });
    const samples = await watch(bob, [0.5]);
    await stroke(ann, [0.1, 0.5], [0.9, 0.5], 2000);
    await expect.poll(() => reach(samples)).toBeGreaterThan(0.2);
    await ann.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => fake.live(id).length).toBe(0);
    await expect(preview(bob)).toHaveCount(0, { timeout: 3000 });
    await bob.waitForTimeout(500);
    expect(await reach(samples)).toBe(0);
  });

  test('a line undone before any of it was read here is never played', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info, { smoothingDelayMs: 2500 });
    const samples = await watch(bob, [0.5]);
    // The save is not announced, so Bob first hears of the line in the database when it is taken back.
    fake.muted = true;
    await stroke(ann, [0.1, 0.5], [0.9, 0.5], 300);
    await expect.poll(() => fake.live(id).length).toBe(1);
    await expect(preview(bob)).toHaveCount(1);
    fake.muted = false;
    await ann.getByRole('button', { name: 'Undo' }).click();
    await expect(preview(bob)).toHaveCount(0, { timeout: 2000 });
    expect((await samples()).every((s) => s.right[0] === 0)).toBe(true);
  });

  test('a line that arrives during a replay stays in sight and takes its place when the replay ends', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await stroke(ann, [0.1, 0.3], [0.9, 0.3], 3000);
    await expect(preview(bob)).toHaveCount(0);
    await same(ann, bob);
    const samples = await watch(bob, [0.7]);
    await pressReplay(bob);
    await stroke(ann, [0.1, 0.7], [0.9, 0.7], 400);
    await expect.poll(() => fake.live(id).length).toBe(2);
    await expect(replayButton(bob)).toHaveAttribute('aria-label', 'Replay');
    await expect(preview(bob)).toHaveCount(0);
    const seen = await samples();
    const first = seen.findIndex((s) => s.right[0] > 0.88);
    expect(seen[first].replaying).toBe(true);
    expect(seen.slice(first).every((s) => s.right[0] > 0.88)).toBe(true);
    await same(ann, bob);
  });
});

test.describe('lines that stop', () => {
  test('a silent line disappears after the set time and returns when it goes on', async ({ browser }, info) => {
    const { ann, bob } = await pair(browser, info, { abandonedMs: 3000 });
    const samples = await watch(bob, [0.5]);
    await penDown(ann, 0.1, 0.5);
    await glide(ann, [0.1, 0.5], [0.5, 0.5], 600);
    await expect.poll(() => reach(samples)).toBeGreaterThan(0.45);
    const quiet = fake.lines.at(-1)!.at;
    await expect.poll(() => reach(samples)).toBe(0);
    expect(Date.now() - quiet).toBeGreaterThan(2800);
    await glide(ann, [0.5, 0.5], [0.8, 0.5], 500);
    await expect.poll(() => reach(samples)).toBeGreaterThan(0.75);
    expect((await samples()).at(-1)!.left[0]).toBeLessThan(0.12);
    await ann.mouse.up();
    await expect(preview(bob)).toHaveCount(0);
    await same(ann, bob);
  });

  test('a drawing left mid-line, by either person, leaves no line behind', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info, { abandonedMs: 3000 });
    const samples = await watch(bob, [0.5]);
    await penDown(ann, 0.1, 0.5);
    await glide(ann, [0.1, 0.5], [0.5, 0.5], 500);
    await expect.poll(() => reach(samples)).toBeGreaterThan(0.45);
    await ann.evaluate(() => (location.hash = ''));
    await ann.mouse.up();
    const sent = fake.lines.length;
    await expect.poll(() => reach(samples)).toBe(0);
    expect(fake.lines.length).toBe(sent);
    expect(fake.live(id)).toHaveLength(0);

    // Now the one watching leaves while a line is playing, and comes back.
    await openDrawing(ann, id);
    await expect(ann.locator('#here')).toHaveText('Bob is here');
    await penDown(ann, 0.1, 0.5);
    await glide(ann, [0.1, 0.5], [0.5, 0.5], 500);
    await expect.poll(() => reach(samples)).toBeGreaterThan(0.45);
    await bob.getByRole('button', { name: 'Back' }).click();
    await expect(preview(bob)).toHaveCount(0);
    await openDrawing(bob, id);
    expect(isWhite(await colourAt(bob, 0.3, 0.5))).toBe(true);
    await ann.mouse.up();
    await same(ann, bob);
  });
});

test.describe('messages that cannot be trusted', () => {
  const good = () => ({ id: randomUUID(), kind: 'pen', colour: '#000000', width: 220, n: 0, points: [1000, 5000, 0, 9000, 5000, 10] });

  test('malformed and oversized messages are ignored and drawing goes on', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    const samples = await watch(bob, [0.5]);
    const many = Array.from({ length: 501 }, (_, i) => [1000 + i * 16, 5000, i]).flat();
    const bad: unknown[] = [
      null,
      7,
      'line',
      [],
      {},
      [good()],
      { ...good(), id: 'abc' },
      { ...good(), id: 5 },
      { ...good(), kind: 'fill' },
      { ...good(), colour: '#123456' },
      { ...good(), colour: 'red' },
      { ...good(), width: 100000 },
      { ...good(), kind: 'eraser' },
      { ...good(), n: -1 },
      { ...good(), n: 0.5 },
      { ...good(), points: 'abc' },
      { ...good(), points: [] },
      { ...good(), points: [1000, 5000, 0, 9000, 5000] },
      { ...good(), points: [1000, 5000, 0, '9000', 5000, 10] },
      { ...good(), points: [1000, 5000, 0, 20000, 5000, 10] },
      { ...good(), points: [1000, -1, 0, 9000, 5000, 10] },
      { ...good(), points: [1000.5, 5000, 0, 9000, 5000, 10] },
      { ...good(), points: [1000, 5000, -1, 9000, 5000, 10] },
      { ...good(), points: [1000, 5000, 20, 9000, 5000, 10] },
      { ...good(), points: [1000, 5000, 0, 9000, 5000, 86400001] },
      { ...good(), points: [1000, 5000, null, 9000, 5000, 10] },
      { ...good(), points: many },
      { ...good(), end: null },
      { ...good(), end: 'x' },
      { ...good(), end: { x: 9000, y: 5000, parts: 0 } },
      { ...good(), end: { x: 9000, y: 5000, parts: 1002 } },
      { ...good(), end: { x: -5, y: 5000, parts: 1 } },
    ];
    for (const m of bad) fake.sendLine(id, m);
    // One that is fine, on its own row, shows the others were read and passed over.
    fake.sendLine(id, { ...good(), points: [1000, 2000, 0, 9000, 2000, 10] });
    await expect.poll(async () => isWhite(await colourAt(bob, 0.5, 0.2))).toBe(false);
    expect((await samples()).every((s) => s.right[0] === 0)).toBe(true);
    // A good line that a bad follow-up tries to continue: time going backwards, then nonsense.
    const line = { ...good(), points: [1000, 8000, 0, 3000, 8000, 50] };
    fake.sendLine(id, line);
    fake.sendLine(id, { ...line, n: 2, points: [9000, 8000, 10] });
    fake.sendLine(id, { ...line, n: 2, points: [9000, 8000, 'x'] });
    await expect.poll(async () => isWhite(await colourAt(bob, 0.2, 0.8))).toBe(false);
    expect(isWhite(await colourAt(bob, 0.6, 0.8))).toBe(true);
    await drag(ann, [0.1, 0.5], [0.9, 0.5]);
    await expect.poll(() => reach(samples)).toBeGreaterThan(0.88);
  });

  test('only so many lines are held at once', async ({ browser }, info) => {
    const { bob, id } = await pair(browser, info);
    const y = (i: number) => 400 + i * 380;
    for (let i = 0; i < 25; i++) fake.sendLine(id, { ...good(), width: 100, points: [1000, y(i), 0, 9000, y(i), 10] });
    const inked = async () => {
      const s = await shot(bob);
      return Array.from({ length: 25 }, (_, i) => !isWhite(px(s, 0.5, y(i) / 10000))).filter(Boolean).length;
    };
    await expect.poll(inked).toBe(20);
  });
});
