import { test, expect, devices, type Browser, type Page, type TestInfo } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { FakeSupabase } from './fake-supabase';

const Q = '?retryBaseMs=50&retryMaxMs=200&statusDelayMs=150';
const IPHONE = devices['iPhone 14'].userAgent;
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const ANDROID = devices['Pixel 7'].userAgent;

let fake: FakeSupabase;
let id: string;
let code: string;
test.beforeEach(() => {
  fake = new FakeSupabase();
  const ann = randomUUID();
  fake.profiles.set(ann, { id: ann, nickname: 'Ann', created_at: '' });
  id = fake.addCanvas(ann, 'Sky');
  code = fake.replaceInvite(id);
});

interface Phone {
  userAgent: string;
  /** Opened from the Home Screen. */
  home?: boolean;
  touches?: number;
}
async function phone(browser: Browser, info: TestInfo, p: Phone): Promise<Page> {
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const ctx = await browser.newContext({ ...use, userAgent: p.userAgent });
  await fake.attach(ctx);
  await ctx.addInitScript(({ home, touches }) => {
    if (home) Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
    if (touches !== undefined) Object.defineProperty(navigator, 'maxTouchPoints', { value: touches, configurable: true });
    const w = window as unknown as { copied: string };
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => void (w.copied = t) }, configurable: true });
  }, p);
  return ctx.newPage();
}
const steps = (page: Page) => page.getByRole('heading', { name: 'Put this on your Home Screen' });
const nickname = (page: Page) => page.getByRole('heading', { name: 'Choose a nickname' });
const shown = () => `${code.slice(0, 4)}-${code.slice(4)}`;
const drawingShown = async (page: Page) => {
  await expect(page.locator('#title')).toHaveText('Sky');
  await expect(page.locator('#loading')).toBeHidden();
};

test('an invite on an iPhone shows the steps, and the copied code joins from the Home Screen', async ({ browser }, info) => {
  const safari = await phone(browser, info, { userAgent: IPHONE });
  await safari.goto(`/${Q}#/join/${code}`);
  await expect(steps(safari)).toBeVisible();
  await expect(safari.locator('.invite-code')).toHaveText(shown());
  await expect(safari.getByText('Add to Home Screen').first()).toBeVisible();
  await safari.getByRole('button', { name: 'Copy code' }).click();
  await expect(safari.getByText('The code was copied.')).toBeVisible();
  const copied = await safari.evaluate(() => (window as unknown as { copied: string }).copied);
  expect(copied).toBe(shown());
  // Looking at the steps makes no sign-in and uses nothing up.
  expect(fake.calls.filter((c) => c.path === 'auth/signup')).toHaveLength(0);
  expect(fake.rpcCalls('draw_join')).toHaveLength(0);

  // The Home Screen page starts at the manifest's address, without the invite, and shares nothing with Safari.
  const start = await safari.evaluate(async () => {
    const at = (document.querySelector('link[rel=manifest]') as HTMLLinkElement).href;
    return new URL((await (await fetch(at)).json()).start_url, at).href;
  });
  expect(new URL(start).pathname + new URL(start).hash).toBe('/');
  const home = await phone(browser, info, { userAgent: IPHONE, home: true });
  await home.goto(start);
  await expect(nickname(home)).toBeVisible();
  await expect(home.getByText('paste your invite code')).toBeVisible();
  await home.getByLabel('Nickname').fill('Bob');
  await home.getByRole('button', { name: 'Continue' }).click();
  await home.getByLabel('Code', { exact: true }).fill(copied);
  await home.getByRole('button', { name: 'Use code' }).click();
  await drawingShown(home);
  expect(fake.members.filter((m) => m.canvas_id === id)).toHaveLength(2);
});

test('staying in the browser asks once, after a warning, also across a reload', async ({ browser }, info) => {
  const page = await phone(browser, info, { userAgent: IPHONE });
  await page.goto(`/${Q}#/join/${code}`);
  await page.getByRole('button', { name: 'Continue in the browser' }).click();
  await expect(page.getByRole('alert')).toContainText('Safari may forget you');
  await expect(page.getByRole('button', { name: 'Back to the steps' })).toBeFocused();
  await page.getByRole('button', { name: 'Back to the steps' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  // Not chosen yet, so a reload still shows the steps.
  await page.reload();
  await page.getByRole('button', { name: 'Continue in the browser' }).click();
  await page.getByRole('button', { name: 'Continue anyway' }).click();
  await expect(nickname(page)).toBeVisible();
  await page.reload();
  await expect(nickname(page)).toBeVisible();
  await page.getByLabel('Nickname').fill('Bob');
  await page.getByRole('button', { name: 'Continue' }).click();
  await drawingShown(page);
  // Known here now, so the invite opens the drawing at once.
  await page.goto(`/${Q}#/join/${code}`);
  await drawingShown(page);
});

test('an iPad gets the steps, and a second invite in the same tab shows its own code', async ({ browser }, info) => {
  const page = await phone(browser, info, { userAgent: IPAD, touches: 5 });
  await page.goto(`/${Q}#/join/${code}`);
  await expect(page.locator('.invite-code')).toHaveText(shown());
  await page.evaluate(() => (location.hash = '#/join/ABCDEFGH'));
  await expect(page.locator('.invite-code')).toHaveText('ABCD-EFGH');
});

for (const [who, p] of [
  ['Android', { userAgent: ANDROID, touches: 5 }],
  ['a Mac', { userAgent: IPAD, touches: 0 }],
  ['the Home Screen page', { userAgent: IPHONE, home: true }],
] as Array<[string, Phone]>) {
  test(`no steps on ${who}`, async ({ browser }, info) => {
    const page = await phone(browser, info, p);
    await page.goto(`/${Q}#/join/${code}`);
    await expect(nickname(page)).toBeVisible();
    await expect(page.getByText('You have been invited')).toBeVisible();
    await expect(steps(page)).toHaveCount(0);
  });
}

test('no steps without an invite, or for an invite that cannot be right', async ({ browser }, info) => {
  const page = await phone(browser, info, { userAgent: IPHONE });
  await page.goto('/' + Q);
  await expect(nickname(page)).toBeVisible();
  await expect(page.getByText('paste your invite code')).toHaveCount(0);
  await page.goto(`/${Q}#/join/short`);
  await page.reload();
  await expect(nickname(page)).toBeVisible();
  await expect(steps(page)).toHaveCount(0);
});

test('the steps fit a small phone, with buttons big enough to tap', async ({ browser }, info) => {
  const page = await phone(browser, info, { userAgent: IPHONE });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(`/${Q}#/join/${code}`);
  await expect(steps(page)).toBeVisible();
  expect(await page.locator('#screen').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  for (const b of await page.locator('.steps button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test('the page has what the Home Screen needs: full screen, a name and icons of the right size', async ({ page, request }) => {
  await page.goto('/?local');
  const at = await page.evaluate(() => ({
    manifest: (document.querySelector('link[rel=manifest]') as HTMLLinkElement).href,
    icon: (document.querySelector('link[rel=apple-touch-icon]') as HTMLLinkElement).href,
    title: document.querySelector('meta[name=apple-mobile-web-app-title]')?.getAttribute('content'),
  }));
  expect(at.title).toBe('Drawing');
  const manifest = await (await request.get(at.manifest)).json();
  expect(manifest.display).toBe('standalone');
  const icons: Array<[string, number]> = [[at.icon, 180], ...manifest.icons.map((i: { src: string; sizes: string }) => [new URL(i.src, at.manifest).href, parseInt(i.sizes)])];
  for (const [url, size] of icons) {
    const png = await (await request.get(url)).body();
    expect([png.toString('latin1', 1, 4), png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(['PNG', size, size]);
  }
});
