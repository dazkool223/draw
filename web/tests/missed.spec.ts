import { test, expect as baseExpect, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { FakeSupabase } from './fake-supabase';
import { drag, maxDiff, openMore, pressReplay, px, replayButton, shot } from './helpers';

// Several browsers and many screenshots: a busy computer needs longer. A failing test still fails, only later.
const expect = baseExpect.configure({ timeout: 15000 });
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
  await Promise.all(people.splice(0).map((c) => c.close()));
  expect(crashes).toEqual([]);
});

const DAY = 24 * 60 * 60 * 1000;

const drawingShown = async (page: Page) => {
  await expect(page.locator('#paper')).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
};
/** The notice and the stats lie over the paper, so they are left out of screenshots. */
const unobstructed = (page: Page) => page.addStyleTag({ content: '#notice, [data-testid=stats] { visibility: hidden }' });
const openDrawing = async (page: Page, id: string) => {
  await page.evaluate((h) => (location.hash = h), `#/d/${id}`);
  await drawingShown(page);
};
const toList = async (page: Page) => {
  await page.getByRole('button', { name: 'My drawings' }).or(page.locator('#back')).first().click();
  await expect(page.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
};

async function newPerson(browser: Browser, info: TestInfo, nickname: string, extra: Record<string, number> = {}, fakeClock = false): Promise<Page> {
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const ctx = await browser.newContext(use);
  people.push(ctx);
  await fake.attach(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => crashes.push(e.message));
  if (fakeClock) await page.clock.install();
  const query = new URLSearchParams(
    Object.entries({ retryBaseMs: 50, retryMaxMs: 200, liveRetryMs: 50, ...extra }).map(([k, v]) => [k, String(v)]),
  );
  await page.goto(`/?stats&${query}`);
  await page.getByLabel('Nickname').fill(nickname);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
  return page;
}

async function guest(browser: Browser, info: TestInfo, id: string, nickname: string, extra: Record<string, number> = {}) {
  const page = await newPerson(browser, info, nickname, extra);
  fake.join(id, fake.userByNickname(nickname));
  await openDrawing(page, id);
  await unobstructed(page);
  return page;
}

/** Ann makes "Sky" and has it open. Bob is a member whose strokes are put into the drawing by hand. */
async function alone(browser: Browser, info: TestInfo, extra: Record<string, number> = {}, fakeClock = false) {
  const ann = await newPerson(browser, info, 'Ann', extra, fakeClock);
  await ann.getByLabel('Name for a new drawing').fill('Sky');
  await ann.getByRole('button', { name: 'Create drawing' }).click();
  await drawingShown(ann);
  await unobstructed(ann);
  const id = fake.canvasByName('Sky').id;
  await expect.poll(() => fake.joined(id)).toBe(1);
  const annId = fake.userByNickname('Ann');
  const bobId = 'bob-without-a-phone';
  fake.join(id, bobId);
  return { ann, id, annId, bobId };
}

/** A level line across the paper at height `fy`, drawn in `ms`. */
const level = (fy: number, ms = 600) => [1000, Math.round(fy * 10000), 0, 9000, Math.round(fy * 10000), ms];
const put = (id: string, author: string, fy: number, ms = 600, more: Parameters<FakeSupabase['insertStroke']>[2] | object = {}) =>
  fake.insertStroke(id, author, { points: level(fy, ms), ...more });

const strokeCount = async (page: Page) => Number(/strokes (\d+)/.exec((await page.getByTestId('stats').textContent())!)![1]);
const has = (page: Page, n: number) => expect.poll(() => strokeCount(page)).toBe(n);
const label = (page: Page) => replayButton(page).getAttribute('aria-label');
const inked = async (page: Page, fy: number, fx = 0.8) => !px(await shot(page), fx, fy).every((v) => v >= 250);
const idle = async (page: Page) => expect(replayButton(page)).toHaveAttribute('aria-label', 'Replay');
const playing = async (page: Page) => expect(replayButton(page)).toHaveAttribute('aria-label', 'Skip');

/** Puts the page in the background, or brings it back. */
const away = (page: Page, hidden: boolean) =>
  page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
/** Time passes on the page's clock, which needs `fakeClock`. */
const later = async (page: Page, ms: number) => page.clock.setSystemTime((await page.evaluate(() => Date.now())) + ms);

interface Sample {
  /** For each watched row, how far right the ink goes, as a fraction of the width; 0 when there is none. */
  right: number[];
  replaying: boolean;
  hidden: boolean;
}

/**
 * Looks at what the paper shows once every frame: all its canvases, one over the other. With
 * `fromStart`, it looks from the moment the page is next loaded.
 */
async function watch(page: Page, rows: number[], fromStart = false): Promise<() => Promise<Sample[]>> {
  const look = (rows: number[]) => {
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
      for (const layer of document.querySelectorAll<HTMLCanvasElement>('#paper canvas'))
        rows.forEach((fy, i) => ctx.drawImage(layer, 0, Math.floor(fy * layer.height), layer.width, Math.max(1, Math.floor(layer.height / size)), 0, i, size, 1));
      const right = rows.map((_, row) => {
        const d = ctx.getImageData(0, row, size, 1).data;
        let hi = -1;
        for (let x = 0; x < size; x++) if (d[x * 4] < 200 || d[x * 4 + 1] < 200 || d[x * 4 + 2] < 200) hi = x;
        return (hi + 1) / size;
      });
      w.samples.push({ right, replaying: !!document.querySelector('[aria-label=Skip]'), hidden: document.hidden });
      requestAnimationFrame(tick);
    };
    tick();
  };
  if (fromStart) await page.addInitScript(look, rows);
  else await page.evaluate(look, rows);
  return () => page.evaluate(() => (window as unknown as { samples: Sample[] }).samples);
}

const FULL = 0.88;
/** The first frame a row shows any ink, and the first it shows all of the line; -1 when never. */
const first = (s: Sample[], row: number) => s.findIndex((v) => v.right[row] > 0);
const whole = (s: Sample[], row: number) => s.findIndex((v) => v.right[row] >= FULL);
/** The row was drawn in front of the person: nothing, then part of the line, then all of it. */
function grew(s: Sample[], row: number): void {
  const seen = s.filter((v) => !v.hidden);
  const some = first(seen, row);
  expect(some, 'the line shows').toBeGreaterThanOrEqual(0);
  expect(seen[some].right[row], 'it is not there at once').toBeLessThan(0.6);
  expect(whole(seen, row), 'it is drawn to the end').toBeGreaterThan(some);
}
const finished = async (samples: () => Promise<Sample[]>, row = 0) =>
  expect.poll(async () => {
    const s = (await samples()).at(-1)!;
    return !s.hidden && !s.replaying && s.right[row] >= FULL;
  }).toBe(true);
const everReplayed = async (samples: () => Promise<Sample[]>) => (await samples()).some((s) => s.replaying);

test.describe('opening', () => {
  test('only what others drew since the last visit is replayed, in order, and only once @core', async ({ browser }, info) => {
    const { ann, id, annId, bobId } = await alone(browser, info);
    await drag(ann, [0.1, 0.2], [0.9, 0.2], 8);
    await expect.poll(() => fake.live(id).length).toBe(1);
    await toList(ann);
    put(id, bobId, 0.4, 700);
    // This person's own line, drawn on another phone, is nothing they missed.
    put(id, annId, 0.6);
    put(id, bobId, 0.8, 700);

    const samples = await watch(ann, [0.2, 0.4, 0.6, 0.8]);
    await openDrawing(ann, id);
    await finished(samples, 3);
    const seen = await samples();
    const playingFrames = seen.filter((s) => s.replaying);
    expect(playingFrames.length).toBeGreaterThan(20);
    // What is not missed is there from the first frame of the replay.
    expect(playingFrames[0].right[0]).toBeGreaterThanOrEqual(FULL);
    expect(playingFrames[0].right[2]).toBeGreaterThanOrEqual(FULL);
    grew(playingFrames.concat(seen.at(-1)!), 1);
    grew(playingFrames.concat(seen.at(-1)!), 3);
    expect(whole(playingFrames, 1)).toBeLessThan(first(playingFrames, 3));

    await toList(ann);
    const again = await watch(ann, [0.4]);
    await openDrawing(ann, id);
    await has(ann, 4);
    await ann.waitForTimeout(300);
    expect(await everReplayed(again)).toBe(false);
  });

  test('the finished picture never shows before the replay, also straight after the page starts', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info);
    await toList(ann);
    put(id, bobId, 0.5, 1500);
    // The first drawing this page opens: its canvases have not been sized yet.
    await ann.reload();
    await expect(ann.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
    const samples = await watch(ann, [0.5]);
    await openDrawing(ann, id);
    await finished(samples);
    grew(await samples(), 0);
  });

  test('a first visit has no replay, and what comes after it is replayed, also on an empty drawing', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info);
    put(id, bobId, 0.3);
    await has(ann, 1);
    const cat = await newPerson(browser, info, 'Cat');
    fake.join(id, fake.userByNickname('Cat'));
    const samples = await watch(cat, [0.3]);
    await openDrawing(cat, id);
    await has(cat, 1);
    await cat.waitForTimeout(300);
    expect(await everReplayed(samples)).toBe(false);

    // Ann saw this drawing while it was empty, which counts as having seen it.
    await toList(ann);
    await ann.getByLabel('Name for a new drawing').fill('Sea');
    await ann.getByRole('button', { name: 'Create drawing' }).click();
    await drawingShown(ann);
    const sea = fake.canvasByName('Sea').id;
    await toList(ann);
    fake.join(sea, bobId);
    put(sea, bobId, 0.5, 1200);
    const later = await watch(ann, [0.5]);
    await openDrawing(ann, sea);
    await finished(later);
    expect(await everReplayed(later)).toBe(true);
  });

  test('undone, cleared and restored strokes are not replayed, and those drawn after a clear are', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info);
    const bob = await guest(browser, info, id, 'Bea');
    const bea = fake.userByNickname('Bea');
    const clearAndRestore = async (restore: boolean) => {
      for (const name of restore ? ['Clear the drawing', 'Restore'] : ['Clear the drawing']) {
        await openMore(bob);
        await bob.getByRole('button', { name: 'Clear', exact: true }).click();
        const dialog = bob.getByRole('dialog', { name: 'Clear and restore' });
        await dialog.getByRole('button', { name }).click();
        await expect(dialog).toBeHidden();
      }
    };
    // Old ones, seen before they were cleared and brought back.
    put(id, bobId, 0.1);
    await has(ann, 1);
    await toList(ann);
    // Several new ones, cleared and restored while nobody looked, and one undone.
    put(id, bobId, 0.2);
    put(id, bobId, 0.3);
    await has(bob, 3);
    await clearAndRestore(true);
    const gone = put(id, bea, 0.4);
    fake.undoAs(id, gone.group_id, bea);

    let samples = await watch(ann, [0.1, 0.2, 0.3, 0.4]);
    await openDrawing(ann, id);
    await has(ann, 3);
    await ann.waitForTimeout(300);
    expect(await everReplayed(samples)).toBe(false);
    expect((await samples()).at(-1)!.right.map((r) => r >= FULL)).toEqual([true, true, true, false]);

    await toList(ann);
    put(id, bobId, 0.5);
    await has(bob, 4);
    await clearAndRestore(false);
    put(id, bobId, 0.6, 1200);
    samples = await watch(ann, [0.5, 0.6]);
    await openDrawing(ann, id);
    await finished(samples, 1);
    const seen = await samples();
    expect(await everReplayed(samples)).toBe(true);
    grew(seen.slice(seen.findIndex((s) => s.replaying)), 1);
    expect(first(seen.filter((s) => s.replaying), 0)).toBe(-1);
  });

  test('a single old stroke brought back with nothing drawn after it is not replayed', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info);
    const bea = await guest(browser, info, id, 'Bea');
    put(id, bobId, 0.5, 5000);
    await has(ann, 1);
    await has(bea, 1);
    await toList(ann);
    for (const name of ['Clear the drawing', 'Restore']) {
      await openMore(bea);
      await bea.getByRole('button', { name: 'Clear', exact: true }).click();
      const dialog = bea.getByRole('dialog', { name: 'Clear and restore' });
      await dialog.getByRole('button', { name }).click();
      await expect(dialog).toBeHidden();
    }
    const samples = await watch(ann, [0.5]);
    await openDrawing(ann, id);
    await has(ann, 1);
    await ann.waitForTimeout(300);
    expect(await everReplayed(samples)).toBe(false);
  });

  test('only the latest 200 strokes are replayed, and no line is cut', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info, { replayMaxTotalMs: 4000 });
    await toList(ann);
    // 204 missed: the limit falls inside the line of four parts at the start, which then stays whole.
    put(id, bobId, 0.1);
    const line = put(id, bobId, 0.2, 100);
    for (let part = 1; part < 4; part++) put(id, bobId, 0.2, 100, { group_id: line.id, part });
    put(id, bobId, 0.3, 600);
    for (let i = 0; i < 198; i++) put(id, bobId, 0.5 + (i % 40) * 0.01, 1);
    put(id, bobId, 0.95);
    const samples = await watch(ann, [0.1, 0.2, 0.3, 0.95]);
    await openDrawing(ann, id);
    await finished(samples, 3);
    const frames = (await samples()).filter((s) => s.replaying);
    expect(frames[0].right[0]).toBeGreaterThanOrEqual(FULL);
    expect(frames[0].right[1]).toBeGreaterThanOrEqual(FULL);
    expect(frames[0].right[2]).toBeLessThan(0.6);
    expect(frames[0].right[3]).toBe(0);
  });

  test('a long replay ends within the time in the settings', async ({ browser }, info) => {
    fake.settings.longest_replay_seconds = 2;
    const { ann, id, bobId } = await alone(browser, info);
    await toList(ann);
    put(id, bobId, 0.3, 30000);
    put(id, bobId, 0.6, 30000);
    await openDrawing(ann, id);
    await playing(ann);
    const from = Date.now();
    await idle(ann);
    expect(Date.now() - from).toBeLessThan(4000);
    expect(await inked(ann, 0.6)).toBe(true);
  });

  for (const why of ['a time of 0 in the settings', 'reduced motion'] as const) {
    test(`${why} means no replay, and the strokes still count as seen`, async ({ browser }, info) => {
      const reduced = why === 'reduced motion';
      if (!reduced) fake.settings.longest_replay_seconds = 0;
      const { ann, id, bobId } = await alone(browser, info);
      if (reduced) await ann.emulateMedia({ reducedMotion: 'reduce' });
      await toList(ann);
      put(id, bobId, 0.5, 5000);
      let samples = await watch(ann, [0.5]);
      await openDrawing(ann, id);
      await has(ann, 1);
      await ann.waitForTimeout(300);
      expect(await everReplayed(samples)).toBe(false);
      // The button still works.
      await pressReplay(ann);
      await playing(ann);
      await pressReplay(ann);

      await toList(ann);
      fake.settings.longest_replay_seconds = 15;
      await ann.emulateMedia({ reducedMotion: 'no-preference' });
      samples = await watch(ann, [0.5]);
      await openDrawing(ann, id);
      await has(ann, 1);
      await ann.waitForTimeout(300);
      expect(await everReplayed(samples)).toBe(false);
    });
  }

  test('a phone that keeps nothing has no replay and works as before', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info);
    await ann.evaluate(() => {
      for (const name of ['getItem', 'setItem'] as const) {
        const real = Storage.prototype[name] as (...a: string[]) => unknown;
        (Storage.prototype as unknown as Record<string, unknown>)[name] = function (this: Storage, ...a: string[]) {
          if (a[0].startsWith('draw.seen')) throw new Error('blocked');
          return real.apply(this, a);
        };
      }
    });
    await toList(ann);
    put(id, bobId, 0.5, 5000);
    const samples = await watch(ann, [0.5]);
    await openDrawing(ann, id);
    await has(ann, 1);
    await ann.waitForTimeout(300);
    expect(await everReplayed(samples)).toBe(false);
  });

  test('Skip shows the finished drawing, and drawing does too and keeps the line', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info);
    await toList(ann);
    put(id, bobId, 0.5, 15000);
    await openDrawing(ann, id);
    await playing(ann);
    expect(await inked(ann, 0.5)).toBe(false);
    await ann.getByRole('button', { name: 'Skip' }).click();
    await idle(ann);
    expect(await inked(ann, 0.5)).toBe(true);

    await toList(ann);
    put(id, bobId, 0.7, 15000);
    await openDrawing(ann, id);
    await playing(ann);
    await drag(ann, [0.1, 0.3], [0.9, 0.3], 8);
    await idle(ann);
    expect(await inked(ann, 0.7)).toBe(true);
    expect(await inked(ann, 0.3)).toBe(true);
    await expect.poll(() => fake.live(id).length).toBe(3);
    await has(ann, 3);
  });

  test('a live line and a saved one during a replay show at once, and the end matches a fresh phone', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info, { replayMaxTotalMs: 9000 });
    await toList(ann);
    put(id, bobId, 0.5, 20000, { width: 220, colour: '#e53935' });
    await openDrawing(ann, id);
    await unobstructed(ann);
    await playing(ann);
    const bea = await guest(browser, info, id, 'Bea');
    // Saved only: it crosses the line being played, and has to end up above it.
    fake.insertStroke(id, bobId, { points: [3000, 1000, 0, 3000, 9000, 100], colour: '#1e88e5', width: 220 });
    await expect.poll(() => inked(ann, 0.2, 0.3), { timeout: 4000 }).toBe(true);
    await drag(bea, [0.1, 0.8], [0.9, 0.8], 30, 30);
    await expect.poll(() => inked(ann, 0.8), { timeout: 4000 }).toBe(true);
    await playing(ann);
    // A resize paints the replay again, and keeps what arrived.
    const size = ann.viewportSize()!;
    await ann.setViewportSize({ width: size.width - 40, height: size.height });
    await expect.poll(() => inked(ann, 0.2, 0.3), { timeout: 2000 }).toBe(true);
    await playing(ann);
    await ann.setViewportSize(size);
    await idle(ann);
    const fresh = await guest(browser, info, id, 'Cat');
    await has(fresh, 3);
    await expect.poll(async () => maxDiff(await shot(ann), await shot(fresh))).toBe(0);
  });

  test('a stroke being replayed that is taken back ends the replay', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info);
    await toList(ann);
    const a = put(id, bobId, 0.3, 15000);
    put(id, bobId, 0.6, 15000);
    await openDrawing(ann, id);
    await unobstructed(ann);
    await playing(ann);
    fake.undoAs(id, a.group_id, bobId);
    await idle(ann);
    expect(await inked(ann, 0.3)).toBe(false);
    expect(await inked(ann, 0.6)).toBe(true);
  });
});

test.describe('coming back', () => {
  /** Ann looks away; Bob draws; she comes back after `ms`. `lost` keeps the news from her until then. */
  async function comeBack(browser: Browser, info: TestInfo, ms: number, lost: boolean, extra: Record<string, number> = {}) {
    const it = await alone(browser, info, extra, true);
    put(it.id, it.bobId, 0.2);
    await has(it.ann, 1);
    const samples = await watch(it.ann, [0.5, 0.2]);
    await away(it.ann, true);
    fake.muted = lost;
    put(it.id, it.bobId, 0.5, 1200);
    if (!lost) await has(it.ann, 2);
    await later(it.ann, ms);
    fake.muted = false;
    await away(it.ann, false);
    await has(it.ann, 2);
    return { ...it, samples };
  }

  for (const lost of [false, true]) {
    const how = lost ? 'that are only fetched on return' : 'that arrived while hidden';
    test(`after more than 30 seconds, strokes ${how} are replayed`, async ({ browser }, info) => {
      const { ann, samples } = await comeBack(browser, info, 31000, lost);
      await finished(samples);
      const seen = await samples();
      grew(seen, 0);
      expect(await everReplayed(samples)).toBe(true);
      // What was seen before stays all along.
      expect(seen.filter((s) => !s.hidden).every((s) => s.right[1] >= FULL)).toBe(true);
      await idle(ann);
    });

    test(`after less than 30 seconds, strokes ${how} appear at once`, async ({ browser }, info) => {
      const { ann, samples } = await comeBack(browser, info, 28000, lost);
      await ann.waitForTimeout(300);
      expect(await everReplayed(samples)).toBe(false);
      expect(await inked(ann, 0.5)).toBe(true);
    });
  }

  test('after a week away, when the drawing is read again, the new strokes are replayed', async ({ browser }, info) => {
    const { samples } = await comeBack(browser, info, 7 * DAY, true);
    await finished(samples);
    grew(await samples(), 0);
  });

  test('so much was drawn that the drawing is read again, and the latest are replayed', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info, { replayMaxTotalMs: 3000 }, true);
    const samples = await watch(ann, [0.9]);
    await away(ann, true);
    fake.muted = true;
    for (let i = 0; i < 1000; i++) put(id, bobId, 0.1 + (i % 50) * 0.01, 1);
    // Long, so that it can still be seen growing once all 200 are sped up to fit.
    put(id, bobId, 0.9, 30000);
    await later(ann, 31000);
    fake.muted = false;
    await away(ann, false);
    await finished(samples);
    grew(await samples(), 0);
    await has(ann, 1001);
  });

  test('a clear learned of on return does not stop what was drawn after it from being replayed', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info, {}, true);
    const bea = await guest(browser, info, id, 'Bea');
    put(id, bobId, 0.2);
    await has(ann, 1);
    await has(bea, 1);
    const samples = await watch(ann, [0.5]);
    await away(ann, true);
    fake.muted = true;
    await bea.evaluate(() => window.dispatchEvent(new Event('online')));
    await openMore(bea);
    await bea.getByRole('button', { name: 'Clear', exact: true }).click();
    await bea.getByRole('button', { name: 'Clear the drawing' }).click();
    await expect.poll(() => fake.live(id).length).toBe(0);
    put(id, bobId, 0.5, 1200);
    await later(ann, 31000);
    fake.muted = false;
    await away(ann, false);
    await finished(samples);
    grew(await samples(), 0);
    await expect(ann.locator('#notice-text')).toContainText('The drawing was cleared');
    expect(await inked(ann, 0.2)).toBe(false);
  });

  test('strokes that arrived, were cleared and were restored, all while hidden, are not replayed', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info, {}, true);
    const bea = await guest(browser, info, id, 'Bea');
    const samples = await watch(ann, [0.3, 0.5]);
    await away(ann, true);
    put(id, bobId, 0.3, 3000);
    put(id, bobId, 0.5, 3000);
    await has(ann, 2);
    await has(bea, 2);
    // Ann hears of neither until she is back, so to her the strokes never went.
    fake.muted = true;
    for (const name of ['Clear the drawing', 'Restore']) {
      await openMore(bea);
      await bea.getByRole('button', { name: 'Clear', exact: true }).click();
      const dialog = bea.getByRole('dialog', { name: 'Clear and restore' });
      await dialog.getByRole('button', { name }).click();
      await expect(dialog).toBeHidden();
    }
    await expect.poll(() => fake.live(id).length).toBe(2);
    await later(ann, 31000);
    fake.muted = false;
    await away(ann, false);
    await finished(samples, 1);
    expect(await everReplayed(samples)).toBe(false);
    expect(await strokeCount(ann)).toBe(2);
  });

  const revisionRead = (r: { method: string; path: string }) => r.method === 'GET' && r.path === 'rest/draw_canvases';

  test('while the database is slow, the missed strokes stay covered and the button offers no Skip', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info, {}, true);
    const samples = await watch(ann, [0.5]);
    await away(ann, true);
    put(id, bobId, 0.5, 1200);
    await has(ann, 1);
    await later(ann, 31000);
    const slow = fake.inject(revisionRead, { kind: 'delay', ms: 900 }, 1);
    await away(ann, false);
    expect(await label(ann)).toBe('Replay');
    expect(await inked(ann, 0.5)).toBe(false);
    await finished(samples);
    expect(slow.hits).toBe(1);
    grew(await samples(), 0);
  });

  test('after 1.5 seconds what is known is replayed, and the rest when the database answers', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info, {}, true);
    const samples = await watch(ann, [0.4, 0.6]);
    await away(ann, true);
    put(id, bobId, 0.4, 600);
    await has(ann, 1);
    // Lost on its way, so only the slow comparison brings it.
    fake.muted = true;
    put(id, bobId, 0.6, 600);
    fake.muted = false;
    await later(ann, 31000);
    fake.inject(revisionRead, { kind: 'delay', ms: 4000 }, 1);
    await away(ann, false);
    await finished(samples, 0);
    expect(await strokeCount(ann)).toBe(1);
    await finished(samples, 1);
    const seen = await samples();
    grew(seen, 0);
    grew(seen, 1);
    // The first was not played again.
    const done = seen.findIndex((s) => !s.hidden && !s.replaying && s.right[0] >= FULL);
    expect(seen.slice(done).every((s) => s.right[0] >= FULL)).toBe(true);
  });

  test('when the comparison fails, the next one that succeeds replays what came in between', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info, {}, true);
    const samples = await watch(ann, [0.5]);
    await away(ann, true);
    fake.muted = true;
    put(id, bobId, 0.5, 1200);
    fake.muted = false;
    await later(ann, 31000);
    const failing = fake.inject(revisionRead, { kind: 'abort' });
    await away(ann, false);
    await expect.poll(() => failing.hits).toBeGreaterThan(0);
    await ann.waitForTimeout(2000);
    failing.clear();
    await ann.evaluate(() => window.dispatchEvent(new Event('online')));
    await finished(samples);
    grew(await samples(), 0);
  });

  test('drawing while covered shows everything at once, with no replay afterwards', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info, {}, true);
    const samples = await watch(ann, [0.5]);
    await away(ann, true);
    put(id, bobId, 0.5, 5000);
    await has(ann, 1);
    await later(ann, 31000);
    fake.inject(revisionRead, { kind: 'delay', ms: 1000 }, 1);
    await away(ann, false);
    await drag(ann, [0.1, 0.8], [0.9, 0.8], 4);
    expect(await inked(ann, 0.5)).toBe(true);
    await ann.waitForTimeout(2000);
    expect(await everReplayed(samples)).toBe(false);
    await expect.poll(() => fake.live(id).length).toBe(2);
  });

  test('a finished line still waiting to be played live is only seen in the replay', async ({ browser }, info) => {
    // So far behind that the line is still held when the page comes back.
    const { ann, id } = await alone(browser, info, { smoothingDelayMs: 60000 }, true);
    const bea = await guest(browser, info, id, 'Bea');
    await expect(ann.locator('#here')).toHaveText('Bea is here');
    const samples = await watch(ann, [0.5]);
    await away(ann, true);
    await drag(bea, [0.1, 0.5], [0.9, 0.5], 40, 25);
    await has(ann, 1);
    await expect(ann.getByTestId('live-lines')).toHaveCount(1);
    await later(ann, 31000);
    await away(ann, false);
    await expect(ann.getByTestId('live-lines')).toHaveCount(0);
    await finished(samples);
    grew(await samples(), 0);
  });

  test('closing the page while it is hidden replays the unseen strokes next time', async ({ browser }, info) => {
    const { ann, id, bobId } = await alone(browser, info);
    await away(ann, true);
    put(id, bobId, 0.5, 1500);
    await has(ann, 1);
    const samples = await watch(ann, [0.5], true);
    await ann.reload();
    await drawingShown(ann);
    await finished(samples);
    grew(await samples(), 0);
  });
});
