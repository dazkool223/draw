import { test, expect as baseExpect, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { FakeSupabase } from './fake-supabase';
import { at, drag, maxDiff, moreButton, openMore, paperBox, pick, pressReplay, px, shot } from './helpers';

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
const NOTICE = 'The drawing was cleared. It can be restored for 24 hours with the Clear button.';

const drawingShown = async (page: Page) => {
  await expect(page.locator('#paper')).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
};
const openDrawing = async (page: Page, id: string) => {
  await page.evaluate((h) => (location.hash = h), `#/d/${id}`);
  await drawingShown(page);
};
/** The notice lies over the top of the paper, so it is left out of screenshots; its words can still be read. */
const unobstructed = (page: Page) => page.addStyleTag({ content: '#notice, [data-testid=stats] { visibility: hidden }' });

async function newPerson(browser: Browser, info: TestInfo, nickname: string, extra: Record<string, number> = {}, fakeClock = false): Promise<Page> {
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const ctx = await browser.newContext(use);
  people.push(ctx);
  await fake.attach(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => crashes.push(e.message));
  if (fakeClock) await page.clock.install();
  const query = new URLSearchParams(
    Object.entries({ retryBaseMs: 50, retryMaxMs: 200, statusDelayMs: 150, requestTimeoutMs: 5000, liveRetryMs: 50, ...extra }).map(([k, v]) => [k, String(v)]),
  );
  await page.goto(`/?stats&${query}`);
  await page.getByLabel('Nickname').fill(nickname);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
  return page;
}

async function guest(browser: Browser, info: TestInfo, id: string, nickname: string, extra: Record<string, number> = {}, fakeClock = false) {
  const page = await newPerson(browser, info, nickname, extra, fakeClock);
  fake.join(id, fake.userByNickname(nickname));
  await openDrawing(page, id);
  await unobstructed(page);
  return page;
}

/** Ann makes "Sky"; Bob is a member of it and not its creator. Both have it open. */
async function pair(browser: Browser, info: TestInfo, extra: Record<string, number> = {}, fakeClock = false) {
  const ann = await newPerson(browser, info, 'Ann', extra, fakeClock);
  await ann.getByLabel('Name for a new drawing').fill('Sky');
  await ann.getByRole('button', { name: 'Create drawing' }).click();
  await drawingShown(ann);
  await unobstructed(ann);
  const id = fake.canvasByName('Sky').id;
  const bob = await guest(browser, info, id, 'Bob', extra);
  return { ann, bob, id, annId: fake.userByNickname('Ann'), bobId: fake.userByNickname('Bob') };
}

const RED = '#e53935';
const BLUE = '#1e88e5';
const GREEN = '#43a047';

const note = (page: Page) => page.locator('#notice-text');
const undo = (page: Page) => page.getByRole('button', { name: 'Undo' });
const clearButton = (page: Page) => page.getByRole('button', { name: 'Clear', exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Clear and restore' });
const confirmButton = (page: Page) => dialog(page).getByRole('button', { name: 'Clear the drawing' });
const restoreButton = (page: Page) => dialog(page).getByRole('button', { name: 'Restore' });
const strokeCount = async (page: Page) => Number(/strokes (\d+)/.exec((await page.getByTestId('stats').textContent())!)![1]);
const inked = async (page: Page, fx: number, fy: number) => !px(await shot(page), fx, fy).every((v) => v >= 250);
const blank = (page: Page) => expect.poll(async () => shot(page).then((s) => s.rgba.every((v) => v >= 250))).toBe(true);
const same = (a: Page, b: Page) => expect.poll(async () => maxDiff(await shot(a), await shot(b))).toBe(0);
const line = (page: Page, fy: number) => drag(page, [0.2, fy], [0.8, fy], 8);
const liveColours = (id: string) => fake.live(id).map((s) => s.colour);
const clears = () => fake.rpcCalls('draw_clear');
const saved = (id: string, n: number) => expect.poll(() => fake.live(id).length).toBe(n);
const comeOnline = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('online')));

async function openDialog(page: Page) {
  await openMore(page);
  await clearButton(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByText('Loading…')).toBeHidden();
}
async function clear(page: Page) {
  await openDialog(page);
  await confirmButton(page).click();
  await expect(dialog(page)).toBeHidden();
}
async function restore(page: Page) {
  await openDialog(page);
  await restoreButton(page).click();
  await expect(dialog(page)).toBeHidden();
}

test.describe('clearing', () => {
  test('any member clears after confirming, and declining changes nothing @core', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await pick(ann, 'Red');
    await line(ann, 0.3);
    await line(bob, 0.6);
    await saved(id, 2);
    await same(ann, bob);

    await openDialog(bob);
    await expect(dialog(bob)).toContainText('for everyone');
    await expect(dialog(bob)).toContainText('restored for 24 hours');
    await expect(restoreButton(bob)).toHaveCount(0);
    await dialog(bob).getByRole('button', { name: 'Keep the drawing' }).click();
    await expect(dialog(bob)).toBeHidden();
    await expect(moreButton(bob)).toBeFocused();
    await openDialog(bob);
    await bob.keyboard.press('Escape');
    await expect(dialog(bob)).toBeHidden();
    expect(clears()).toHaveLength(0);
    expect(fake.live(id)).toHaveLength(2);

    await clear(bob);
    for (const p of [ann, bob]) {
      await blank(p);
      await expect(note(p)).toHaveText(NOTICE);
      await expect(undo(p)).toBeDisabled();
    }
    expect(fake.live(id)).toHaveLength(0);
    expect(fake.strokes.every((s) => s.points.length > 0)).toBe(true);

    // Somebody who opens it now was not there for it, and is told nothing.
    const cat = await guest(browser, info, id, 'Cat');
    await blank(cat);
    await expect(note(cat)).toHaveText('');
    // With nothing drawn there is only the restoring.
    await openDialog(cat);
    await expect(confirmButton(cat)).toHaveCount(0);
    await expect(restoreButton(cat)).toBeVisible();
    await expect(dialog(cat)).toContainText('The drawing was cleared on');
  });

  test('an untouched drawing has nothing to clear or restore', async ({ browser }, info) => {
    const { ann } = await pair(browser, info);
    await openDialog(ann);
    await expect(dialog(ann)).toContainText('There is nothing to clear or restore.');
    await expect(confirmButton(ann)).toHaveCount(0);
    await expect(restoreButton(ann)).toHaveCount(0);
  });

  test('a line being drawn while a friend clears stays, and is saved for everyone', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await line(ann, 0.3);
    await saved(id, 1);
    await expect.poll(() => strokeCount(bob)).toBe(1);
    await pick(bob, 'Blue');
    const from = await at(bob, 0.2, 0.7);
    const to = await at(bob, 0.8, 0.7);
    await bob.mouse.move(from.x, from.y);
    await bob.mouse.down();
    await bob.mouse.move((from.x + to.x) / 2, from.y, { steps: 5 });
    await clear(ann);
    await expect(note(bob)).toHaveText(NOTICE);
    await expect.poll(() => inked(bob, 0.3, 0.3)).toBe(false);
    expect(await inked(bob, 0.35, 0.7)).toBe(true);
    await bob.mouse.move(to.x, to.y, { steps: 5 });
    await bob.mouse.up();
    await saved(id, 1);
    expect(liveColours(id)).toEqual([BLUE]);
    await same(ann, bob);
    expect(await inked(ann, 0.75, 0.7)).toBe(true);
    await expect(undo(bob)).toBeEnabled();
  });

  test('lines sent late after a clear stay, also one drawn before it', async ({ browser }, info) => {
    const { ann, bob, id, bobId } = await pair(browser, info);
    await line(ann, 0.2);
    await expect.poll(() => strokeCount(bob)).toBe(1);
    fake.cutOff(bobId);
    await pick(bob, 'Blue');
    await line(bob, 0.4);
    await clear(ann);
    await pick(bob, 'Green');
    await line(bob, 0.6);
    fake.restore(bobId);
    await comeOnline(bob);
    await expect.poll(() => liveColours(id)).toEqual([BLUE, GREEN]);
    await expect.poll(() => strokeCount(bob)).toBe(2);
    await same(ann, bob);
    expect(await inked(ann, 0.5, 0.2)).toBe(false);
    expect(await inked(ann, 0.5, 0.4)).toBe(true);
    await expect(note(bob)).toHaveText(NOTICE);
    // Both are still Bob's to take back.
    await undo(bob).click();
    await undo(bob).click();
    await expect(undo(bob)).toBeDisabled();
  });

  test('a save still on its way when Clear is pressed is waited for, and cleared with the rest', async ({ browser }, info) => {
    const { ann, id } = await pair(browser, info);
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'delay', ms: 1500 }, 1);
    await line(ann, 0.5);
    await openDialog(ann);
    await confirmButton(ann).click();
    // A second tap does nothing while the first is at work.
    await expect(confirmButton(ann)).toBeDisabled();
    await confirmButton(ann).click({ force: true });
    await expect(dialog(ann)).toBeHidden();
    expect(clears()).toHaveLength(1);
    await blank(ann);
    expect(fake.strokes).toHaveLength(1);
    expect(fake.live(id)).toHaveLength(0);
  });

  test('with a line that will not save, nothing is cleared, and closing the dialog gives the clear up', async ({ browser }, info) => {
    const { ann, bob, id, annId } = await pair(browser, info, { clearWaitMs: 1000 });
    await line(bob, 0.3);
    await expect.poll(() => strokeCount(ann)).toBe(1);
    const stuck = fake.inject((r) => r.path === 'rpc/draw_save_stroke' && r.user === annId, { kind: 'abort' });
    await line(ann, 0.6);
    await openDialog(ann);
    await confirmButton(ann).click();
    await expect(dialog(ann)).toContainText('last lines are still being saved');
    expect(clears()).toHaveLength(0);
    // Pressed again, then given up before the wait is over, with the line free to be saved.
    await confirmButton(ann).click();
    await dialog(ann).getByRole('button', { name: 'Keep the drawing' }).click();
    stuck.clear();
    await saved(id, 2);
    await ann.waitForTimeout(400);
    expect(clears()).toHaveLength(0);
  });

  test('a replay under way ends when the drawing is cleared', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info, { replayMaxTotalMs: 15000, replayMaxGapMs: 8000 });
    // Drawn far apart in time, so the replay is still going when the clear arrives.
    await drag(ann, [0.2, 0.3], [0.8, 0.3], 40, 50);
    await drag(ann, [0.2, 0.6], [0.8, 0.6], 40, 50);
    await saved(id, 2);
    await expect.poll(() => strokeCount(bob)).toBe(2);
    await openDialog(bob);
    await pressReplay(ann);
    await expect(ann.getByRole('button', { name: 'Skip' })).toBeVisible();
    await confirmButton(bob).click();
    await expect(note(ann)).toHaveText(NOTICE);
    await expect(ann.getByRole('button', { name: 'Skip' })).toHaveCount(0, { timeout: 500 });
    await blank(ann);
  });

  test('two people clearing at once leave one clear, the one worth restoring', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await line(ann, 0.3);
    await line(bob, 0.5);
    await saved(id, 2);
    await expect.poll(() => strokeCount(ann)).toBe(2);
    await expect.poll(() => strokeCount(bob)).toBe(2);
    await openDialog(bob);
    // Bob does not hear of Ann's clear, or of the line she draws after it.
    fake.muted = true;
    await clear(ann);
    await blank(ann);
    await pick(ann, 'Red');
    await line(ann, 0.7);
    await saved(id, 1);
    fake.muted = false;
    await confirmButton(bob).click();
    await expect(dialog(bob)).toBeHidden();
    expect(clears()).toHaveLength(2);
    // Bob's clear changed nothing, and it showed him Ann's.
    expect(liveColours(id)).toEqual([RED]);
    await expect.poll(() => strokeCount(bob)).toBe(1);
    await expect(note(bob)).toHaveText(NOTICE);
    await restore(bob);
    await saved(id, 3);
    await same(ann, bob);
  });

  test('clearing needs a connection, and is never tried again by itself', async ({ browser }, info) => {
    const { ann, id } = await pair(browser, info);
    await line(ann, 0.5);
    await saved(id, 1);
    const down = fake.inject(fake.rpc('draw_clear'), { kind: 'abort' });
    await openDialog(ann);
    await confirmButton(ann).click();
    await expect(dialog(ann)).toContainText('The test server is not answering');
    down.clear();
    // Long enough for any retry the page might make, and for the connection to be seen again.
    await comeOnline(ann);
    await ann.waitForTimeout(800);
    expect(clears()).toHaveLength(1);
    expect(fake.live(id)).toHaveLength(1);
    await dialog(ann).getByRole('button', { name: 'Try again' }).click();
    await confirmButton(ann).click();
    await expect(dialog(ann)).toBeHidden();
    await saved(id, 0);

    // Nor can the dialog say what there is to do without the server.
    fake.inject((r) => r.path === 'rest/draw_canvases', { kind: 'abort' });
    await openDialog(ann);
    await expect(dialog(ann).getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(confirmButton(ann)).toHaveCount(0);
    await expect(restoreButton(ann)).toHaveCount(0);
  });

  test('leaving the drawing closes the dialog', async ({ browser }, info) => {
    const { ann } = await pair(browser, info);
    await openDialog(ann);
    await ann.evaluate(() => (location.hash = ''));
    await expect(ann.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
    await expect(dialog(ann)).toBeHidden();
    await ann.getByRole('button', { name: 'Change nickname' }).click();
    await expect(ann.getByRole('heading', { name: 'Change nickname' })).toBeVisible();
  });

  test('the canvas on its own has no Clear button', async ({ page }) => {
    await page.goto('/?local');
    await expect(undo(page)).toBeVisible();
    await openMore(page);
    await expect(clearButton(page)).toHaveCount(0);
  });

  test('the toolbar fits narrow phones with targets no smaller', async ({ browser }, info) => {
    const { ann } = await pair(browser, info);
    for (const width of [320, 390]) {
      await ann.setViewportSize({ width, height: 700 });
      await expect.poll(async () => (await paperBox(ann)).width).toBeLessThanOrEqual(width - 16);
      const boxes = await ann.locator('#toolbar button:visible').evaluateAll((all) => all.map((b) => b.getBoundingClientRect().toJSON()));
      for (const b of boxes) {
        expect(b.width).toBeGreaterThanOrEqual(44);
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.left).toBeGreaterThanOrEqual(0);
        expect(b.right).toBeLessThanOrEqual(width);
        expect(b.bottom).toBeLessThanOrEqual(700);
      }
      // Changing the tool does not move the paper.
      const before = await paperBox(ann);
      await pick(ann, 'Eraser');
      expect(await paperBox(ann)).toEqual(before);
      await pick(ann, 'Pen');
      await ann.screenshot({ path: info.outputPath(`toolbar-${width}.png`) });
      await openDialog(ann);
      await ann.screenshot({ path: info.outputPath(`dialog-${width}.png`) });
      await ann.keyboard.press('Escape');
    }
    // At 390 the tools, actions and sizes still share one line.
    const tops = await ann.locator('#toolbar .row button:visible').evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(1);
  });
});

test.describe('restoring', () => {
  test('strokes return to their place, under what was drawn since, the same everywhere', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await pick(ann, 'Red');
    await pick(ann, 'Large pen');
    await drag(ann, [0.1, 0.4], [0.9, 0.4], 8);
    await saved(id, 1);
    await pick(bob, 'Blue');
    await pick(bob, 'Large pen');
    await drag(bob, [0.3, 0.1], [0.3, 0.9], 8);
    await saved(id, 2);
    await clear(bob);
    await blank(ann);
    await pick(ann, 'Green');
    await drag(ann, [0.7, 0.1], [0.7, 0.9], 8);
    await saved(id, 1);
    await expect.poll(() => strokeCount(bob)).toBe(1);
    await bob.locator('#notice-close').evaluate((b: HTMLElement) => b.click());
    await expect(note(bob)).toHaveText('');

    await restore(bob);
    await expect.poll(() => strokeCount(ann)).toBe(3);
    await expect.poll(() => strokeCount(bob)).toBe(3);
    await same(ann, bob);
    expect(liveColours(id)).toEqual([RED, BLUE, GREEN]);
    const picture = await shot(ann);
    // Blue over red as before, and green, drawn since, over the restored red.
    expect(px(picture, 0.3, 0.4)[2]).toBeGreaterThan(180);
    expect(px(picture, 0.7, 0.4)[1]).toBeGreaterThan(120);
    expect(px(picture, 0.7, 0.4)[0]).toBeLessThan(120);
    // A restore is not announced to anybody, and nothing is replayed.
    await expect(note(bob)).toHaveText('');
    await openMore(ann);
    await expect(ann.getByRole('button', { name: 'Replay' })).toBeVisible();
    await ann.reload();
    await drawingShown(ann);
    await unobstructed(ann);
    await same(ann, bob);
    expect(maxDiff(picture, await shot(ann))).toBe(0);
  });

  test('over a thousand strokes are cleared and restored', async ({ browser }, info) => {
    const { ann, bob, id, annId } = await pair(browser, info);
    await line(ann, 0.9);
    await saved(id, 1);
    fake.muted = true;
    for (let i = 0; i < 1001; i++) {
      const x = 500 + (i % 50) * 150;
      const y = 500 + Math.floor(i / 50) * 200;
      fake.insertStroke(id, annId, { points: [x, y, 0, x + 60, y, 10] });
    }
    fake.muted = false;
    fake.announceRaw(id, { revision: fake.canvases.get(id)!.revision });
    await expect.poll(() => strokeCount(ann)).toBe(1002);
    await expect.poll(() => strokeCount(bob)).toBe(1002);
    await clear(bob);
    // Too many rows to fetch as changes, so the drawing is read again, and the clear is still told.
    for (const p of [ann, bob]) {
      await expect.poll(() => strokeCount(p)).toBe(0);
      await expect(note(p)).toHaveText(NOTICE);
    }
    await expect(undo(ann)).toBeDisabled();
    await restore(bob);
    await expect.poll(() => strokeCount(ann)).toBe(1002);
    await expect.poll(() => strokeCount(bob)).toBe(1002);
    await expect(undo(ann)).toBeEnabled();
    await same(ann, bob);
  });

  test('a restore is refused after 24 hours or once done, also from a dialog opened before', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await line(ann, 0.5);
    await saved(id, 1);
    await clear(ann);
    await openDialog(ann);
    await openDialog(bob);
    await restoreButton(ann).click();
    await saved(id, 1);
    await restoreButton(bob).click();
    await expect(dialog(bob)).toContainText('already been restored, or it was cleared over 24 hours ago');
    await expect(restoreButton(bob)).toHaveCount(0);
    await bob.keyboard.press('Escape');

    await expect.poll(() => strokeCount(bob)).toBe(1);
    await clear(bob);
    fake.ageClears(DAY - 60000);
    await openDialog(ann);
    await expect(restoreButton(ann)).toBeVisible();
    fake.ageClears(2 * 60000);
    await restoreButton(ann).click();
    await expect(dialog(ann)).toContainText('already been restored, or it was cleared over 24 hours ago');
    await expect(restoreButton(ann)).toHaveCount(0);
    expect(fake.live(id)).toHaveLength(0);
    await ann.keyboard.press('Escape');
    await openDialog(ann);
    await expect(dialog(ann)).toContainText('There is nothing to clear or restore.');
  });

  test('restored lines of your own can be undone again, latest first', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await line(ann, 0.2);
    await line(ann, 0.4);
    await saved(id, 2);
    await line(bob, 0.6);
    await saved(id, 3);
    await clear(bob);
    await expect(undo(ann)).toBeDisabled();
    await line(ann, 0.8);
    await saved(id, 1);
    await restore(bob);
    await expect.poll(() => strokeCount(ann)).toBe(4);
    for (const [fy, left] of [[0.8, 3], [0.4, 2], [0.2, 1]] as const) {
      expect(await inked(ann, 0.5, fy)).toBe(true);
      await undo(ann).click();
      await expect.poll(() => inked(ann, 0.5, fy)).toBe(false);
      await saved(id, left);
    }
    // Bob's line is left, and is not Ann's to take back.
    await expect(undo(ann)).toBeDisabled();
    expect(await inked(ann, 0.5, 0.6)).toBe(true);
  });

  test('a page opened after the clear gets its own lines back in the undo list', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await line(ann, 0.3);
    await saved(id, 1);
    await line(bob, 0.6);
    await saved(id, 2);
    await clear(bob);
    await ann.reload();
    await drawingShown(ann);
    await unobstructed(ann);
    await expect(undo(ann)).toBeDisabled();
    await restore(ann);
    await expect(undo(ann)).toBeEnabled();
    await undo(ann).click();
    await expect.poll(() => liveColours(id).length).toBe(1);
    await expect(undo(ann)).toBeDisabled();
    expect(await inked(ann, 0.5, 0.3)).toBe(false);
    expect(await inked(ann, 0.5, 0.6)).toBe(true);
  });

  test('a line undone before the clear, or while it could not reach the server, does not return', async ({ browser }, info) => {
    const { ann, bob, id, annId } = await pair(browser, info);
    await line(ann, 0.2);
    await line(ann, 0.4);
    await line(ann, 0.6);
    await saved(id, 3);
    await undo(ann).click();
    await saved(id, 2);
    const stuck = fake.inject((r) => r.path === 'rpc/draw_undo_line' && r.user === annId, { kind: 'abort' });
    await undo(ann).click();
    await expect.poll(() => strokeCount(bob)).toBe(2);
    await clear(bob);
    await expect(undo(ann)).toBeDisabled();
    // The queued undo still arrives, for a line that is cleared by now.
    stuck.clear();
    await expect.poll(() => fake.strokes.filter((s) => s.points.length === 0).length).toBe(2);
    await restore(bob);
    await saved(id, 1);
    await expect.poll(() => strokeCount(ann)).toBe(1);
    expect(await inked(ann, 0.5, 0.2)).toBe(true);
    expect(await inked(ann, 0.5, 0.4)).toBe(false);
    await same(ann, bob);
  });
});

test.describe('a line sent again after it was cleared', () => {
  // Far apart, so the line is only sent again when the test says so.
  const slow = { retryBaseMs: 60000, retryMaxMs: 60000 };

  for (const first of ['the catch-up', 'the answer to the save']) {
    test(`leaves the canvas when ${first} comes first, and returns with a restore`, async ({ browser }, info) => {
      const { ann, bob, id, annId } = await pair(browser, info, slow);
      fake.inject((r) => r.path === 'rpc/draw_save_stroke' && r.user === annId, { kind: 'lose' }, 1);
      await line(ann, 0.5);
      await expect.poll(() => strokeCount(bob)).toBe(1);
      fake.muted = first !== 'the catch-up';
      await clear(bob);
      if (first === 'the catch-up') await blank(ann);
      else expect(await inked(ann, 0.5, 0.5)).toBe(true);
      await comeOnline(ann);
      await expect.poll(() => fake.rpcCalls('draw_save_stroke').length).toBe(2);
      await blank(ann);
      await expect.poll(() => strokeCount(ann)).toBe(0);
      await expect(undo(ann)).toBeDisabled();
      expect(fake.strokes).toHaveLength(1);
      fake.muted = false;
      await restore(bob);
      await expect.poll(() => inked(ann, 0.5, 0.5)).toBe(true);
      await expect(undo(ann)).toBeEnabled();
      await same(ann, bob);
    });
  }

  for (const when of ['before', 'after'] as const) {
    test(`is not left on a reopened drawing, answered ${when} the drawing has been read`, async ({ browser }, info) => {
      const { ann, bob, id, annId } = await pair(browser, info, slow);
      fake.inject((r) => r.path === 'rpc/draw_save_stroke' && r.user === annId, { kind: 'lose' }, 1);
      await line(ann, 0.5);
      await expect.poll(() => strokeCount(bob)).toBe(1);
      await clear(bob);
      await blank(ann);
      // The page is closed with the line still unsent, and opened again.
      const late =
        when === 'after'
          ? fake.inject((r) => r.path === 'rpc/draw_save_stroke' && r.user === annId, { kind: 'delay', ms: 2000 }, 1)
          : fake.inject((r) => r.path === 'rest/draw_strokes' && r.user === annId, { kind: 'delay', ms: 1500 }, 1);
      await ann.reload();
      await drawingShown(ann);
      await unobstructed(ann);
      expect(late.hits).toBe(1);
      await expect.poll(() => fake.rpcCalls('draw_save_stroke').length).toBe(2);
      await blank(ann);
      await expect.poll(() => strokeCount(ann)).toBe(0);
      await expect(undo(ann)).toBeDisabled();
      expect(fake.live(id)).toHaveLength(0);
    });
  }
});

test.describe('a phone that was away', () => {
  /** Bob takes a line back and the server, days later, forgets that it was ever there. */
  async function forgotten(browser: Browser, info: TestInfo, cutOff: boolean) {
    const t = await pair(browser, info, {}, true);
    await line(t.bob, 0.3);
    await saved(t.id, 1);
    await expect.poll(() => strokeCount(t.ann)).toBe(1);
    if (cutOff) fake.cutOff(t.annId);
    else fake.muted = true;
    await undo(t.bob).click();
    await saved(t.id, 0);
    fake.ageClears(8 * DAY);
    fake.cleanUp();
    expect(fake.strokes).toHaveLength(0);
    fake.muted = false;
    return t;
  }
  const wholeReads = (user: string) => fake.calls.filter((c) => c.path === 'rest/draw_strokes' && c.user === user && c.query.get('position') === 'gt.-1').length;

  test('for over 7 days reads the whole drawing again on reconnecting', async ({ browser }, info) => {
    const { ann, bob, annId } = await forgotten(browser, info, true);
    const before = wholeReads(annId);
    await ann.clock.setSystemTime(Date.now() + 7 * DAY);
    fake.restore(annId);
    await blank(ann);
    expect(wholeReads(annId)).toBeGreaterThan(before);
    await same(ann, bob);
  });

  test('reads it all again when an announcement comes before any check', async ({ browser }, info) => {
    const { ann, bob, annId } = await forgotten(browser, info, false);
    const before = wholeReads(annId);
    await ann.clock.setSystemTime(Date.now() + 7 * DAY);
    expect(await strokeCount(ann)).toBe(1);
    await line(bob, 0.7);
    await expect.poll(() => wholeReads(annId)).toBeGreaterThan(before);
    await expect.poll(() => inked(ann, 0.5, 0.3)).toBe(false);
    await same(ann, bob);
  });

  test('reads it all again when a check sent before it slept is answered after', async ({ browser }, info) => {
    const { ann, bob, annId } = await forgotten(browser, info, false);
    const before = wholeReads(annId);
    const slow = fake.inject((r) => r.path === 'rest/draw_canvases' && r.user === annId, { kind: 'delay', ms: 1500 }, 1);
    await comeOnline(ann);
    await expect.poll(() => slow.hits).toBe(1);
    await ann.clock.setSystemTime(Date.now() + 7 * DAY);
    await expect.poll(() => wholeReads(annId)).toBeGreaterThan(before);
    await expect.poll(() => inked(ann, 0.5, 0.3)).toBe(false);
    await same(ann, bob);
  });

  test('for five days only fetches what changed', async ({ browser }, info) => {
    const { ann, bob, id, annId } = await pair(browser, info, {}, true);
    const before = wholeReads(annId);
    await ann.clock.setSystemTime(Date.now() + 5 * DAY);
    await line(bob, 0.7);
    await saved(id, 1);
    await expect.poll(() => strokeCount(ann)).toBe(1);
    expect(wholeReads(annId)).toBe(before);
  });
});

test.describe('erasing', () => {
  test("rubs out somebody else's line for both, and a line saved after it stays whole", async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info);
    await pick(ann, 'Red');
    await drag(ann, [0.1, 0.5], [0.9, 0.5], 8);
    await saved(id, 1);
    await expect.poll(() => strokeCount(bob)).toBe(1);
    await pick(bob, 'Eraser');
    await pick(bob, 'Large eraser');
    await drag(bob, [0.5, 0.2], [0.5, 0.8], 8);
    await saved(id, 2);
    for (const p of [ann, bob]) {
      await expect.poll(() => inked(p, 0.5, 0.5)).toBe(false);
      expect(await inked(p, 0.2, 0.5)).toBe(true);
    }
    await pick(ann, 'Blue');
    await drag(ann, [0.2, 0.3], [0.8, 0.7], 8);
    await saved(id, 3);
    for (const p of [ann, bob]) await expect.poll(() => inked(p, 0.5, 0.5)).toBe(true);
    await same(ann, bob);
  });
});
