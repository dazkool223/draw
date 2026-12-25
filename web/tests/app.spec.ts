import { test, expect, devices, type BrowserContext, type Page, type Browser, type TestInfo } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { FakeSupabase } from './fake-supabase';
import { drag, openTray } from './helpers';

// The page inside the Android app, played by a stand-in, and pages and apps that are too old.
const Q = '/?retryBaseMs=50&retryMaxMs=200&statusDelayMs=150&liveRetryMs=50';
const ANDROID = devices['Pixel 7'].userAgent;
const LINK = 'https://example.com/drawing.apk';
const APP = 'com.example.drawing';

let fake: FakeSupabase;
let people: BrowserContext[] = [];
test.beforeEach(() => {
  fake = new FakeSupabase();
  fake.approveNewPeople = true;
});
test.afterEach(async () => {
  await Promise.all(people.splice(0).map((c) => c.close()));
});

interface Phone {
  /** Inside the app. What the page tells it is kept in `told`. */
  app?: boolean;
  userAgent?: string;
  /** What index.html says about the app. */
  meta?: string;
}
async function phone(browser: Browser, info: TestInfo, p: Phone = {}): Promise<Page> {
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const ctx = await browser.newContext({ ...use, ...(p.userAgent ? { userAgent: p.userAgent } : {}) });
  people.push(ctx);
  await fake.attach(ctx);
  if (p.app)
    await ctx.addInitScript(() => {
      const w = window as unknown as { told: string[]; ReactNativeWebView: unknown };
      w.told = [];
      w.ReactNativeWebView = { postMessage: (t: string) => void w.told.push(t) };
    });
  const { meta } = p;
  if (meta !== undefined)
    await ctx.route(/127\.0\.0\.1:\d+\/(\?|$)/, async (route) => {
      const got = await route.fetch();
      const body = (await got.text()).replace(/(<meta name="android-app" content=")[^"]*/, (_, a) => a + meta);
      await route.fulfill({ response: got, body });
    });
  return ctx.newPage();
}
const told = (page: Page) => page.evaluate(() => (window as unknown as { told: string[] }).told.map((t) => JSON.parse(t).type));
const fromApp = (page: Page, message: unknown) =>
  page.evaluate((m) => (window as unknown as { fromApp(m: unknown): void }).fromApp(m), message);
const list = (page: Page) => page.getByRole('heading', { name: 'Your drawings' });
const nickname = (page: Page) => page.getByRole('heading', { name: 'Choose a nickname' });
const update = (page: Page) => page.getByRole('heading', { name: 'Please update' });
const old = (page: Page) => page.getByRole('heading', { name: 'This page is out of date' });
const drawingShown = async (page: Page, name = 'Sky') => {
  await expect(page.locator('#title')).toHaveText(name);
  await expect(page.locator('#loading')).toBeHidden();
};
async function signIn(page: Page, name = 'Ann') {
  await page.goto(Q);
  await page.getByLabel('Nickname').fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(list(page)).toBeVisible();
}
async function sky(page: Page): Promise<string> {
  await signIn(page);
  await page.getByLabel('Name for a new drawing').fill('Sky');
  await page.getByRole('button', { name: 'Create drawing' }).click();
  await drawingShown(page);
  return fake.canvasByName('Sky').id;
}
/** Counts how often the page is loaded from now on. */
const loads = (page: Page) => {
  const n = { count: 0 };
  page.on('load', () => n.count++);
  return n;
};
/** Seen when the settings are read: on opening, and when the live connection comes back. */
const outdate = (link: string | null = LINK) => {
  fake.settings.oldest_version = 2;
  fake.settings.app_link = link;
};

test.describe('messages with the app', () => {
  test('a browser has no way in for messages', async ({ browser }, info) => {
    const page = await phone(browser, info);
    await signIn(page);
    expect(await page.evaluate(() => 'fromApp' in window)).toBe(false);
  });

  test('Back closes what is open, then goes to the list, then leaves', async ({ browser }, info) => {
    const page = await phone(browser, info, { app: true });
    await sky(page);
    await expect.poll(() => told(page)).toEqual(['ready', 'key']);
    await page.getByRole('button', { name: 'People' }).click();
    await expect(page.locator('#people')).toBeVisible();
    await fromApp(page, { type: 'back' });
    await expect(page.locator('#people')).toBeHidden();
    await openTray(page);
    await expect(page.locator('#tray')).toBeVisible();
    await fromApp(page, { type: 'back' });
    await expect(page.locator('#tray')).toBeHidden();
    await drawingShown(page);
    await fromApp(page, { type: 'back' });
    await expect(list(page)).toBeVisible();
    expect(await told(page)).toEqual(['ready', 'key']);
    await fromApp(page, { type: 'back' });
    expect(await told(page)).toEqual(['ready', 'key', 'leave']);
  });

  test('only a drawing or an invite can be opened, and nothing else is listened to', async ({ browser }, info) => {
    const page = await phone(browser, info, { app: true });
    const id = await sky(page);
    await fromApp(page, { type: 'back' });
    await expect(list(page)).toBeVisible();
    const before = page.url();
    for (const m of [null, 'back', 7, {}, { type: 'other' }, { type: 'open' }, { type: 'open', hash: 5 }, { type: 'open', hash: 'https://example.com' },
      { type: 'open', hash: '#/d/<b>' }, { type: 'open', hash: `#/d/${id}/more` }, { type: 'open', hash: '#/x/1' }])
      await fromApp(page, m);
    expect(page.url()).toBe(before);
    await expect(list(page)).toBeVisible();
    await fromApp(page, { type: 'open', hash: `#/d/${id}` });
    await drawingShown(page);
  });

  test('an invite opened from the app joins after the nickname', async ({ browser }, info) => {
    const ann = randomUUID();
    fake.profiles.set(ann, { id: ann, nickname: 'Ann', created_at: '' });
    const code = fake.replaceInvite(fake.addCanvas(ann, 'Sky'));
    const page = await phone(browser, info, { app: true, userAgent: ANDROID, meta: `${APP} ${LINK}` });
    await page.goto(Q);
    await expect(nickname(page)).toBeVisible();
    await fromApp(page, { type: 'open', hash: `#/join/${code}` });
    await page.getByLabel('Nickname').fill('Bob');
    await page.getByRole('button', { name: 'Continue' }).click();
    await drawingShown(page);
  });
});

test.describe('an invite on an Android phone', () => {
  let code: string;
  test.beforeEach(() => {
    const ann = randomUUID();
    fake.profiles.set(ann, { id: ann, nickname: 'Ann', created_at: '' });
    code = fake.replaceInvite(fake.addCanvas(ann, 'Sky'));
  });
  const offer = (page: Page) => page.getByRole('heading', { name: 'Draw in the app' });

  test('offers the app, and the browser still works', async ({ browser }, info) => {
    const page = await phone(browser, info, { userAgent: ANDROID, meta: `${APP} ${LINK}` });
    await page.goto(`${Q}#/join/${code}`);
    await expect(offer(page)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download' })).toHaveAttribute('href', LINK);
    await expect(page.getByRole('link', { name: 'Open in the app' })).toHaveAttribute('href', `intent://join/${code}#Intent;scheme=${APP};package=${APP};end`);
    await expect(page.locator('.invite-code')).toHaveText(`${code.slice(0, 4)}-${code.slice(4)}`);
    // Looking at it uses nothing up.
    expect(fake.calls.filter((c) => c.path === 'auth/signup')).toHaveLength(0);
    await page.getByRole('button', { name: 'Continue in the browser' }).click();
    await expect(nickname(page)).toBeVisible();
    // Not asked again in this tab.
    await page.reload();
    await expect(nickname(page)).toBeVisible();
    await page.getByLabel('Nickname').fill('Bob');
    await page.getByRole('button', { name: 'Continue' }).click();
    await drawingShown(page);
  });

  for (const [what, meta] of [['there is no app yet', ''], ['the address is not a safe one', `${APP} http://example.com/a.apk`]])
    test(`offers nothing when ${what}`, async ({ browser }, info) => {
      const page = await phone(browser, info, { userAgent: ANDROID, meta });
      await page.goto(`${Q}#/join/${code}`);
      await expect(nickname(page)).toBeVisible();
    });

  test('offers nothing on another phone', async ({ browser }, info) => {
    const page = await phone(browser, info, { userAgent: devices['iPhone 14'].userAgent, meta: `${APP} ${LINK}` });
    await page.goto(`${Q}#/join/${code}`);
    await expect(page.getByRole('heading', { name: 'Put this on your Home Screen' })).toBeVisible();
  });
});

test.describe('too old', () => {
  test('the app asks for the update and sends nothing, and the kept line is sent after it', async ({ browser }, info) => {
    const page = await phone(browser, info, { app: true });
    const id = await sky(page);
    const outage = fake.inject((r) => r.path.startsWith('rpc/draw_save'), { kind: 'abort' });
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await expect(page.locator('#notice-text')).not.toHaveText('');
    outdate();
    // Only a connection that was there can come back.
    await expect.poll(() => fake.joined(id)).toBe(1);
    fake.closeSockets();
    await expect(update(page)).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('link', { name: 'Get the new version' })).toHaveAttribute('href', LINK);
    outage.clear();
    // Opened again while still too old: nothing is sent, and no drawing opens.
    await page.reload();
    await expect(update(page)).toBeVisible();
    await fromApp(page, { type: 'open', hash: `#/d/${id}` });
    await page.waitForTimeout(500);
    await expect(update(page)).toBeVisible();
    expect(fake.live(id)).toHaveLength(0);
    await fromApp(page, { type: 'back' });
    expect((await told(page)).at(-1)).toBe('leave');
    // The updated app.
    fake.settings.oldest_version = 1;
    await page.reload();
    await expect.poll(() => fake.live(id).length).toBe(1);
  });

  test('without a link the app says who to ask', async ({ browser }, info) => {
    const page = await phone(browser, info, { app: true });
    await signIn(page);
    outdate(null);
    await page.reload();
    await expect(update(page)).toBeVisible();
    await expect(page.getByText('Ask the owner for the new version.')).toBeVisible();
  });

  test('somebody new in an old app is asked too', async ({ browser }, info) => {
    const page = await phone(browser, info, { app: true });
    outdate();
    await page.goto(Q);
    await page.getByLabel('Nickname').fill('Ann');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(update(page)).toBeVisible();
  });

  test('an old page reloads itself once, and then waits for the person', async ({ browser }, info) => {
    const page = await phone(browser, info);
    const id = await sky(page);
    const n = loads(page);
    outdate();
    // Only a connection that was there can come back.
    await expect.poll(() => fake.joined(id)).toBe(1);
    fake.closeSockets();
    await expect(old(page)).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(500);
    expect(n.count).toBe(1);
    // The new page is online.
    fake.settings.oldest_version = 1;
    await page.getByRole('button', { name: 'Reload' }).click();
    await drawingShown(page);
  });

  test('a server that does not know versions yet changes nothing', async ({ browser }, info) => {
    delete fake.settings.oldest_version;
    delete fake.settings.app_link;
    const page = await phone(browser, info);
    await sky(page);
    await page.reload();
    await drawingShown(page);
  });
});
