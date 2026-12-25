import { test, expect, type BrowserContext, type Browser, type Page, type TestInfo } from '@playwright/test';
import { FakeSupabase } from './fake-supabase';
import { drag, pick } from './helpers';

// The picture for the home-screen widgets, and the key the app gets for them.
const Q = '/?retryBaseMs=50&retryMaxMs=200&statusDelayMs=150&liveRetryMs=50';
const SOON = '&pictureQuietMs=300';
const NEVER = '&pictureQuietMs=600000';

let fake: FakeSupabase;
let people: BrowserContext[] = [];
test.beforeEach(() => {
  fake = new FakeSupabase();
  fake.approveNewPeople = true;
});
test.afterEach(async () => {
  await Promise.all(people.splice(0).map((c) => c.close()));
});

async function person(browser: Browser, info: TestInfo, name: string, extra: string): Promise<Page> {
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const ctx = await browser.newContext(use);
  people.push(ctx);
  await fake.attach(ctx);
  await ctx.addInitScript(() => {
    const w = window as unknown as { told: string[]; ReactNativeWebView: unknown };
    w.told = [];
    w.ReactNativeWebView = { postMessage: (t: string) => void w.told.push(t) };
  });
  const page = await ctx.newPage();
  await page.goto(Q + extra);
  await page.getByLabel('Nickname').fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
  return page;
}
const drawingShown = async (page: Page) => {
  await expect(page.locator('#title')).toHaveText('Sky');
  await expect(page.locator('#loading')).toBeHidden();
};
async function artist(browser: Browser, info: TestInfo, extra: string) {
  const page = await person(browser, info, 'Ann', extra);
  await page.getByLabel('Name for a new drawing').fill('Sky');
  await page.getByRole('button', { name: 'Create drawing' }).click();
  await drawingShown(page);
  return { page, id: fake.canvasByName('Sky').id };
}
async function friend(browser: Browser, info: TestInfo, id: string, extra: string): Promise<Page> {
  const page = await person(browser, info, 'Bob', extra);
  fake.join(id, fake.userByNickname('Bob'));
  await page.evaluate((h) => (location.hash = h), `#/d/${id}`);
  await drawingShown(page);
  return page;
}
const told = (page: Page, type: string) =>
  page.evaluate((t) => (window as unknown as { told: string[] }).told.map((m) => JSON.parse(m)).filter((m) => m.type === t), type);
const line = (page: Page, y: number) => drag(page, [0.2, y], [0.8, y], 8);
const revision = (id: string) => fake.canvases.get(id)!.revision;
const upToDate = (id: string) => expect.poll(() => fake.pictures.get(id)?.revision === revision(id) && revision(id) > 0, { timeout: 10000 }).toBe(true);
const published = () => fake.rpcCalls('draw_publish_picture').length;
/** The colours of the stored picture at these places, 0 to 1. */
const colours = (page: Page, id: string, at: Array<[number, number]>) =>
  page.evaluate(
    async ({ png, at }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return { size: [img.width, img.height], at: at.map(([x, y]) => [...ctx.getImageData(x * img.width, y * img.height, 1, 1).data]) };
    },
    { png: fake.pictures.get(id)!.png, at },
  );
const WHITE = [255, 255, 255, 255];

test('a picture of the saved lines is sent after a quiet moment, and the app is told @core', async ({ browser }, info) => {
  const { page, id } = await artist(browser, info, SOON);
  await line(page, 0.3);
  await upToDate(id);
  const seen = await colours(page, id, [[0.5, 0.3], [0.5, 0.7]]);
  expect(seen.size).toEqual([512, 512]);
  expect(seen.at[0].slice(0, 3).every((v) => v < 80)).toBe(true);
  expect(seen.at[1]).toEqual(WHITE);
  await expect.poll(() => told(page, 'picture')).toEqual([{ type: 'picture', canvas: id }]);
  // Nothing changed since, so nothing more is sent.
  await page.waitForTimeout(1200);
  expect(published()).toBe(1);
});

test('the eraser, undo and the size in the settings show in the picture', async ({ browser }, info) => {
  fake.settings.picture_size = 300;
  const { page, id } = await artist(browser, info, SOON);
  await line(page, 0.3);
  await line(page, 0.6);
  await page.getByRole('radio', { name: 'Eraser' }).click();
  await drag(page, [0.5, 0.2], [0.5, 0.4], 8);
  await expect.poll(() => fake.live(id).length).toBe(3);
  await upToDate(id);
  const seen = await colours(page, id, [[0.5, 0.3], [0.3, 0.3], [0.5, 0.6]]);
  expect(seen.size).toEqual([300, 300]);
  expect(seen.at[0]).toEqual(WHITE);
  expect(seen.at[1]).not.toEqual(WHITE);
  expect(seen.at[2]).not.toEqual(WHITE);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => fake.live(id).length).toBe(2);
  await upToDate(id);
  expect((await colours(page, id, [[0.5, 0.3]])).at[0]).not.toEqual(WHITE);
});

test('a line that is not saved is not in any picture', async ({ browser }, info) => {
  const { page, id } = await artist(browser, info, SOON);
  await line(page, 0.3);
  await upToDate(id);
  const down = fake.inject((r) => r.path === 'rpc/draw_save_stroke', { kind: 'abort' });
  await pick(page, 'Red');
  await line(page, 0.7);
  await expect.poll(() => down.hits).toBeGreaterThan(1);
  await page.waitForTimeout(900);
  expect(published()).toBe(1);
  down.clear();
  await expect.poll(() => fake.live(id).length).toBe(2);
  await upToDate(id);
  expect((await colours(page, id, [[0.5, 0.7]])).at[0]).not.toEqual(WHITE);
});

test('putting the page in the background sends the picture at once', async ({ browser }, info) => {
  const { page, id } = await artist(browser, info, NEVER);
  await line(page, 0.3);
  await expect.poll(() => fake.live(id).length).toBe(1);
  await page.waitForTimeout(300);
  expect(published()).toBe(0);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await upToDate(id);
});

test('leaving the drawing sends the picture, also when the last line is still being saved', async ({ browser }, info) => {
  const { page, id } = await artist(browser, info, NEVER);
  await line(page, 0.3);
  await expect.poll(() => fake.live(id).length).toBe(1);
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: 'Back to your drawings' }).click();
  await upToDate(id);
  await page.evaluate((h) => (location.hash = h), `#/d/${id}`);
  await drawingShown(page);
  // The first line is saved again slowly, and the page is left meanwhile.
  await line(page, 0.4);
  await expect.poll(() => fake.live(id).length).toBe(2);
  fake.inject(fake.rpc('draw_save_stroke'), { kind: 'delay', ms: 800 }, 1);
  await line(page, 0.6);
  await page.getByRole('button', { name: 'Back to your drawings' }).click();
  await expect(page.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
  await expect.poll(() => fake.live(id).length).toBe(3);
  await upToDate(id);
  expect((await colours(page, id, [[0.5, 0.6]])).at[0]).not.toEqual(WHITE);
  await expect.poll(async () => (await told(page, 'picture')).length).toBe(2);
});

test('an undo still on its way when the drawing is left is in the picture', async ({ browser }, info) => {
  const { page, id } = await artist(browser, info, NEVER);
  await line(page, 0.3);
  await line(page, 0.7);
  await expect.poll(() => fake.live(id).length).toBe(2);
  fake.inject(fake.rpc('draw_undo_line'), { kind: 'delay', ms: 800 }, 1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Back to your drawings' }).click();
  await expect.poll(() => fake.live(id).length).toBe(1);
  await upToDate(id);
  const seen = await colours(page, id, [[0.5, 0.3], [0.5, 0.7]]);
  expect(seen.at[0]).not.toEqual(WHITE);
  expect(seen.at[1]).toEqual(WHITE);
  expect(published()).toBe(1);
});

test('a missing picture is made by whoever is still there, or by the next to open the drawing', async ({ browser }, info) => {
  const { page, id } = await artist(browser, info, NEVER);
  const bob = await friend(browser, info, id, SOON);
  await line(page, 0.3);
  await upToDate(id);
  expect(await told(bob, 'picture')).toHaveLength(1);
  expect(await told(page, 'picture')).toHaveLength(0);
  fake.pictures.clear();
  await bob.reload();
  await drawingShown(bob);
  await upToDate(id);
  // Opening it once more sends nothing.
  const before = published();
  await bob.reload();
  await drawingShown(bob);
  await bob.waitForTimeout(1200);
  expect(published()).toBe(before);
});

test('two people who stop at the same time leave a picture with both lines', async ({ browser }, info) => {
  const { page, id } = await artist(browser, info, SOON);
  const bob = await friend(browser, info, id, SOON);
  await Promise.all([line(page, 0.3), line(bob, 0.7)]);
  await expect.poll(() => fake.live(id).length).toBe(2);
  await upToDate(id);
  const seen = await colours(page, id, [[0.5, 0.3], [0.5, 0.7]]);
  for (const c of seen.at) expect(c).not.toEqual(WHITE);
});

test('a deleted drawing gets no picture', async ({ browser }, info) => {
  const { page, id } = await artist(browser, info, SOON);
  await line(page, 0.3);
  await upToDate(id);
  const before = published();
  await line(page, 0.5);
  fake.deleteCanvas(id);
  await expect(page.getByRole('heading', { name: 'Drawing closed' })).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(900);
  expect(published()).toBe(before);
});

test('a server without pictures is asked once, and drawing goes on', async ({ browser }, info) => {
  fake.withoutPictures = true;
  const { page, id } = await artist(browser, info, SOON);
  const asked = () => fake.calls.filter((c) => c.path === 'rest/draw_pictures').length;
  await line(page, 0.3);
  await expect.poll(asked).toBe(1);
  await line(page, 0.5);
  await expect.poll(() => fake.live(id).length).toBe(2);
  await page.waitForTimeout(900);
  expect(asked()).toBe(1);
  expect(published()).toBe(0);
});

test('the app gets a widget key for each new person, and when it asks', async ({ browser }, info) => {
  const { page } = await artist(browser, info, NEVER);
  await expect.poll(async () => (await told(page, 'key')).length).toBe(1);
  expect((await told(page, 'key'))[0].key).toBe(fake.widgetKeys[0].key);
  const ask = () => page.evaluate(() => (window as unknown as { fromApp(m: unknown): void }).fromApp({ type: 'need-key' }));
  await ask();
  await expect.poll(async () => (await told(page, 'key')).length).toBe(2);
  expect((await told(page, 'key'))[1].key).toBe(fake.widgetKeys[1].key);
  expect(fake.widgetKeys[0].user).toBe(fake.userByNickname('Ann'));
  // Asked on the nickname screen: it comes after the nickname.
  await page.evaluate(() => localStorage.clear());
  await page.goto('about:blank');
  await page.goto(Q);
  await expect(page.getByRole('heading', { name: 'Choose a nickname' })).toBeVisible();
  await ask();
  await page.waitForTimeout(300);
  expect(fake.widgetKeys).toHaveLength(2);
  await page.getByLabel('Nickname').fill('Eve');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect.poll(async () => (await told(page, 'key')).length).toBe(1);
  expect(fake.widgetKeys[2].user).toBe(fake.userByNickname('Eve'));
});
