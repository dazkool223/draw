import { test, expect as baseExpect, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { FakeSupabase } from './fake-supabase';
import { drag, inkNear, shot } from './helpers';

const expect = baseExpect.configure({ timeout: 15000 });
test.describe.configure({ timeout: 60000 });

let fake: FakeSupabase;
let people: BrowserContext[] = [];
test.beforeEach(() => {
  fake = new FakeSupabase();
  fake.approveNewPeople = true;
});
test.afterEach(async () => {
  await Promise.all(people.splice(0).map((c) => c.close()));
});

interface Extra {
  /** How far this phone's own clock is off, in ms. */
  clock?: number;
  /** What Math.random always gives. */
  random?: number;
  query?: Record<string, number>;
}

async function open(browser: Browser, info: TestInfo, { clock = 0, random, query = {} }: Extra = {}): Promise<Page> {
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const ctx = await browser.newContext(use);
  people.push(ctx);
  await fake.attach(ctx);
  await ctx.addInitScript(
    ([clock, random]) => {
      const real = Date.now;
      if (clock) Date.now = () => real() + clock;
      if (random !== null) Math.random = () => random;
    },
    [clock, random ?? null] as const,
  );
  const page = await ctx.newPage();
  const all = { retryBaseMs: 50, retryMaxMs: 200, liveRetryMs: 50, measureSendMs: 200, ...query };
  await page.goto(`/?${new URLSearchParams(Object.entries(all).map(([k, v]) => [k, String(v)]))}`);
  return page;
}
async function enter(page: Page, nickname: string) {
  await page.getByLabel('Nickname').fill(nickname);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
}
const shown = async (page: Page) => {
  await expect(page.locator('#paper')).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
};
async function create(page: Page, name = 'Secret sky'): Promise<string> {
  await page.getByLabel('Name for a new drawing').fill(name);
  await page.getByRole('button', { name: 'Create drawing' }).click();
  await shown(page);
  return fake.canvasByName(name).id;
}
async function pair(browser: Browser, info: TestInfo, a: Extra = {}, b: Extra = {}) {
  const ann = await open(browser, info, a);
  await enter(ann, 'Ann Secret');
  const id = await create(ann);
  const bob = await open(browser, info, b);
  await enter(bob, 'Bob Secret');
  fake.join(id, fake.userByNickname('Bob Secret'));
  await bob.evaluate((h) => (location.hash = h), `#/d/${id}`);
  await shown(bob);
  await expect(ann.locator('#here')).toHaveText('Bob Secret is here');
  await expect(bob.locator('#here')).toHaveText('Ann Secret is here');
  // Both have asked for the server's time.
  for (const who of ['Ann Secret', 'Bob Secret']) await expect.poll(() => fake.rpcCalls('draw_clock').filter((r) => r.user === fake.userByNickname(who)).length).toBe(4);
  await ann.waitForTimeout(300);
  return { ann, bob, id };
}
const entries = (kind: string) => [...fake.measured.values()].filter((m) => m.kind === kind);
const errors = () => entries('error').map((e) => e.what);

test.describe('how fast lines appear', () => {
  test('the delay is measured on the friend\'s phone, although both clocks are wrong', async ({ browser }, info) => {
    const { ann, bob } = await pair(browser, info, { clock: 5 * 60000, random: 0.05 }, { clock: -3 * 60000, random: 0.05 });
    await drag(ann, [0.2, 0.3], [0.8, 0.3], 20, 20);
    await expect.poll(() => entries('line').length).toBe(1);
    const [line] = entries('line');
    // The first message waits 100 ms and the line plays 100 ms behind, so it cannot be less.
    expect(line.ms! + line.give_ms!).toBeGreaterThan(190);
    expect(line.ms!).toBeLessThan(3000);
    expect(line.give_ms!).toBeLessThan(1000);
    expect(line.device).toBe(await bob.evaluate(() => localStorage.getItem('draw.device')));
    // Once for the line, and not once for each message.
    await ann.waitForTimeout(800);
    expect(entries('line')).toHaveLength(1);
  });

  test('a slow connection shows in the delay', async ({ browser }, info) => {
    const { ann } = await pair(browser, info, { random: 0 });
    fake.holdLines();
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'delay', ms: 2500 }, 1);
    await drag(ann, [0.2, 0.3], [0.8, 0.3], 20, 10);
    await ann.waitForTimeout(700);
    fake.releaseLines();
    await expect.poll(() => entries('line').length).toBe(1);
    expect(entries('line')[0].ms!).toBeGreaterThan(700);
  });

  test('a saved line that overtakes its live messages counts from when it showed', async ({ browser }, info) => {
    const { ann, bob } = await pair(browser, info, { random: 0 });
    fake.holdLines();
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'delay', ms: 600 }, 1);
    const began = Date.now();
    await drag(ann, [0.2, 0.3], [0.8, 0.3], 20, 10);
    await expect.poll(async () => inkNear(await shot(bob), 0.5, 0.3)).toBe(true);
    const seen = Date.now() - began;
    await bob.waitForTimeout(1500);
    fake.releaseLines();
    await expect.poll(() => entries('line').length).toBe(1);
    expect(entries('line')[0].ms!).toBeGreaterThan(600);
    expect(entries('line')[0].ms!).toBeLessThan(seen + entries('line')[0].give_ms! + 50);
  });

  test('one line in ten is measured, and the others carry no time', async ({ browser }, info) => {
    const { ann, bob } = await pair(browser, info, { random: 0.1 });
    await drag(ann, [0.2, 0.3], [0.8, 0.3], 20, 20);
    await expect.poll(async () => inkNear(await shot(bob), 0.5, 0.3)).toBe(true);
    await bob.waitForTimeout(500);
    expect(fake.lines.length).toBeGreaterThan(1);
    expect(fake.lines.filter((l) => 'at' in l.payload || 'give' in l.payload)).toEqual([]);
    expect(entries('line')).toEqual([]);

    await ann.evaluate(() => (Math.random = () => 0.099));
    fake.lines = [];
    await drag(ann, [0.2, 0.6], [0.8, 0.6], 20, 20);
    await expect.poll(() => entries('line').length).toBe(1);
    expect(fake.lines.filter((l) => 'at' in l.payload).map((l) => l.payload.n)).toEqual([0]);
  });

  test('a time from another phone that makes no sense is not recorded, and never stops the canvas', async ({ browser }, info) => {
    const { bob, id } = await pair(browser, info);
    const line = (extra: object, y: number) => ({ id: crypto.randomUUID(), kind: 'pen', colour: '#000000', width: 100, n: 0, points: [2000, y, 0, 8000, y, 50], ...extra });
    for (const at of ['soon', -1, 1.5, null, {}]) fake.sendLine(id, line({ at, give: 5 }, 2000));
    fake.sendLine(id, line({ at: Date.now() }, 2000));
    fake.sendLine(id, line({ at: Date.now(), give: 1e9 }, 2000));
    // Well formed, but a day ago and an hour ahead: the lines play and nothing is recorded.
    fake.sendLine(id, line({ at: Date.now() - 86400000, give: 5 }, 5000));
    fake.sendLine(id, line({ at: Date.now() + 3600000, give: 5 }, 7000));
    await expect.poll(async () => inkNear(await shot(bob), 0.5, 0.7)).toBe(true);
    const seen = await shot(bob);
    expect([inkNear(seen, 0.5, 0.2), inkNear(seen, 0.5, 0.5)]).toEqual([false, true]);
    await bob.waitForTimeout(500);
    expect(entries('line')).toEqual([]);
  });
});

test('opening a drawing is timed, from asking for it to seeing it', async ({ browser }, info) => {
  const page = await open(browser, info);
  await enter(page, 'Ann');
  await create(page);
  await expect.poll(() => entries('open').length).toBe(1);
  await page.getByRole('button', { name: 'Back' }).click();
  fake.inject((r) => r.path === 'rest/draw_strokes', { kind: 'delay', ms: 700 }, 1);
  await page.getByRole('button', { name: /Secret sky/ }).click();
  await shown(page);
  await expect.poll(() => entries('open').length).toBe(2);
  expect(entries('open')[1].ms!).toBeGreaterThan(690);
  expect(entries('open')[1].ms!).toBeLessThan(10000);
});

test.describe('errors', () => {
  test('failed requests are noted once with the server\'s answer, and then again only after a while', async ({ browser }, info) => {
    const page = await open(browser, info);
    await enter(page, 'Ann');
    await create(page);
    const paused = fake.inject(fake.rpc('draw_save_stroke'), { kind: 'status', status: 540 }, 4);
    await drag(page, [0.2, 0.3], [0.8, 0.3]);
    await expect.poll(() => paused.hits).toBe(4);
    await expect.poll(() => errors()).toEqual(['draw_save_stroke 540']);
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'status', status: 400, body: { message: 'bad_stroke' } }, 1);
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await expect.poll(() => errors()).toEqual(['draw_save_stroke 540', 'draw_save_stroke 400 bad_stroke']);
    // A sentence from the server may quote anything, so only its code is noted.
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'status', status: 400, body: { message: 'invalid input: "Ann"', code: '22P02' } }, 1);
    await drag(page, [0.2, 0.7], [0.8, 0.7]);
    await expect.poll(() => errors()).toContain('draw_save_stroke 400 22P02');
  });

  test('a fault in the page is noted by its sort and place, without its message', async ({ browser }, info) => {
    const page = await open(browser, info);
    await enter(page, 'Ann');
    await page.evaluate(() => void setTimeout(() => { throw new TypeError('Ann Secret drew a cat'); }));
    await page.evaluate(() => void Promise.reject(new RangeError('Ann Secret drew a dog')));
    await expect.poll(() => errors().length).toBe(2);
    expect(errors().sort()[0]).toMatch(/^crash RangeError \d+:\d+$/);
    expect(errors().sort()[1]).toMatch(/^crash TypeError \d+:\d+$/);
  });

  test('a lost live connection is noted', async ({ browser }, info) => {
    const page = await open(browser, info);
    await enter(page, 'Ann');
    const id = await create(page);
    await expect.poll(() => fake.joined(id)).toBe(1);
    fake.closeSockets();
    await expect.poll(() => errors()).toContain('live lost');
  });

  test('being offline is not an error', async ({ browser }, info) => {
    const page = await open(browser, info);
    await enter(page, 'Ann');
    const id = await create(page);
    await expect.poll(() => entries('open').length).toBe(1);
    await page.context().setOffline(true);
    const cut = fake.inject(fake.rpc('draw_save_stroke'), { kind: 'abort' });
    await drag(page, [0.2, 0.3], [0.8, 0.3]);
    await expect.poll(() => cut.hits).toBeGreaterThan(1);
    cut.clear();
    await page.context().setOffline(false);
    await expect.poll(() => fake.live(id).length).toBe(1);
    await page.waitForTimeout(600);
    expect(errors().filter((e) => e!.startsWith('draw_save_stroke'))).toEqual([]);
  });

  test('errors of a server that is down are kept and sent by a later visit, once', async ({ browser }, info) => {
    const page = await open(browser, info);
    await enter(page, 'Ann');
    const down = fake.inject(() => true, { kind: 'status', status: 540 });
    await page.reload();
    await expect(page.getByText('The test server is not answering.')).toBeVisible();
    expect(errors()).toEqual([]);
    down.clear();
    // The reply to the first try is lost, so the same entries are sent again.
    const lost = fake.inject(fake.rpc('draw_measure'), { kind: 'lose' }, 1);
    await page.reload();
    await expect.poll(() => lost.hits).toBe(1);
    await expect.poll(() => fake.rpcCalls('draw_measure').length).toBeGreaterThan(1);
    // The person and the settings are asked for together.
    expect(errors().sort()).toEqual(['draw_profiles 540', 'draw_settings 540']);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('draw.measured'))).toBeNull();
  });
});

test.describe('what is recorded', () => {
  test('entries say the version, type of phone and a random ID, and nothing about people or drawings', async ({ browser }, info) => {
    const { ann, bob, id } = await pair(browser, info, { random: 0 });
    await drag(ann, [0.2, 0.3], [0.8, 0.3], 20, 20);
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'status', status: 503 }, 1);
    await drag(ann, [0.2, 0.5], [0.8, 0.5], 20, 20);
    await expect.poll(() => new Set([...fake.measured.values()].map((m) => m.kind)).size).toBe(3);
    const phone = info.project.name === 'webkit-iphone' ? 'iphone' : 'computer';
    for (const m of fake.measured.values()) {
      expect(m.version).toMatch(/^\d{4}-\d\d-\d\d\.[0-9a-z]+$/);
      expect(m.phone).toBe(phone);
    }
    const ids = await Promise.all([ann, bob].map((p) => p.evaluate(() => localStorage.getItem('draw.device'))));
    expect(new Set([...fake.measured.values()].map((m) => m.device))).toEqual(new Set(ids));
    const sent = JSON.stringify(fake.rpcCalls('draw_measure').map((r) => r.body));
    for (const secret of ['Secret', id, ...fake.users.keys(), ...fake.strokes.map((s) => s.id), 'points', '#000000']) expect(sent).not.toContain(secret);
  });

  test('the first screen says it, nothing is sent before it is passed, and the list says it too', async ({ browser }, info) => {
    const page = await open(browser, info);
    const text = page.getByText('records how fast lines appear, how long drawings take to open, and errors');
    await expect(text).toBeVisible();
    await expect(text).toContainText('never records your nickname, drawing names or anything you draw');
    await expect(text).toContainText('deleted after 30 days');
    await page.evaluate(() => void Promise.reject(new Error('x')));
    await page.waitForTimeout(600);
    expect(fake.calls).toEqual([]);
    await enter(page, 'Ann');
    await expect.poll(() => errors().length).toBe(1);
    await expect(text).toBeHidden();
    await page.getByText('What this test records').click();
    await expect(text).toBeVisible();
    // Changing the nickname later is not the first screen.
    await page.getByRole('button', { name: 'Change nickname' }).click();
    await expect(text).toHaveCount(0);
  });

  test('a server without the measuring functions changes nothing for the people drawing', async ({ browser }, info) => {
    fake.withoutMeasuring = true;
    const ann = await open(browser, info, { random: 0 });
    await enter(ann, 'Ann');
    const id = await create(ann);
    const bob = await open(browser, info);
    await enter(bob, 'Bob');
    fake.join(id, fake.userByNickname('Bob'));
    await bob.evaluate((h) => (location.hash = h), `#/d/${id}`);
    await expect(ann.locator('#here')).toHaveText('Bob is here');
    await drag(ann, [0.2, 0.3], [0.8, 0.3], 20, 20);
    await expect.poll(async () => inkNear(await shot(bob), 0.5, 0.3)).toBe(true);
    await expect(ann.locator('#notice-text')).toHaveText('');
    // Refused for good, so the entries are dropped and not sent over and over.
    await expect.poll(() => ann.evaluate(() => localStorage.getItem('draw.measured'))).toBeNull();
    const tries = fake.rpcCalls('draw_measure').length;
    await ann.waitForTimeout(800);
    expect(fake.rpcCalls('draw_measure').length).toBe(tries);
  });
});
