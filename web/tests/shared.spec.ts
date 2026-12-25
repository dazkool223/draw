import { randomUUID } from 'node:crypto';
import { test, expect as baseExpect, type Browser, type Page, type TestInfo } from '@playwright/test';
import { FakeSupabase } from './fake-supabase';
import { at, drag, maxDiff, paperBox, pick, px, shot } from './helpers';

// A screenshot of a busy browser can take seconds, and every poll below takes one, so waits are generous. A failing test still fails, only later.
const expect = baseExpect.configure({ timeout: 15000 });

/** Short waits so retries do not slow the tests; the page follows the same rules. `followMs` stays long unless a test needs the regular check. */
const query = (extra: Record<string, number> = {}) =>
  '?' +
  new URLSearchParams(
    Object.entries({ retryBaseMs: 50, retryMaxMs: 200, rateWaitMs: 150, statusDelayMs: 150, requestTimeoutMs: 2500, liveRetryMs: 50, ...extra }).map(([k, v]) => [k, String(v)]),
  );

let fake: FakeSupabase;
let crashes: string[];
test.beforeEach(async ({ context, page }) => {
  fake = new FakeSupabase();
  fake.approveNewPeople = true;
  await fake.attach(context);
  crashes = [];
  page.on('pageerror', (e) => crashes.push(e.message));
});
// A friend's data, a lost message or a dead socket must never make the page throw.
test.afterEach(() => expect(crashes).toEqual([]));

async function newPerson(browser: Browser, info: TestInfo): Promise<Page> {
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const ctx = await browser.newContext(use);
  await fake.attach(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => crashes.push(e.message));
  return page;
}

const listShown = (page: Page) => expect(page.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
const drawingShown = async (page: Page) => {
  await expect(page.locator('#paper')).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
};
/** Signs in as a new person and lands on the list. */
async function signIn(page: Page, nickname: string, extra: Record<string, number> = {}, flags = '') {
  await page.goto('/' + query(extra) + flags);
  await page.getByLabel('Nickname').fill(nickname);
  await page.getByRole('button', { name: 'Continue' }).click();
  await listShown(page);
}
const openDrawing = async (page: Page, id: string) => {
  await page.evaluate((h) => (location.hash = h), `#/d/${id}`);
  await drawingShown(page);
};
const stats = (page: Page) => page.getByTestId('stats');
const strokeCount = async (page: Page) => Number(/strokes (\d+)/.exec((await stats(page).textContent())!)![1]);

/** Ann makes "Sky"; Bob is a member of it. Both have it open. */
async function pair(browser: Browser, info: TestInfo, extra: Record<string, number> = {}, flags = '') {
  const ann = await newPerson(browser, info);
  await signIn(ann, 'Ann', extra, flags);
  await ann.getByLabel('Name for a new drawing').fill('Sky');
  await ann.getByRole('button', { name: 'Create drawing' }).click();
  await drawingShown(ann);
  const id = fake.canvasByName('Sky').id;
  const bob = await newPerson(browser, info);
  await signIn(bob, 'Bob', extra, flags);
  fake.join(id, fake.userByNickname('Bob'));
  await openDrawing(bob, id);
  for (const p of [ann, bob]) await p.addStyleTag({ content: '[data-testid=stats]{visibility:hidden}' });
  return { ann, bob, id, annId: fake.userByNickname('Ann'), bobId: fake.userByNickname('Bob') };
}

const isRed = (c: number[]) => c[0] > 200 && c[1] < 90 && c[2] < 90;
const isBlue = (c: number[]) => c[2] > 180 && c[0] < 80;
const isWhite = (c: number[]) => c.every((v) => v >= 250);
const colourAt = async (page: Page, fx: number, fy: number) => px(await shot(page), fx, fy);
const saves = (user?: string) => fake.rpcCalls('draw_save_stroke').filter((r) => !user || r.user === user);
const strokeReads = () => fake.calls.filter((c) => c.method === 'GET' && c.path === 'rest/draw_strokes');
/** Reads of the drawing after the page's first load: those that name a revision. */
const catchUps = () => strokeReads().filter((c) => c.query.get('revision')?.startsWith('gt.'));
const undo = (page: Page) => page.getByRole('button', { name: 'Undo' });
/** Waits until a person's picture shows what the other's does. */
const same = (a: Page, b: Page) =>
  expect.poll(async () => maxDiff(await shot(a), await shot(b)), { timeout: 15000 }).toBe(0);

test.describe('strokes between two people', () => {
  test('a finished line appears in the other browser and is saved only by its author @core', async ({ browser }, info) => {
    const { ann, bob, id, bobId } = await pair(browser, info);
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.4], [0.8, 0.4]);
    await expect.poll(async () => isRed(await colourAt(bob, 0.5, 0.4))).toBe(true);
    await same(ann, bob);
    expect(fake.live(id)).toHaveLength(1);
    // What came from the database is never saved again by the phone that received it.
    expect(saves(bobId)).toHaveLength(0);
    expect(saves()).toHaveLength(1);
  });

  test('taking a line back removes it from the other browser', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.4], [0.8, 0.4]);
    await pick(ann, 'Blue');
    await drag(ann, [0.2, 0.6], [0.8, 0.6]);
    await expect.poll(async () => isBlue(await colourAt(bob, 0.5, 0.6))).toBe(true);
    await undo(ann).click();
    await expect.poll(async () => isWhite(await colourAt(bob, 0.5, 0.6))).toBe(true);
    expect(isRed(await colourAt(bob, 0.5, 0.4))).toBe(true);
    await same(ann, bob);
    expect(fake.live(id)).toHaveLength(1);
  });

  test('opening a drawing late shows everything already drawn', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.3], [0.8, 0.3]);
    await pick(bob, 'Blue');
    await drag(bob, [0.5, 0.1], [0.5, 0.9]);
    await expect.poll(() => fake.live(id).length).toBe(2);
    const carol = await newPerson(browser, info);
    await signIn(carol, 'Carol');
    fake.join(id, fake.userByNickname('Carol'));
    await openDrawing(carol, id);
    await same(ann, carol);
    await same(bob, carol);
    expect(isBlue(await colourAt(carol, 0.5, 0.3))).toBe(true);
  });
});

test.describe('missed announcements', () => {
  test('a lost announcement in the middle is repaired by the next one @core', async ({ browser }, info) => {
    // The messages of a line being drawn would show it without any announcement.
    fake.dropLine = () => true;
    const { ann, bob } = await pair(browser, info);
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.2], [0.8, 0.2]);
    await expect.poll(async () => isRed(await colourAt(bob, 0.5, 0.2))).toBe(true);
    fake.dropAnnouncements(1);
    await drag(ann, [0.2, 0.5], [0.8, 0.5]);
    await expect.poll(() => fake.announcements.filter((a) => !a.sent).length).toBe(1);
    expect(isWhite(await colourAt(bob, 0.5, 0.5))).toBe(true);
    await drag(ann, [0.2, 0.8], [0.8, 0.8]);
    // The third announcement names a revision two ahead of what Bob has, so he fetches the two he lacks.
    await expect.poll(async () => isRed(await colourAt(bob, 0.5, 0.8))).toBe(true);
    expect(isRed(await colourAt(bob, 0.5, 0.5))).toBe(true);
    await same(ann, bob);
  });

  test('a lost last announcement is repaired by the regular check', async ({ browser }, info) => {
    fake.dropLine = () => true;
    const { ann, bob } = await pair(browser, info, { followMs: 300 });
    fake.dropAnnouncements(1);
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.5], [0.8, 0.5]);
    await expect.poll(() => fake.announcements.filter((a) => !a.sent).length).toBe(1);
    await expect.poll(async () => isRed(await colourAt(bob, 0.5, 0.5))).toBe(true);
    await same(ann, bob);
  });

  test('without the regular check a lost last announcement stays lost, so the check is what repairs it', async ({ browser }, info) => {
    fake.dropLine = () => true;
    const { ann, bob } = await pair(browser, info);
    fake.dropAnnouncements(1);
    await drag(ann, [0.2, 0.5], [0.8, 0.5]);
    await expect.poll(() => fake.announcements.filter((a) => !a.sent).length).toBe(1);
    // The same Bob a moment later: nothing has told him, and nothing has asked.
    await bob.waitForTimeout(600);
    expect(isWhite(await colourAt(bob, 0.5, 0.5))).toBe(true);
  });

  test('a person cut off catches up from their own revision when the connection returns', async ({ browser }, info) => {
    const { ann, bob, bobId } = await pair(browser, info);
    await drag(ann, [0.2, 0.2], [0.8, 0.2]);
    await expect.poll(async () => isWhite(await colourAt(bob, 0.5, 0.2))).toBe(false);
    fake.cutOff(bobId);
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.5], [0.8, 0.5]);
    await pick(ann, 'Blue');
    await drag(ann, [0.2, 0.8], [0.8, 0.8]);
    await expect.poll(() => fake.live(fake.canvasByName('Sky').id).length).toBe(3);
    expect(isWhite(await colourAt(bob, 0.5, 0.8))).toBe(true);
    const before = fake.calls.length;
    fake.restore(bobId);
    // The socket comes back, joins, and the join asks for what was missed.
    await expect.poll(async () => isBlue(await colourAt(bob, 0.5, 0.8)), { timeout: 15000 }).toBe(true);
    expect(isRed(await colourAt(bob, 0.5, 0.5))).toBe(true);
    await same(ann, bob);
    // One fetch for both lines, from the revision Bob had.
    const fetched = fake.calls.slice(before).filter((c) => c.path === 'rest/draw_strokes' && c.user === bobId);
    expect(fetched).toHaveLength(1);
  });

  test('announcements that are old, malformed or not whole numbers are ignored', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await drag(ann, [0.2, 0.2], [0.8, 0.2]);
    await expect.poll(async () => isWhite(await colourAt(bob, 0.5, 0.2))).toBe(false);
    // Let Bob's own fetches settle before counting.
    await expect.poll(() => catchUps().length).toBeLessThanOrEqual(1);
    const before = strokeReads().length;
    for (const bad of [{ revision: 1 }, { revision: 0 }, { revision: -3 }, { revision: 99.5 }, { revision: '99' }, { revision: null }, { revision: 1e300 }, {}, null, 'x', 7]) {
      fake.announceRaw(id, bad);
    }
    // A good one after them proves the bad ones were read and passed over.
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.6], [0.8, 0.6]);
    await expect.poll(async () => isRed(await colourAt(bob, 0.5, 0.6))).toBe(true);
    expect(strokeReads().length - before).toBe(1);
  });
});

test.describe('the same order everywhere', () => {
  test('two crossing lines end in the order the database gave them, in both browsers', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await pick(ann, 'Red');
    await pick(bob, 'Blue');
    // Both lines are on the way at once; the database decides which one it saw first.
    await Promise.all([drag(ann, [0.2, 0.5], [0.8, 0.5], 30), drag(bob, [0.5, 0.2], [0.5, 0.8], 30)]);
    await expect.poll(() => fake.live(id).length).toBe(2);
    await same(ann, bob);
    const top = fake.live(id).at(-1)!.colour;
    for (const p of [ann, bob]) {
      const c = await colourAt(p, 0.5, 0.5);
      expect(top === '#e53935' ? isRed(c) : isBlue(c)).toBe(true);
    }
  });

  test('a line that is not saved yet stays on top of one that arrives, and stays there once saved', async ({ browser }, info) => {
    const { ann, bob, id, bobId } = await pair(browser, info);
    // Bob's phone cannot reach the database, so his blue line stays unsaved.
    const cut = fake.inject((r) => r.path === 'rpc/draw_save_stroke' && r.user === bobId, { kind: 'abort' });
    await pick(bob, 'Blue');
    await drag(bob, [0.5, 0.2], [0.5, 0.8], 30);
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.5], [0.8, 0.5], 30);
    await expect.poll(() => fake.live(id).length).toBe(1);
    // Red lands under Bob's unsaved line, across it, so the picture is drawn again with blue on top.
    await expect.poll(async () => isRed(await colourAt(bob, 0.25, 0.5))).toBe(true);
    expect(isBlue(await colourAt(bob, 0.5, 0.5))).toBe(true);
    cut.clear();
    await expect.poll(() => fake.live(id).length, { timeout: 10000 }).toBe(2);
    expect(fake.live(id).at(-1)!.colour).toBe('#1e88e5');
    await same(ann, bob);
    expect(isBlue(await colourAt(ann, 0.5, 0.5))).toBe(true);
  });

  test('a saved line that lands under nothing it crosses does not make the picture start over', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await pick(bob, 'Blue');
    await drag(bob, [0.1, 0.2], [0.4, 0.2]);
    // Mark the paper in a way a redraw would erase: the cache canvas is painted over by hand.
    await bob.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('#paper canvas')!;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#00ff00';
      ctx.fillRect(c.width * 0.9, c.height * 0.9, 6, 6);
    });
    await pick(ann, 'Red');
    await drag(ann, [0.1, 0.5], [0.4, 0.5]);
    await expect.poll(async () => isRed(await colourAt(bob, 0.25, 0.5))).toBe(true);
    // Nothing crossed, so Bob's picture was only added to, and the mark is still there.
    expect(await colourAt(bob, 0.9 + 0.003, 0.9 + 0.003)).toEqual([0, 255, 0]);
    expect(fake.live(id)).toHaveLength(2);
  });

  test('a line resent after its reply was lost appears once, in the same place for everybody', async ({ browser }, info) => {
    const { ann, bob, id, bobId } = await pair(browser, info);
    fake.inject((r) => r.path === 'rpc/draw_save_stroke' && r.user === bobId, { kind: 'lose' }, 1);
    await pick(bob, 'Blue');
    await drag(bob, [0.2, 0.5], [0.8, 0.5]);
    await pick(ann, 'Red');
    await drag(ann, [0.5, 0.2], [0.5, 0.8]);
    await expect.poll(() => fake.live(id).length).toBe(2);
    await expect.poll(() => saves(bobId).length).toBe(2);
    await same(ann, bob);
    expect(fake.live(id).map((s) => s.colour)).toEqual(['#1e88e5', '#e53935']);
    expect(isRed(await colourAt(bob, 0.5, 0.5))).toBe(true);
  });
});

test.describe('a copy that cannot be right', () => {
  test('a revision ahead of the database leads to a reload that keeps lines not saved yet', async ({ browser }, info) => {
    const { ann, bob, id, bobId } = await pair(browser, info, { followMs: 300 });
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.3], [0.8, 0.3]);
    await expect.poll(async () => isRed(await colourAt(bob, 0.5, 0.3))).toBe(true);
    const cut = fake.inject((r) => r.path === 'rpc/draw_save_stroke' && r.user === bobId, { kind: 'abort' });
    await pick(bob, 'Blue');
    await drag(bob, [0.2, 0.7], [0.8, 0.7]);
    // The database is put back to how it was before anything was drawn.
    fake.strokes = [];
    const c = fake.canvases.get(id)!;
    Object.assign(c, { revision: 0, last_position: 0, stroke_count: 0 });
    await expect.poll(async () => isWhite(await colourAt(bob, 0.5, 0.3))).toBe(true);
    expect(isBlue(await colourAt(bob, 0.5, 0.7))).toBe(true);
    await expect(undo(bob)).toBeEnabled();
    // The page did not go back to the loading screen to do it.
    await expect(bob.locator('#loading')).toBeHidden();
    // Ann's saved line cannot be undone any more either, as it is gone.
    await expect.poll(async () => isWhite(await colourAt(ann, 0.5, 0.3))).toBe(true);
    await expect(undo(ann)).toBeDisabled();
    cut.clear();
    await expect.poll(() => fake.live(id).length).toBe(1);
    await same(ann, bob);
    expect(isBlue(await colourAt(ann, 0.5, 0.7))).toBe(true);
  });

  test('a line in progress survives a friend\'s line arriving and a reload under it', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info, { followMs: 300 });
    await pick(bob, 'Blue');
    const a = await at(bob, 0.1, 0.8);
    const b = await at(bob, 0.9, 0.8);
    await bob.mouse.move(a.x, a.y);
    await bob.mouse.down();
    for (let i = 1; i <= 10; i++) await bob.mouse.move(a.x + ((b.x - a.x) * i) / 40, a.y);
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.3], [0.8, 0.3]);
    // Bob's pen is still down while the red line arrives.
    await expect.poll(async () => isRed(await colourAt(bob, 0.5, 0.3))).toBe(true);
    for (let i = 11; i <= 25; i++) await bob.mouse.move(a.x + ((b.x - a.x) * i) / 40, a.y);
    // Then the database goes back and Bob's copy is read again, still with the pen down.
    fake.strokes = [];
    Object.assign(fake.canvases.get(id)!, { revision: 0, last_position: 0, stroke_count: 0 });
    await expect.poll(async () => isWhite(await colourAt(bob, 0.5, 0.3))).toBe(true);
    expect(isBlue(await colourAt(bob, 0.4, 0.8))).toBe(true);
    for (let i = 26; i <= 40; i++) await bob.mouse.move(a.x + ((b.x - a.x) * i) / 40, a.y);
    await bob.mouse.up();
    await expect.poll(() => fake.live(id).length).toBe(1);
    const line = fake.live(id)[0].points;
    // One line from the start to the end: the pen was never let go and nothing was dropped.
    expect(line[0]).toBeLessThan(1500);
    expect(line[line.length - 3]).toBeGreaterThan(8500);
    await expect(undo(bob)).toBeEnabled();
    await same(ann, bob);
  });
});

test.describe('while a request is on its way', () => {
  test('a line taken back here stays off while its undo has not reached the database, even when a fetch shows it', async ({ browser }, info) => {
    // Ann's save reaches the database but its answer is lost, and the retry is far off, so her phone thinks it is unsaved.
    const { ann, bob, id, annId } = await pair(browser, info, { retryBaseMs: 20000, retryMaxMs: 20000 });
    fake.inject((r) => r.path === 'rpc/draw_save_stroke' && r.user === annId, { kind: 'lose' }, 1);
    // Nobody is told about it yet, so Ann's phone is still at revision 0 when she takes the line back.
    fake.dropAnnouncements(1);
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.5], [0.8, 0.5]);
    await expect.poll(() => fake.live(id).length).toBe(1);
    await expect(undo(ann)).toBeEnabled();
    // The undo waits behind the save in the queue, so the database still holds the line.
    await undo(ann).click();
    await expect.poll(async () => isWhite(await colourAt(ann, 0.5, 0.5))).toBe(true);
    await pick(bob, 'Blue');
    await drag(bob, [0.5, 0.2], [0.5, 0.8]);
    // Bob's line is announced to Ann, and what she fetches from her old revision includes her own line, still there in the database.
    await expect.poll(async () => isBlue(await colourAt(ann, 0.5, 0.25))).toBe(true);
    expect(fake.live(id).some((s) => s.author_id === annId)).toBe(true);
    expect(isWhite(await colourAt(ann, 0.3, 0.5))).toBe(true);
    await ann.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => fake.live(id).length).toBe(1);
    await same(ann, bob);
    expect(isWhite(await colourAt(bob, 0.3, 0.5))).toBe(true);
  });

  test('a save that is stuck does not hold up a friend\'s line for more than a moment', async ({ browser }, info) => {
    // Without the messages of the line being drawn, so that it is the fetch that brings it.
    fake.dropLine = () => true;
    const { ann, bob, id, annId } = await pair(browser, info, { holdMs: 200 });
    const stuck = fake.inject((r) => r.path === 'rpc/draw_save_stroke' && r.user === annId, { kind: 'delay', ms: 6000 });
    await drag(ann, [0.2, 0.8], [0.8, 0.8]);
    await pick(bob, 'Red');
    await drag(bob, [0.2, 0.3], [0.8, 0.3]);
    await expect.poll(async () => isRed(await colourAt(ann, 0.5, 0.3))).toBe(true);
    // Ann's own line is still on its way: nothing of hers is in the database yet.
    expect(fake.live(id).every((s) => s.author_id !== annId)).toBe(true);
    stuck.clear();
    await expect.poll(() => fake.live(id).length, { timeout: 15000 }).toBe(2);
    await same(ann, bob);
  });
});

test.describe('nothing extra', () => {
  test('drawing alone reads no lines beyond the opening read', async ({ browser }, info) => {
    const { ann, id, annId } = await pair(browser, info);
    // Bob has the drawing open too, so only Ann's own requests are counted.
    const annReads = () => strokeReads().filter((c) => c.user === annId).length;
    const opened = annReads();
    for (const [fy, colour] of [[0.2, 'Red'], [0.5, 'Blue'], [0.8, 'Black']] as const) {
      await pick(ann, colour);
      await drag(ann, [0.2, fy], [0.8, fy]);
      await expect.poll(() => fake.live(id).length).toBe([0.2, 0.5, 0.8].indexOf(fy) + 1);
    }
    // Each save's own announcement has come back by now; there is nothing to wait for, so a short look is all that can be done.
    await ann.waitForTimeout(500);
    expect(annReads()).toBe(opened);
    expect(catchUps().filter((c) => c.user === annId)).toEqual([]);
  });

  test('a fetch that is slow takes the announcements that came meanwhile in one more fetch', async ({ browser }, info) => {
    const { ann, bob, id, bobId } = await pair(browser, info);
    fake.inject((r) => r.path === 'rest/draw_strokes' && r.user === bobId, { kind: 'delay', ms: 1000 });
    for (const fy of [0.15, 0.3, 0.45, 0.6, 0.75]) await drag(ann, [0.2, fy], [0.8, fy], 8);
    await expect.poll(() => fake.live(id).length).toBe(5);
    await same(ann, bob);
    // One fetch is always on its way, and the announcements that came during it share the next. Five announcements, at most three fetches.
    expect(catchUps().length).toBeLessThanOrEqual(3);
  });

  test('the local page opens no socket and sends nothing', async ({ page }) => {
    await page.goto('/?local');
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await page.reload();
    await expect(page.locator('#paper')).toBeVisible();
    expect(fake.calls).toEqual([]);
    expect(fake.connections).toBe(0);
  });

  test('leaving the drawing leaves the channel and stops all asking', async ({ browser }, info) => {
    const { ann, bob, id, annId } = await pair(browser, info, { followMs: 100 });
    await expect.poll(() => fake.joined(id)).toBe(2);
    await bob.getByRole('button', { name: 'Back' }).click();
    await listShown(bob);
    await expect.poll(() => fake.joined(id)).toBe(1);
    expect(fake.keysHere(id)).toEqual([annId]);
    await expect(ann.locator('#here')).toHaveText('');
    const before = fake.calls.filter((c) => c.user === fake.userByNickname('Bob')).length;
    // Several rounds of Ann's regular check would pass; Bob's page makes no more requests of its own.
    await expect.poll(() => fake.calls.filter((c) => c.path === 'rest/draw_canvases' && c.user === annId).length).toBeGreaterThan(3);
    expect(fake.calls.filter((c) => c.user === fake.userByNickname('Bob')).length).toBe(before);
    expect(fake.joined(id)).toBe(1);
  });

  test('a second drawing opened after the first has only its own channel', async ({ browser }, info) => {
    const { ann, id } = await pair(browser, info);
    await ann.getByRole('button', { name: 'Back' }).click();
    await listShown(ann);
    await ann.getByLabel('Name for a new drawing').fill('Sea');
    await ann.getByRole('button', { name: 'Create drawing' }).click();
    await drawingShown(ann);
    const other = fake.canvasByName('Sea').id;
    await expect.poll(() => fake.joined(other)).toBe(1);
    await expect.poll(() => fake.joined(id)).toBe(1);
    expect(fake.sockets).toHaveLength(2);
  });
});

test.describe('who is here', () => {
  const here = (page: Page) => page.locator('#here');
  const peoplePanel = (page: Page) => page.getByRole('dialog', { name: 'People' });
  const openPanel = async (page: Page) => {
    await page.getByRole('button', { name: 'People' }).click();
    await expect(peoplePanel(page)).toBeVisible();
    await expect(peoplePanel(page).getByText('Loading…')).toBeHidden();
  };
  const row = (page: Page, nickname: string) => peoplePanel(page).locator('.people li').filter({ hasText: nickname });

  async function guest(browser: Browser, info: TestInfo, id: string, nickname: string): Promise<Page> {
    const page = await newPerson(browser, info);
    await signIn(page, nickname);
    fake.join(id, fake.userByNickname(nickname));
    await openDrawing(page, id);
    return page;
  }

  test('the header says who else is here, for one, two and more, and the paper does not change size', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await expect(here(bob)).toHaveText('Ann is here');
    await expect(here(ann)).toHaveText('Bob is here');
    const before = await paperBox(ann);
    const carol = await guest(browser, info, id, 'Carol');
    await expect(here(ann)).toHaveText('Bob and Carol are here');
    const dave = await guest(browser, info, id, 'Dave');
    await expect(here(ann)).toHaveText('Bob, Carol and 1 other are here');
    const erin = await guest(browser, info, id, 'Erin');
    await expect(here(ann)).toHaveText('Bob, Carol and 2 others are here');
    expect(await paperBox(ann)).toEqual(before);
    await dave.getByRole('button', { name: 'Back' }).click();
    await erin.getByRole('button', { name: 'Back' }).click();
    await expect(here(ann)).toHaveText('Bob and Carol are here');
    await carol.getByRole('button', { name: 'Back' }).click();
    await bob.getByRole('button', { name: 'Back' }).click();
    await expect(here(ann)).toHaveText('');
    expect(await paperBox(ann)).toEqual(before);
  });

  test('long names do not break the bar on a narrow phone, and the paper keeps its size', async ({ browser }, info) => {
    const { ann, id } = await pair(browser, info);
    await ann.setViewportSize({ width: 390, height: 780 });
    // The paper is a square that follows the window; wait until it has followed.
    await expect.poll(async () => (await paperBox(ann)).width === (await paperBox(ann)).height && (await paperBox(ann)).width < 390).toBe(true);
    const before = await paperBox(ann);
    const barBefore = await ann.locator('#top').boundingBox();
    const long = 'W'.repeat(40);
    const bob = await newPerson(browser, info);
    await signIn(bob, long);
    fake.join(id, fake.userByNickname(long));
    await openDrawing(bob, id);
    await expect(here(ann)).toHaveText(`Bob and ${long} are here`);
    const carol = await newPerson(browser, info);
    await signIn(carol, 'M'.repeat(40));
    fake.join(id, fake.userByNickname('M'.repeat(40)));
    await openDrawing(carol, id);
    await expect(here(ann)).toHaveText(`Bob, ${long} and 1 other are here`);
    expect(await paperBox(ann)).toEqual(before);
    expect(await ann.locator('#top').boundingBox()).toEqual(barBefore);
    const fits = await ann.evaluate(() => {
      const bar = document.getElementById('bar')!.getBoundingClientRect();
      const button = document.getElementById('people-btn')!.getBoundingClientRect();
      return { overflow: document.documentElement.scrollWidth > innerWidth, barRight: bar.right, buttonRight: button.right, width: innerWidth, barHeight: bar.height };
    });
    expect(fits.overflow).toBe(false);
    expect(fits.buttonRight).toBeLessThanOrEqual(fits.width);
    expect(fits.barHeight).toBeLessThanOrEqual(60);
  });

  test('the people panel marks who is here and keeps the marks right while it is open', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    // Carol is a member who has not opened the drawing yet.
    const carol = await newPerson(browser, info);
    await signIn(carol, 'Carol');
    fake.join(id, fake.userByNickname('Carol'));
    await openPanel(ann);
    await expect(row(ann, 'Bob')).toContainText('here now');
    await expect(row(ann, 'Ann')).not.toContainText('here now');
    await expect(row(ann, 'Carol')).not.toContainText('here now');
    await openDrawing(carol, id);
    await expect(row(ann, 'Carol')).toContainText('here now');
    await bob.getByRole('button', { name: 'Back' }).click();
    await expect(row(ann, 'Bob')).not.toContainText('here now');
    await expect(row(ann, 'Carol')).toContainText('here now');
    await carol.getByRole('button', { name: 'Back' }).click();
    await expect(row(ann, 'Carol')).not.toContainText('here now');
  });

  test('a key that belongs to no member is not shown, and asking about it is not repeated', async ({ browser }, info) => {
    const { ann, id } = await pair(browser, info);
    await expect(here(ann)).toHaveText('Bob is here');
    const eve = await newPerson(browser, info);
    await signIn(eve, 'Eve');
    const reads = () => fake.calls.filter((c) => c.path === 'rest/draw_members' && c.user === fake.userByNickname('Ann')).length;
    const before = reads();
    fake.spoofPresence(id, randomUUID());
    fake.spoofPresence(id, fake.userByNickname('Eve'));
    fake.spoofPresence(id, '<img src=x onerror=alert(1)>');
    // A fourth spoof after the others have been read about: the page has looked at all it was told.
    fake.spoofPresence(id, randomUUID());
    await expect.poll(reads).toBeGreaterThan(before);
    await expect(here(ann)).toHaveText('Bob is here');
    await openPanel(ann);
    await expect(peoplePanel(ann).locator('.people li')).toHaveCount(2);
    await expect(peoplePanel(ann).getByText('here now')).toHaveCount(1);
    expect(reads() - before).toBeLessThanOrEqual(4);
  });

  test('a nickname with HTML is plain text in the header and the panel', async ({ browser }, info) => {
    const { ann, id } = await pair(browser, info);
    const nasty = '<img src=x onerror="window.pwned=1">';
    const eve = await newPerson(browser, info);
    await signIn(eve, nasty);
    fake.join(id, fake.userByNickname(nasty));
    await openDrawing(eve, id);
    await expect(here(ann)).toHaveText(`Bob and ${nasty} are here`);
    await expect(ann.locator('#bar img')).toHaveCount(0);
    await openPanel(ann);
    await expect(row(ann, 'x onerror')).toContainText(nasty);
    await expect(peoplePanel(ann).locator('img')).toHaveCount(0);
    expect(await ann.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
  });

  test('after the sockets are closed, everybody is back on the channel and shown again', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await expect(here(ann)).toHaveText('Bob is here');
    const settingsReads = () => fake.calls.filter((c) => c.path === 'rest/draw_settings').length;
    const before = settingsReads();
    fake.closeSockets();
    await expect.poll(() => fake.joined(id), { timeout: 15000 }).toBe(2);
    await expect(here(ann)).toHaveText('Bob is here');
    await expect(here(bob)).toHaveText('Ann is here');
    // The settings are read again after a reconnect, by both.
    await expect.poll(settingsReads).toBeGreaterThanOrEqual(before + 2);
  });
});

test.describe('a channel that does not work', () => {
  const quiet = async (page: Page) => {
    await expect(page.locator('#notice-text')).toHaveText('');
    await expect(page.locator('#notice')).toHaveAttribute('data-empty', 'true');
  };

  test('a refused join shows nothing, is tried calmly, and the regular check still brings the lines', async ({ browser }, info) => {
    fake.refuseJoins = true;
    const { ann, bob, id } = await pair(browser, info, { followMs: 300 });
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.5], [0.8, 0.5]);
    await expect.poll(async () => isRed(await colourAt(bob, 0.5, 0.5))).toBe(true);
    await quiet(bob);
    await quiet(ann);
    // Let the retries run for a while: three people-minutes of a tight loop would be hundreds of joins.
    await expect.poll(() => fake.joins.length, { timeout: 8000 }).toBeGreaterThanOrEqual(4);
    const early = fake.joins.length;
    await expect.poll(() => fake.joins.length, { timeout: 4000, intervals: [3500] }).toBeGreaterThan(early - 1);
    expect(fake.joins.length).toBeLessThan(30);
    fake.refuseJoins = false;
    await expect.poll(() => fake.joined(id), { timeout: 15000 }).toBe(2);
    await expect(here(bob)).toHaveText('Ann is here');
    await quiet(bob);
    function here(p: Page) {
      return p.locator('#here');
    }
  });

  test('a channel the server closes is joined again after a short wait, and announcements flow again', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await expect.poll(() => fake.joined(id)).toBe(2);
    const before = fake.joins.length;
    fake.closeChannels(id);
    await expect.poll(() => fake.joined(id), { timeout: 10000 }).toBe(2);
    expect(fake.joins.length - before).toBeLessThanOrEqual(4);
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.5], [0.8, 0.5]);
    await expect.poll(async () => isRed(await colourAt(bob, 0.5, 0.5))).toBe(true);
    await quiet(bob);
  });

  test('a server that accepts a socket and closes it at once is not hammered', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    fake.rejectSockets = true;
    const before = fake.connections;
    fake.closeSockets();
    await expect.poll(() => fake.connections - before).toBeGreaterThanOrEqual(3);
    const t0 = Date.now();
    const at0 = fake.connections;
    await expect.poll(() => Date.now() - t0, { timeout: 6000, intervals: [100] }).toBeGreaterThan(3000);
    // Every try makes the wait longer, so a few seconds bring a handful of tries and not hundreds.
    expect(fake.connections - at0).toBeLessThan(25);
    await quiet(ann);
    fake.rejectSockets = false;
    await expect.poll(() => fake.joined(id), { timeout: 20000 }).toBe(2);
    await quiet(bob);
  });
});

test.describe('large and shared accounts', () => {
  test('a fetch that returns a full page is not paged: the drawing is read again and all of it is there', async ({ browser }, info) => {
    const { ann, bob, id, annId } = await pair(browser, info, {}, '&stats');
    fake.muted = true;
    for (let i = 0; i < 1001; i++) fake.insertStroke(id, annId, { points: [1000 + (i % 50) * 100, 1000 + Math.floor(i / 50) * 100, 0, 1100 + (i % 50) * 100, 1000 + Math.floor(i / 50) * 100, 10] });
    fake.muted = false;
    const before = strokeReads().length;
    fake.announceRaw(id, { revision: fake.canvases.get(id)!.revision });
    await expect.poll(() => strokeReads().length - before, { timeout: 15000 }).toBeGreaterThanOrEqual(3);
    await expect.poll(() => strokeCount(bob), { timeout: 15000 }).toBe(1001);
    // The whole-drawing read pages by position; the fetch that failed to fit was by revision.
    expect(strokeReads().slice(before).some((c) => c.query.get('position')?.startsWith('gt.'))).toBe(true);
    await expect.poll(() => strokeCount(ann), { timeout: 15000 }).toBe(1001);
    await same(ann, bob);
  });

  test('a line taken back in a second tab leaves this tab and its undo list', async ({ browser }, info) => {
    const { ann, id } = await pair(browser, info);
    await pick(ann, 'Red');
    await drag(ann, [0.2, 0.5], [0.8, 0.5]);
    await expect.poll(() => fake.live(id).length).toBe(1);
    await expect(undo(ann)).toBeEnabled();
    const other = await ann.context().newPage();
    other.on('pageerror', (e) => crashes.push(e.message));
    await other.goto('/' + query() + `#/d/${id}`);
    await drawingShown(other);
    await expect.poll(async () => isRed(await colourAt(other, 0.5, 0.5))).toBe(true);
    await undo(other).click();
    await expect.poll(async () => isWhite(await colourAt(ann, 0.5, 0.5))).toBe(true);
    await expect(undo(ann)).toBeDisabled();
    await expect.poll(() => fake.live(id).length).toBe(0);
  });
});

test.describe('a busy session', () => {
  test('two people draw, erase and undo at once with announcements lost, and every browser ends with the same picture', async ({ browser }, info) => {
    test.setTimeout(120000);
    const { ann, bob, id, bobId } = await pair(browser, info, { followMs: 400 }, '&stats');
    const colours = ['Red', 'Blue', 'Green', 'Black', 'Orange'];
    // A fixed sequence of moves, so a failure can be run again.
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const line = async (p: Page, eraser: boolean) => {
      if (eraser) {
        await pick(p, 'Eraser');
        await pick(p, 'Large eraser');
      } else {
        await pick(p, 'Pen');
        await pick(p, colours[Math.floor(rnd() * colours.length)]);
        await pick(p, 'Large pen');
      }
      const from: [number, number] = [0.1 + rnd() * 0.8, 0.1 + rnd() * 0.8];
      const to: [number, number] = [0.1 + rnd() * 0.8, 0.1 + rnd() * 0.8];
      await drag(p, from, to, 12);
    };
    let cut: ReturnType<typeof fake.inject> | null = null;
    for (let round = 0; round < 10; round++) {
      if (round % 3 === 1) fake.dropAnnouncements(2);
      // For the last rounds Bob's lines cannot be saved, so Ann's lines land under his unsaved ones.
      if (round === 6) cut = fake.inject((r) => r.path === 'rpc/draw_save_stroke' && r.user === bobId, { kind: 'abort' });
      await Promise.all([line(ann, round % 4 === 3), line(bob, round % 5 === 4)]);
      if (round % 3 === 2 && round < 6) {
        await Promise.all([ann, bob].map(async (p) => (await undo(p).isEnabled()) && (await undo(p).click())));
      }
    }
    cut?.clear();
    // Quiet at last: whatever was lost, the regular check finds. Each browser counts the lines it holds.
    await expect
      .poll(
        async () => {
          const n = fake.live(id).length;
          return (await strokeCount(ann)) === n && (await strokeCount(bob)) === n;
        },
        { timeout: 20000 },
      )
      .toBe(true);
    await same(ann, bob);
    const carol = await newPerson(browser, info);
    await signIn(carol, 'Carol', {}, '');
    fake.join(id, fake.userByNickname('Carol'));
    await openDrawing(carol, id);
    await carol.addStyleTag({ content: '[data-testid=stats]{visibility:hidden}' });
    await same(ann, carol);
    await same(bob, carol);
    // The server agrees with all three about which lines there are, and each line was saved once.
    const rows = fake.live(id);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    expect(fake.strokes).toHaveLength(new Set(fake.strokes.map((r) => r.id)).size);
    expect(rows.length).toBeGreaterThan(5);
  });
});
