import { randomUUID } from 'node:crypto';
import { test, expect as baseExpect, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { FakeSupabase } from './fake-supabase';
import { at, colourButton, drag, inkBox, moreButton, openMore, openTray, paperBox, pick, replayButton, shot } from './helpers';

const expect = baseExpect.configure({ timeout: 15000 });
test.describe.configure({ timeout: 60000 });

let fake: FakeSupabase;
let crashes: string[];
let people: BrowserContext[] = [];
test.beforeEach(async ({ context, page }) => {
  fake = new FakeSupabase();
  fake.approveNewPeople = true;
  await fake.attach(context);
  crashes = [];
  page.on('pageerror', (e) => crashes.push(e.message));
});
test.afterEach(async () => {
  await Promise.all(people.splice(0).map((c) => c.close()));
  expect(crashes).toEqual([]);
});

const tray = (page: Page) => page.locator('#tray');
const peek = (page: Page) => page.locator('#peek');
const pals = (page: Page) => page.locator('#peek .pal');
const panel = (page: Page, name: 'People' | 'Clear and restore') => page.getByRole('dialog', { name });
/** Waits for whatever is moving, so that things are measured where they come to rest. */
const settled = (page: Page) => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
/** Movements that have not finished. */
const moving = (page: Page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState !== 'finished').length);

async function enter(page: Page, nickname: string, extra: Record<string, number> = {}) {
  const query = new URLSearchParams(Object.entries({ retryBaseMs: 50, retryMaxMs: 200, liveRetryMs: 50, ...extra }).map(([k, v]) => [k, String(v)]));
  await page.goto(`/?${query}`);
  await page.getByLabel('Nickname').fill(nickname);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
}
const drawingShown = async (page: Page) => {
  await expect(page.locator('#paper')).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
};
async function create(page: Page, name = 'Sky'): Promise<string> {
  await page.getByLabel('Name for a new drawing').fill(name);
  await page.getByRole('button', { name: 'Create drawing' }).click();
  await drawingShown(page);
  return fake.canvasByName(name).id;
}
async function newPerson(browser: Browser, info: TestInfo): Promise<Page> {
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const ctx = await browser.newContext(use);
  people.push(ctx);
  await fake.attach(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => crashes.push(e.message));
  return page;
}
async function guest(browser: Browser, info: TestInfo, id: string, nickname: string, extra: Record<string, number> = {}): Promise<Page> {
  const page = await newPerson(browser, info);
  await enter(page, nickname, extra);
  fake.join(id, fake.userByNickname(nickname));
  await page.evaluate((h) => (location.hash = h), `#/d/${id}`);
  await drawingShown(page);
  return page;
}
/** A member with no browser of their own, who is shown as here. */
function ghost(id: string, nickname: string, user: string = randomUUID()): string {
  fake.profiles.set(user, { id: user, nickname, created_at: new Date().toISOString() });
  fake.join(id, user);
  fake.spoofPresence(id, user);
  return user;
}

/** Presses the pen down on the paper and moves it a little, leaving it down. */
async function penDown(page: Page, fy = 0.3) {
  const a = await at(page, 0.2, fy);
  const b = await at(page, 0.5, fy);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
}

test.describe('the tray and "more"', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?local');
  });

  test('colour and size share a tray that stays open, and the line that closes it counts', async ({ page }) => {
    await expect(tray(page)).toBeHidden();
    await openTray(page);
    await page.getByRole('radio', { name: 'Red', exact: true }).click();
    await page.getByRole('radio', { name: 'Large pen', exact: true }).click();
    await expect(tray(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Colour: Red' })).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('button', { name: 'Size: Large' })).toBeVisible();
    await drag(page, [0.2, 0.2], [0.8, 0.2]);
    await expect(tray(page)).toBeHidden();
    await expect(colourButton(page)).toHaveAttribute('aria-expanded', 'false');
    expect(inkBox(await shot(page))).not.toBeNull();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
  });

  test('tapping elsewhere closes it, and so does its button', async ({ page }) => {
    await openTray(page);
    await page.mouse.click(4, 4);
    await expect(tray(page)).toBeHidden();
    await openTray(page);
    await colourButton(page).click();
    await expect(tray(page)).toBeHidden();
    // The other button points at the other part and leaves the tray open.
    await openTray(page);
    await page.getByRole('button', { name: 'Size: Medium' }).click();
    await expect(tray(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Size: Medium' })).toHaveAttribute('aria-expanded', 'true');
  });

  test('a keyboard is taken into the tray and "more", and Escape brings it back', async ({ page }) => {
    await colourButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('radio', { name: 'Black', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(tray(page)).toBeHidden();
    await expect(colourButton(page)).toBeFocused();
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await moreButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(replayButton(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(tray(page)).toBeHidden();
    await expect(moreButton(page)).toBeFocused();
  });

  test('Replay waits behind "more", and Skip stays in view while it plays, also with a tray open', async ({ page }) => {
    await expect(replayButton(page)).toBeHidden();
    await drag(page, [0.2, 0.5], [0.8, 0.5], 60, 30);
    await openMore(page);
    await page.getByRole('button', { name: 'Replay' }).click();
    await expect(tray(page)).toBeHidden();
    const skip = page.getByRole('button', { name: 'Skip' });
    await expect(skip).toBeVisible();
    await expect(skip).toHaveText('Skip');
    await openTray(page);
    await expect(skip).toBeVisible();
    const s = (await skip.boundingBox())!;
    const t = (await tray(page).boundingBox())!;
    expect(s.y + s.height).toBeLessThanOrEqual(t.y + 0.5);
    await skip.click();
    await expect(page.getByRole('button', { name: 'Skip' })).toHaveCount(0);
    await expect(replayButton(page)).toHaveAttribute('aria-label', 'Replay');
  });
});

test.describe('panels', () => {
  async function pullDown(page: Page, name: 'People' | 'Clear and restore', by: number) {
    await settled(page);
    const head = (await panel(page, name).locator('.head').boundingBox())!;
    await page.mouse.move(head.x + 40, head.y + 20);
    await page.mouse.down();
    await page.mouse.move(head.x + 40, head.y + 20 + by, { steps: 6 });
    await page.mouse.up();
  }

  test('People closes by its X, Escape, a tap outside and a pull down, and focus returns', async ({ page }) => {
    await enter(page, 'Ann');
    await create(page);
    const button = page.getByRole('button', { name: 'People' });
    const ways: Array<() => Promise<unknown>> = [
      () => panel(page, 'People').getByRole('button', { name: 'Close' }).click(),
      () => page.keyboard.press('Escape'),
      () => page.mouse.click(5, 5),
      () => pullDown(page, 'People', 150),
    ];
    for (const close of ways) {
      await button.click();
      await expect(panel(page, 'People').locator('.people li')).toHaveCount(1);
      await close();
      await expect(panel(page, 'People')).toBeHidden();
      await expect(button).toBeFocused();
    }
    // A short pull springs back.
    await button.click();
    await expect(panel(page, 'People').locator('.people li')).toHaveCount(1);
    await pullDown(page, 'People', 30);
    await expect(panel(page, 'People')).toBeVisible();
  });

  test('clearing closes by Escape, a tap outside and a pull down', async ({ page }) => {
    await enter(page, 'Ann');
    await create(page);
    const ways: Array<() => Promise<unknown>> = [
      () => page.keyboard.press('Escape'),
      () => page.mouse.click(5, 5),
      () => pullDown(page, 'Clear and restore', 200),
    ];
    for (const close of ways) {
      await openMore(page);
      await page.getByRole('button', { name: 'Clear', exact: true }).click();
      await expect(panel(page, 'Clear and restore').getByText('There is nothing to clear or restore.')).toBeVisible();
        await close();
      await expect(panel(page, 'Clear and restore')).toBeHidden();
      await expect(moreButton(page)).toBeFocused();
    }
  });
});

test.describe('movement', () => {
  test('nothing moves with reduced motion on', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await enter(page, 'Ann');
    const id = await create(page);
    expect(await moving(page)).toBe(0);
    await openTray(page);
    expect(await moving(page)).toBe(0);
    await page.getByRole('radio', { name: 'Red', exact: true }).click();
    await page.getByRole('radio', { name: 'Large pen', exact: true }).click();
    expect(await moving(page)).toBe(0);
    await openMore(page);
    expect(await moving(page)).toBe(0);
    await page.keyboard.press('Escape');
    await page.getByRole('radio', { name: 'Eraser', exact: true }).click();
    await page.getByRole('radio', { name: 'Pen', exact: true }).click();
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await page.getByRole('button', { name: 'Undo' }).click();
    expect(await moving(page)).toBe(0);
    await page.getByRole('button', { name: 'People' }).click();
    expect(await moving(page)).toBe(0);
    await page.keyboard.press('Escape');
    expect(await moving(page)).toBe(0);
    ghost(id, 'Bob');
    await expect(pals(page)).toHaveCount(1);
    expect(await moving(page)).toBe(0);
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page.getByRole('button', { name: /Sky/ })).toBeVisible();
    expect(await moving(page)).toBe(0);
  });

  test('a line can be started while something moves, which ends it, and nothing moves until it is lifted', async ({ page }) => {
    await enter(page, 'Ann');
    const id = await create(page);
    await openTray(page);
    await page.getByRole('radio', { name: 'Red', exact: true }).click();
    // Started in the same moment as a long movement, so that it is surely still under way.
    await page.evaluate(() => void document.getElementById('toolbar')!.animate([{ translate: '0 4px' }, {}], 60_000));
    expect(await moving(page)).toBeGreaterThan(0);
    await penDown(page);
    expect(await moving(page)).toBe(0);
    await expect(tray(page)).toBeHidden();
    ghost(id, 'Bob');
    await expect(pals(page)).toHaveCount(1);
    expect(await moving(page)).toBe(0);
    await page.mouse.up();
    expect(inkBox(await shot(page))).not.toBeNull();
    await openTray(page);
    await colourButton(page).click();
    await expect(tray(page)).toBeHidden();
  });
});

test.describe('friends who are here', () => {
  test('one arrives, draws, stops and leaves', async ({ browser }, info) => {
    const ann = await newPerson(browser, info);
    await enter(ann, 'Ann');
    const id = await create(ann);
    await expect(peek(ann)).toBeHidden();
    const paper = await paperBox(ann);
    const bob = await guest(browser, info, id, 'Bob');
    await expect(pals(ann)).toHaveCount(1);
    await expect(peek(ann)).toHaveAccessibleName('Bob is here. See everyone');
    await expect(ann.locator('#here')).toHaveText('Bob is here');
    await expect(ann.locator('#here')).toHaveClass('sr');
    const tag = ann.locator('#peek .nametag');
    await expect(tag).toHaveText('Bob');
    await expect(tag).toHaveCSS('opacity', '1');
    // The name shows only for a moment.
    await expect(tag).toHaveCSS('opacity', '0');
    expect(await paperBox(ann)).toEqual(paper);

    await penDown(bob);
    await expect(pals(ann)).toHaveClass(/busy/);
    await expect(tag).toHaveCSS('opacity', '1');
    await expect(peek(ann)).toHaveAccessibleName('Bob is here. Bob is drawing. See everyone');
    await bob.mouse.up();
    await expect(pals(ann)).not.toHaveClass(/busy/);
    await expect(peek(ann)).toHaveAccessibleName('Bob is here. See everyone');

    await peek(ann).click();
    await expect(panel(ann, 'People').locator('.people li')).toHaveCount(2);
    await ann.keyboard.press('Escape');
    await expect(peek(ann)).toBeFocused();

    await bob.getByRole('button', { name: 'Back' }).click();
    await expect(peek(ann)).toBeHidden();
    await expect(pals(ann)).toHaveCount(0);
  });

  test('somebody who goes quiet in the middle of a line does not stay drawing', async ({ browser }, info) => {
    const ann = await newPerson(browser, info);
    await enter(ann, 'Ann', { abandonedMs: 2500 });
    const id = await create(ann);
    const bob = await guest(browser, info, id, 'Bob');
    await expect(pals(ann)).toHaveCount(1);
    // The finger stays down and still, so nothing more is sent.
    await penDown(bob);
    await expect(pals(ann)).toHaveClass(/busy/);
    await expect(pals(ann)).not.toHaveClass(/busy/);
    await expect(pals(ann)).toHaveCount(1);
  });

  test('somebody whose page closes in the middle of a line is gone, and nobody else takes over the drawing', async ({ browser }, info) => {
    const ann = await newPerson(browser, info);
    await enter(ann, 'Ann');
    const id = await create(ann);
    const bob = await guest(browser, info, id, 'Bob');
    ghost(id, 'Cat');
    await expect(pals(ann)).toHaveCount(2);
    await penDown(bob);
    // A message does not say who sent it, so with two here nobody is named.
    await expect(ann.locator('#peek .someone')).toBeVisible();
    await expect(ann.locator('#peek .pal.busy')).toHaveCount(0);
    await bob.context().close();
    await expect(pals(ann)).toHaveCount(1);
    await expect(ann.locator('#peek .someone')).toHaveCount(0);
    await expect(ann.locator('#peek .pal.busy')).toHaveCount(0);
  });

  test('a friend who arrives while the member list is being read is shown too', async ({ page }) => {
    await enter(page, 'Ann');
    const id = await create(page);
    // The list for Bob is read before Cat joins, and is still on its way when Cat arrives.
    const slow = fake.inject((r) => r.path === 'rest/draw_profiles', { kind: 'delay', ms: 1500 }, 1);
    ghost(id, 'Bob');
    await expect.poll(() => slow.hits).toBe(1);
    ghost(id, 'Cat');
    await expect(pals(page)).toHaveCount(2);
  });

  test('three at most, then a number; the same look for the same person on every phone and in People', async ({ browser }, info) => {
    const ann = await newPerson(browser, info);
    await enter(ann, 'Ann');
    const id = await create(ann);
    const bob = await guest(browser, info, id, 'Bob');
    const nasty = '<img src=x onerror="window.pwned=1">';
    const friends = [ghost(id, nasty, '11111111-1111-4111-8111-111111111111'), ghost(id, 'आरव', '22222222-2222-4222-8222-222222222222')];
    await expect(pals(ann)).toHaveCount(3);
    await expect(ann.locator('#peek .rest')).toHaveCount(0);
    ghost(id, 'Dee', '33333333-3333-4333-8333-333333333333');
    await expect(ann.locator('#peek .rest')).toHaveText('+1');
    await expect(pals(ann)).toHaveCount(3);
    await expect(ann.locator('#peek .nametag').nth(1)).toHaveText(nasty);
    await expect(ann.locator('#peek .nametag').nth(2)).toHaveText('आरव');
    await expect(ann.locator('#peek img')).toHaveCount(0);
    expect(await ann.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();

    const looks = (page: Page, where: string) => page.locator(where).evaluateAll((all) => Object.fromEntries(all.map((e) => [(e.closest('[data-id]') as HTMLElement).dataset.id, (e as HTMLElement).dataset.look])));
    const onAnn = await looks(ann, '#peek .pal');
    await expect(pals(bob)).toHaveCount(3);
    const onBob = await looks(bob, '#peek .pal');
    for (const user of friends) expect(onBob[user]).toBe(onAnn[user]);
    await peek(ann).click();
    await expect(panel(ann, 'People').locator('.people li')).toHaveCount(5);
    const inPanel = await looks(ann, '.people .pal');
    for (const [user, look] of Object.entries(onAnn)) expect(inPanel[user!]).toBe(look);
    // Everybody has a colour of their own.
    expect(new Set(Object.values(inPanel).map((look) => look!.split('-')[0])).size).toBe(5);
    // Members who are not here are faded.
    await ann.keyboard.press('Escape');
    await bob.getByRole('button', { name: 'Back' }).click();
    await peek(ann).click();
    const row = panel(ann, 'People').locator('.people li').filter({ hasText: 'Bob' });
    await expect(row).toHaveClass(/off/);
  });
});

for (const [w, h] of [[320, 568], [780, 360]]) {
  test(`everything fits a ${w} x ${h} screen, with friends and the tray, and targets of 44px`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await enter(page, 'Ann');
    const id = await create(page);
    for (const name of ['Bob', 'Cat', 'Dee', 'Eve']) ghost(id, name);
    await expect(pals(page)).toHaveCount(3);
    const paper = await paperBox(page);
    expect(Math.abs(paper.width - paper.height)).toBeLessThan(1);
    expect(paper.width).toBeGreaterThanOrEqual(Math.min(w, h) - 24);

    const check = async (overPaper: boolean, scrolls = false) => {
      // What has just opened is measured at its own size.
      await settled(page);
      for (const b of await page.locator('button:visible').all()) {
        const box = (await b.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(w);
        if (!scrolls) expect(box.y + box.height).toBeLessThanOrEqual(h);
        if (!overPaper) continue;
        const overlap = box.x < paper.x + paper.width && box.x + box.width > paper.x && box.y < paper.y + paper.height && box.y + box.height > paper.y;
        expect(overlap).toBe(false);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(w);
    };
    await check(true);
    if (w < h) {
      const tops = await page.locator('.row button').evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top));
      expect(new Set(tops).size).toBe(1);
    }
    // The tray may lie over the paper.
    await openTray(page);
    await check(false);
    await pick(page, 'Eraser');
    await openMore(page);
    await check(false);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page.getByRole('button', { name: /Sky/ })).toBeVisible();
    // The list scrolls, so only its width has to fit.
    await check(false, true);
    await page.getByRole('button', { name: /Sky/ }).click();
    await drawingShown(page);
  });
}

// `least` is the part of the window's shorter side that the paper takes at the least.
for (const [w, h, least] of [[1920, 1080, 0.95], [1440, 900, 0.95], [1280, 640, 0.95], [1024, 768, 0.95], [900, 800, 0.75], [768, 1024, 0.95]]) {
  test(`the paper uses the room of a ${w} x ${h} window, with the controls beside it and panels in the middle`, async ({ page, isMobile }) => {
    test.skip(!!isMobile, 'a computer or a tablet');
    await page.setViewportSize({ width: w, height: h });
    await enter(page, 'Ann');
    const id = await create(page);
    for (const name of ['Bob', 'Cat', 'Dee', 'Eve']) ghost(id, name);
    await expect(pals(page)).toHaveCount(3);
    await settled(page);
    const paper = await paperBox(page);
    expect(paper.width).toBeGreaterThanOrEqual(Math.min(w, h) * least);
    for (const b of await page.locator('button:visible').all()) {
      const box = (await b.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(w);
      expect(box.y + box.height).toBeLessThanOrEqual(h);
      expect(box.x < paper.x + paper.width && box.x + box.width > paper.x && box.y < paper.y + paper.height && box.y + box.height > paper.y).toBe(false);
      // Near the paper, not at the far edges of a wide window.
      expect(box.x).toBeGreaterThan(paper.x - 140);
      expect(box.x + box.width).toBeLessThan(paper.x + paper.width + 150);
    }
    await page.locator('#people-btn').click();
    await expect(panel(page, 'People')).toBeVisible();
    await settled(page);
    const people = (await panel(page, 'People').boundingBox())!;
    expect(Math.abs(people.y + people.height / 2 - h / 2)).toBeLessThan(2);
    expect(Math.abs(people.x + people.width / 2 - w / 2)).toBeLessThan(2);
  });
}
