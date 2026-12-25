import { randomUUID } from 'node:crypto';
import { test, expect as baseExpect, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { FakeSupabase } from './fake-supabase';
import { at, drag, isWhite, maxDiff, pick, px, shot } from './helpers';

const expect = baseExpect.configure({ timeout: 15000 });
// Three browsers and many screenshots: a busy computer needs longer than usual.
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
  fake.answerPlaces();
  // The worker's browser outlives the test, and a page left open goes on looking at its canvas every frame.
  await Promise.all(people.splice(0).map((c) => c.close()));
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
async function guest(browser: Browser, info: TestInfo, id: string, nickname: string, extra: Record<string, number> = {}): Promise<Page> {
  const page = await newPerson(browser, info, nickname, extra);
  fake.join(id, fake.userByNickname(nickname));
  await openDrawing(page, id);
  return page;
}
/** Ann makes "Sky"; Bob and Cat are members. All three have it open and see each other. */
async function three(browser: Browser, info: TestInfo, extra: Record<string, number> = {}) {
  const ann = await newPerson(browser, info, 'Ann', extra);
  await ann.getByLabel('Name for a new drawing').fill('Sky');
  await ann.getByRole('button', { name: 'Create drawing' }).click();
  await drawingShown(ann);
  const id = fake.canvasByName('Sky').id;
  const bob = await guest(browser, info, id, 'Bob', extra);
  const cat = await guest(browser, info, id, 'Cat', extra);
  await expect(ann.locator('#here')).toHaveText('Bob and Cat are here');
  await expect(bob.locator('#here')).toHaveText('Ann and Cat are here');
  await expect(cat.locator('#here')).toHaveText('Ann and Bob are here');
  return { ann, bob, cat, id };
}

const colourAt = async (page: Page, fx: number, fy: number) => px(await shot(page), fx, fy);
const inked = async (page: Page, fx: number, fy: number) => !isWhite(await colourAt(page, fx, fy));
const same = (a: Page, b: Page) => expect.poll(async () => maxDiff(await shot(a), await shot(b))).toBe(0);
const note = (page: Page) => page.locator('#notice-text');
const undo = (page: Page) => page.getByRole('button', { name: 'Undo' });
const TWO = 'Two people are drawing right now. You can draw when one of them stops for 30 seconds.';

const uid = (nickname: string) => fake.userByNickname(nickname);
const takes = (nickname: string) => fake.rpcCalls('draw_take_place').filter((r) => r.user === uid(nickname));
const savesBy = (nickname: string) => fake.rpcCalls('draw_save_stroke').filter((r) => r.user === uid(nickname));
const savedBy = (id: string, nickname: string) => fake.live(id).filter((s) => s.author_id === uid(nickname));
const sentBy = (nickname: string) => fake.lines.filter((l) => l.from === uid(nickname)).map((l) => l.payload);

/** A short line across the row at `fy`. */
const line = (page: Page, fy: number) => drag(page, [0.1, fy], [0.9, fy], 8);

async function penDown(page: Page, fx: number, fy: number): Promise<void> {
  const p = await at(page, fx, fy);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
}
/** Moves the pen, already down, at an even speed by the clock. */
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

/** Notes, once every frame, whether the row at `fy` has ever had ink on it and how far right it goes. */
async function watch(page: Page, fy: number): Promise<() => Promise<Array<{ t: number; right: number }>>> {
  await page.evaluate((fy) => {
    const size = 200;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = 1;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    const w = window as unknown as { samples: Array<{ t: number; right: number }> };
    w.samples = [];
    const tick = () => {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, size, 1);
      for (const layer of document.querySelectorAll<HTMLCanvasElement>('#paper canvas'))
        ctx.drawImage(layer, 0, Math.floor(fy * layer.height), layer.width, Math.max(1, Math.floor(layer.height / size)), 0, 0, size, 1);
      const d = ctx.getImageData(0, 0, size, 1).data;
      let hi = -1;
      for (let x = 0; x < size; x++) if (d[x * 4] <= 200 || d[x * 4 + 1] <= 200 || d[x * 4 + 2] <= 200) hi = x;
      w.samples.push({ t: Date.now(), right: (hi + 1) / size });
      requestAnimationFrame(tick);
    };
    tick();
  }, fy);
  return () => page.evaluate(() => (window as unknown as { samples: Array<{ t: number; right: number }> }).samples);
}

/** Notes when a fading layer comes and goes. */
async function watchFade(page: Page): Promise<() => Promise<{ added: number; removed: number }>> {
  await page.evaluate(() => {
    const w = window as unknown as { fade: { added: number; removed: number } };
    w.fade = { added: 0, removed: 0 };
    const is = (n: Node) => n instanceof HTMLElement && n.dataset.testid === 'fading-lines';
    new MutationObserver((list) => {
      for (const m of list) {
        if ([...m.addedNodes].some(is)) w.fade.added = performance.now();
        if ([...m.removedNodes].some(is)) w.fade.removed = performance.now();
      }
    }).observe(document.getElementById('paper')!, { childList: true });
  });
  return () => page.evaluate(() => (window as unknown as { fade: { added: number; removed: number } }).fade);
}

/** Ann and Bob each draw a line, which takes both places. */
async function fill(ann: Page, bob: Page, id: string): Promise<void> {
  await line(ann, 0.2);
  await line(bob, 0.4);
  await expect.poll(() => fake.live(id).length).toBe(2);
  expect(fake.holders(id)).toEqual(['Ann', 'Bob']);
}

test.describe('taking a place', () => {
  test('the line shows at once while the server checks, and is sent and saved only after', async ({ browser }, info) => {
    const { ann, bob, id } = await three(browser, info, { placeWaitMs: 60000 });
    const onBob = await watch(bob, 0.5);
    fake.holdPlaces();
    await penDown(ann, 0.1, 0.5);
    await glide(ann, [0.1, 0.5], [0.5, 0.5], 500);
    expect(await inked(ann, 0.3, 0.5)).toBe(true);
    await glide(ann, [0.5, 0.5], [0.9, 0.5], 500);
    await ann.mouse.up();
    await line(ann, 0.7);
    await ann.waitForTimeout(500);
    // One question however many lines, and nothing of them has left the phone.
    expect(takes('Ann')).toHaveLength(1);
    expect(sentBy('Ann')).toEqual([]);
    expect(savesBy('Ann')).toHaveLength(0);
    expect((await onBob()).every((s) => s.right === 0)).toBe(true);
    fake.answerPlaces();
    await expect.poll(() => savedBy(id, 'Ann').length).toBe(2);
    expect(sentBy('Ann').filter((m) => m.end)).toHaveLength(2);
    // The points keep their own times, so the other phone plays the line as it was drawn.
    const first = sentBy('Ann').filter((m) => m.id === savedBy(id, 'Ann')[0].id);
    expect(first.flatMap((m) => m.points).at(-1)).toBeGreaterThan(800);
    await same(ann, bob);
    // Renewed not long ago: the next line goes on without asking.
    await line(ann, 0.8);
    await expect.poll(() => savedBy(id, 'Ann').length).toBe(3);
    expect(takes('Ann')).toHaveLength(1);
  });

  test("with both places taken, the third person's line fades with a message and nobody else gets it @core", async ({ browser }, info) => {
    const { ann, bob, cat, id } = await three(browser, info, { placeWaitMs: 60000 });
    await fill(ann, bob, id);
    const onAnn = await watch(ann, 0.6);
    const onBob = await watch(bob, 0.6);
    const fade = await watchFade(cat);
    fake.holdPlaces();
    await line(cat, 0.6);
    expect(await inked(cat, 0.5, 0.6)).toBe(true);
    fake.answerPlaces();
    await expect(note(cat)).toHaveText(TWO);
    await expect.poll(async () => (await fade()).removed).toBeGreaterThan(0);
    expect((await fade()).removed - (await fade()).added).toBeGreaterThan(300);
    expect(await inked(cat, 0.5, 0.6)).toBe(false);
    await expect(undo(cat)).toBeDisabled();
    await cat.waitForTimeout(500);
    expect(savesBy('Cat')).toHaveLength(0);
    expect(sentBy('Cat')).toEqual([]);
    for (const seen of [onAnn, onBob]) expect((await seen()).every((s) => s.right === 0)).toBe(true);
    expect(fake.holders(id)).toEqual(['Ann', 'Bob']);
    await same(ann, cat);
  });

  test('a line refused under the finger goes at once, the finger does nothing more, and the next line asks again', async ({ browser }, info) => {
    const { ann, bob, cat, id } = await three(browser, info, { placeWaitMs: 60000 });
    await fill(ann, bob, id);
    fake.holdPlaces();
    await penDown(cat, 0.1, 0.6);
    await glide(cat, [0.1, 0.6], [0.4, 0.6], 300);
    fake.answerPlaces();
    await expect(note(cat)).toHaveText(TWO);
    await glide(cat, [0.4, 0.6], [0.9, 0.8], 500);
    await expect(cat.getByTestId('fading-lines')).toHaveCount(0);
    for (const [x, y] of [[0.2, 0.6], [0.65, 0.7]]) expect(await inked(cat, x, y)).toBe(false);
    await cat.mouse.up();
    expect(takes('Cat')).toHaveLength(1);
    await same(ann, cat);
    fake.agePlaces(31000);
    await line(cat, 0.8);
    await expect.poll(() => savedBy(id, 'Cat').length).toBe(1);
    expect(takes('Cat')).toHaveLength(2);
    await same(ann, cat);
  });

  test('several lines finished before the answer are all taken away, and a refused eraser brings the picture back', async ({ browser }, info) => {
    const { ann, bob, cat, id } = await three(browser, info, { placeWaitMs: 60000 });
    await pick(ann, 'Large pen');
    await fill(ann, bob, id);
    await same(ann, cat);
    fake.holdPlaces();
    await line(cat, 0.6);
    await line(cat, 0.8);
    await pick(cat, 'Eraser');
    await pick(cat, 'Large eraser');
    await drag(cat, [0.5, 0.05], [0.5, 0.95]);
    expect(await inked(cat, 0.5, 0.2)).toBe(false);
    await expect(undo(cat)).toBeEnabled();
    fake.answerPlaces();
    await expect(note(cat)).toHaveText(TWO);
    await expect(cat.getByTestId('fading-lines')).toHaveCount(0);
    await expect(undo(cat)).toBeDisabled();
    await same(ann, cat);
    expect(savesBy('Cat')).toHaveLength(0);
    expect(sentBy('Cat')).toEqual([]);
  });

  test('with reduced motion a refused line is simply removed', async ({ browser }, info) => {
    const { ann, bob, cat, id } = await three(browser, info);
    await fill(ann, bob, id);
    await cat.emulateMedia({ reducedMotion: 'reduce' });
    const fade = await watchFade(cat);
    await line(cat, 0.6);
    await expect(note(cat)).toHaveText(TWO);
    expect(await inked(cat, 0.5, 0.6)).toBe(false);
    expect((await fade()).added).toBe(0);
  });
});

test.describe('freeing and keeping a place', () => {
  test('leaving the drawing frees the place', async ({ browser }, info) => {
    const { ann, bob, cat, id } = await three(browser, info);
    await fill(ann, bob, id);
    await ann.getByRole('button', { name: 'Back' }).click();
    await expect.poll(() => fake.holders(id)).toEqual(['Bob']);
    await line(cat, 0.6);
    await expect.poll(() => savedBy(id, 'Cat').length).toBe(1);
    await expect(note(cat)).toHaveText('');
  });

  test('a place is freed after the time in the settings, also for a phone that disappeared', async ({ browser }, info) => {
    // Long enough that a slow test machine cannot use up the difference by itself.
    fake.settings.place_idle_seconds = 60;
    const { ann, bob, cat, id } = await three(browser, info);
    await fill(ann, bob, id);
    // Closed without a word: nothing gives the place up.
    await ann.context().close();
    expect(fake.rpcCalls('draw_leave_place')).toHaveLength(0);
    fake.agePlaces(40000);
    await line(cat, 0.6);
    await expect(note(cat)).toHaveText('Two people are drawing right now. You can draw when one of them stops for 60 seconds.');
    fake.agePlaces(21000);
    await line(cat, 0.8);
    await expect.poll(() => savedBy(id, 'Cat').length).toBe(1);
  });

  test('a place is kept while a long line goes on', async ({ browser }, info) => {
    fake.settings.people_drawing_at_once = 1;
    fake.settings.place_idle_seconds = 3;
    const { ann, bob, id } = await three(browser, info, { placeIdleMs: 3000 });
    await penDown(ann, 0.1, 0.5);
    await glide(ann, [0.1, 0.5], [0.6, 0.5], 4500);
    await line(bob, 0.7);
    await expect(note(bob)).toHaveText('One person is drawing right now. You can draw when they stop for 3 seconds.');
    await glide(ann, [0.6, 0.5], [0.9, 0.5], 500);
    await ann.mouse.up();
    await expect.poll(() => savedBy(id, 'Ann').length).toBe(1);
    expect(takes('Ann').length).toBeGreaterThanOrEqual(4);
    await expect(note(ann)).toHaveText('');
  });

  test('a finger held still so long that the place went to someone else loses its line', async ({ browser }, info) => {
    fake.settings.people_drawing_at_once = 1;
    const { ann, bob, id } = await three(browser, info, { placeIdleMs: 3000 });
    await penDown(ann, 0.1, 0.5);
    await glide(ann, [0.1, 0.5], [0.4, 0.5], 300);
    await expect.poll(() => fake.holders(id)).toEqual(['Ann']);
    fake.agePlaces(31000);
    await line(bob, 0.7);
    await expect.poll(() => savedBy(id, 'Bob').length).toBe(1);
    await ann.waitForTimeout(1200);
    await glide(ann, [0.4, 0.5], [0.6, 0.5], 200);
    await expect(note(ann)).toContainText('One person is drawing right now.');
    await ann.mouse.up();
    await expect(ann.getByTestId('fading-lines')).toHaveCount(0);
    expect(await inked(ann, 0.25, 0.5)).toBe(false);
    expect(savesBy('Ann')).toHaveLength(0);
  });

  for (const n of [1, 3]) {
    test(`the number of places follows the setting: ${n}`, async ({ browser }, info) => {
      fake.settings.people_drawing_at_once = n;
      const { ann, bob, cat, id } = await three(browser, info);
      const all = [ann, bob, cat];
      for (let i = 0; i < n; i++) {
        await line(all[i], 0.2 + 0.2 * i);
        await expect.poll(() => fake.live(id).length).toBe(i + 1);
      }
      if (n === 3) return expect(fake.holders(id)).toEqual(['Ann', 'Bob', 'Cat']);
      await line(bob, 0.8);
      await expect(note(bob)).toHaveText('One person is drawing right now. You can draw when they stop for 30 seconds.');
      expect(fake.live(id)).toHaveLength(1);
    });
  }
});

test.describe('no answer', () => {
  const faults = [
    ['the request fails', { kind: 'abort' }],
    ['a server error', { kind: 'status', status: 500 }],
    ['too many requests', { kind: 'status', status: 429 }],
    ['the function is not there yet', { kind: 'status', status: 404, body: { message: 'Could not find the function' } }],
  ] as const;
  for (const [what, fault] of faults) {
    test(`${what}: the line is kept, sent and saved, and the next one asks again`, async ({ browser }, info) => {
      const { ann, bob, id } = await three(browser, info);
      fake.inject(fake.rpc('draw_take_place'), fault);
      await line(ann, 0.5);
      await expect.poll(() => savedBy(id, 'Ann').length).toBe(1);
      expect(sentBy('Ann').at(-1)?.end).toBeTruthy();
      await same(ann, bob);
      await expect(note(ann)).toHaveText('');
      // The save made no place, so the phone must not think it holds one.
      const before = takes('Ann').length;
      await line(ann, 0.7);
      await expect.poll(() => savedBy(id, 'Ann').length).toBe(2);
      expect(takes('Ann').length).toBe(before + 1);
    });
  }

  test('with no reply in time the line is kept, and the answer that comes later serves the next one', async ({ browser }, info) => {
    const { ann, bob, id } = await three(browser, info, { placeWaitMs: 500 });
    fake.holdPlaces();
    await line(ann, 0.5);
    await expect.poll(() => savedBy(id, 'Ann').length).toBe(1);
    await same(ann, bob);
    fake.answerPlaces();
    await expect.poll(() => fake.holders(id)).toEqual(['Ann']);
    await ann.waitForTimeout(300);
    await line(ann, 0.7);
    await expect.poll(() => savedBy(id, 'Ann').length).toBe(2);
    expect(takes('Ann')).toHaveLength(1);
    await expect(note(ann)).toHaveText('');
  });

  test('a refusal that comes after the wait leaves the line alone and counts for the next one', async ({ browser }, info) => {
    const { ann, bob, cat, id } = await three(browser, info, { placeWaitMs: 500 });
    await fill(ann, bob, id);
    fake.holdPlaces();
    await penDown(cat, 0.1, 0.6);
    await glide(cat, [0.1, 0.6], [0.5, 0.6], 300);
    // Sent once the wait is over, with the finger still down.
    await expect.poll(() => sentBy('Cat').length).toBeGreaterThan(0);
    fake.answerPlaces();
    await cat.waitForTimeout(500);
    await glide(cat, [0.5, 0.6], [0.9, 0.6], 300);
    await cat.mouse.up();
    await expect.poll(() => savedBy(id, 'Cat').length).toBe(1);
    expect(await inked(cat, 0.8, 0.6)).toBe(true);
    await expect(note(cat)).toHaveText('');
    await line(cat, 0.8);
    await expect(note(cat)).toHaveText(TWO);
    expect(savedBy(id, 'Cat')).toHaveLength(1);
  });
});

test.describe('while waiting', () => {
  test('a line undone is never sent or saved', async ({ browser }, info) => {
    const { ann, bob, id } = await three(browser, info, { placeWaitMs: 60000 });
    fake.holdPlaces();
    await line(ann, 0.5);
    await undo(ann).click();
    await line(ann, 0.7);
    fake.answerPlaces();
    await expect.poll(() => savedBy(id, 'Ann').length).toBe(1);
    await same(ann, bob);
    expect(savesBy('Ann')).toHaveLength(1);
    expect(fake.rpcCalls('draw_undo_line')).toHaveLength(0);
    expect(new Set(sentBy('Ann').map((m) => m.id))).toEqual(new Set([savedBy(id, 'Ann')[0].id]));
  });

  test('leaving loses nothing, and the question on its way does not take the place back', async ({ browser }, info) => {
    const { ann, id } = await three(browser, info, { placeWaitMs: 60000 });
    fake.holdPlaces();
    await line(ann, 0.5);
    await ann.getByRole('button', { name: 'Back' }).click();
    await expect.poll(() => savedBy(id, 'Ann').length).toBe(1);
    await ann.waitForTimeout(300);
    expect(fake.rpcCalls('draw_leave_place')).toHaveLength(0);
    fake.answerPlaces();
    await expect.poll(() => fake.rpcCalls('draw_leave_place').length).toBe(1);
    expect(fake.holders(id)).toEqual([]);
    await openDrawing(ann, id);
    expect(await inked(ann, 0.5, 0.5)).toBe(true);
  });
});

test.describe('slowing down', () => {
  /** Cuts Ann off and waits until she is back and sees the others. */
  async function cut(ann: Page, message?: string): Promise<void> {
    const joins = () => fake.joins.filter((j) => j.user === uid('Ann') && j.ok).length;
    const before = joins();
    fake.cutForMessages(uid('Ann'), message);
    await expect.poll(joins).toBeGreaterThan(before);
    await expect(ann.locator('#here')).toHaveText('Bob and Cat are here');
  }
  /** The ms between messages that Ann's next line says it is sent with. */
  async function every(ann: Page): Promise<number> {
    const before = sentBy('Ann').length;
    await line(ann, 0.5);
    await expect.poll(() => sentBy('Ann').slice(before).some((m) => m.end)).toBe(true);
    return sentBy('Ann').at(-1).every;
  }

  test('each cut halves the rate, to no less than 2 a second, and it comes back in steps', async ({ browser }, info) => {
    const { ann } = await three(browser, info, { slowStepMs: 6000 });
    expect(await every(ann)).toBe(100);
    // Another limit, with words that are nearly the same.
    await cut(ann, 'Too many presence messages per second');
    expect(await every(ann)).toBe(100);
    // Two at once are one cut.
    await cut(ann);
    await cut(ann);
    expect(await every(ann)).toBe(200);
    await ann.waitForTimeout(1100);
    await cut(ann, 'Client exceeded tenant_events limit');
    expect(await every(ann)).toBe(400);
    for (let i = 0; i < 2; i++) {
      await ann.waitForTimeout(1100);
      await cut(ann);
      expect(await every(ann)).toBe(500);
    }
    // The messages really do come half a second apart.
    const before = fake.lines.length;
    await penDown(ann, 0.1, 0.3);
    await glide(ann, [0.1, 0.3], [0.9, 0.3], 2200);
    await ann.mouse.up();
    await expect.poll(() => fake.lines.at(-1)?.payload.end).toBeTruthy();
    expect(fake.lines.length - before).toBeGreaterThanOrEqual(3);
    expect(fake.lines.length - before).toBeLessThanOrEqual(6);
    for (const wanted of [250, 125, 100]) await expect.poll(() => every(ann), { intervals: [1000] }).toBe(wanted);
    expect(await every(ann)).toBe(100);
  });

  test('a setting below 2 a second is not raised by being cut off', async ({ browser }, info) => {
    fake.settings.updates_per_second = 1;
    const { ann } = await three(browser, info);
    await cut(ann);
    expect(await every(ann)).toBe(1000);
  });

  test('no saved line is lost while cut off and slowed', async ({ browser }, info) => {
    const { ann, bob, cat, id } = await three(browser, info);
    await penDown(ann, 0.1, 0.2);
    await glide(ann, [0.1, 0.2], [0.5, 0.2], 400);
    fake.cutForMessages(uid('Ann'));
    await glide(ann, [0.5, 0.2], [0.9, 0.2], 400);
    await ann.mouse.up();
    fake.cutForMessages(uid('Ann'));
    await line(ann, 0.4);
    await line(ann, 0.6);
    await expect.poll(() => savedBy(id, 'Ann').length).toBe(3);
    await same(ann, bob);
    await same(ann, cat);
  });

  test("a slowed phone's line starts further behind on the other screen and plays evenly", async ({ browser }, info) => {
    const { ann, bob } = await three(browser, info);
    for (let i = 0; i < 3; i++) {
      await cut(ann);
      await ann.waitForTimeout(1100);
    }
    const onBob = await watch(bob, 0.7);
    const before = fake.lines.length;
    await penDown(ann, 0.1, 0.7);
    await glide(ann, [0.1, 0.7], [0.9, 0.7], 4000);
    await ann.mouse.up();
    await expect.poll(async () => (await onBob()).at(-1)!.right).toBeGreaterThan(0.88);
    expect(fake.lines[before].payload.every).toBe(500);
    const seen = (await onBob()).filter((s) => s.right > 0);
    // 100 ms of smoothing and the 400 by which this phone's messages are further apart.
    expect(seen[0].t - fake.lines[before].at).toBeGreaterThan(400);
    const moving = seen.filter((s) => s.right < 0.85);
    const speeds = moving.flatMap((a, i) => {
      // Stretches longer than the half second between messages, so one wait for the next one would show.
      const b = moving.slice(i).find((s) => s.t - a.t >= 600);
      return b ? [(b.right - a.right) / (b.t - a.t) / (0.8 / 4000)] : [];
    });
    expect(speeds.length).toBeGreaterThan(10);
    expect(Math.min(...speeds)).toBeGreaterThan(0.4);
    expect(Math.max(...speeds)).toBeLessThan(2);
  });

  test('a message with a malformed pace is ignored', async ({ browser }, info) => {
    const { bob, id } = await three(browser, info);
    const good = (y: number, every: unknown) => ({ id: randomUUID(), kind: 'pen', colour: '#000000', width: 220, n: 0, points: [1000, y, 0, 9000, y, 10], every });
    for (const every of [32, 1001, 0, -100, 100.5, '100', null, {}]) fake.sendLine(id, good(2000, every));
    for (const [y, every] of [[4000, 33], [6000, 1000], [8000, undefined]] as const) fake.sendLine(id, good(y, every));
    for (const y of [0.4, 0.6, 0.8]) await expect.poll(() => inked(bob, 0.5, y)).toBe(true);
    expect(await inked(bob, 0.5, 0.2)).toBe(false);
  });
});
