import { test, expect, type Browser, type Page, type TestInfo } from '@playwright/test';
import { FakeSupabase } from './fake-supabase';
import { at, drag, maxDiff, openMore, paperBox, pick, pressReplay, px, replayButton, shot } from './helpers';

// Short waits, so retries and status messages do not slow the tests. The page still follows the same rules.
// Retries so far apart that only the Try again button can make one happen in time.
const WAIT = '?retryBaseMs=20000&retryMaxMs=20000&statusDelayMs=150&requestTimeoutMs=2500';
const Q = '?retryBaseMs=50&retryMaxMs=200&rateWaitMs=150&statusDelayMs=150&requestTimeoutMs=2500';

let fake: FakeSupabase;
let crashes: string[];
test.beforeEach(async ({ context, page }) => {
  fake = new FakeSupabase();
  fake.approveNewPeople = true;
  await fake.attach(context);
  crashes = [];
  page.on('pageerror', (e) => crashes.push(e.message));
});
// The page must never throw an error nobody handled, whatever the server does.
test.afterEach(() => expect(crashes).toEqual([]));

async function join(page: Page, nickname: string, query = Q, hash = '') {
  await page.goto('/' + query + hash);
  await page.getByLabel('Nickname').fill(nickname);
  await page.getByRole('button', { name: 'Continue' }).click();
}
const listShown = (page: Page) => expect(page.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
const drawingShown = async (page: Page) => {
  await expect(page.locator('#paper')).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
};
async function make(page: Page, name: string) {
  await page.getByLabel('Name for a new drawing').fill(name);
  await page.getByRole('button', { name: 'Create drawing' }).click();
  await drawingShown(page);
}
/** Joins as `nickname` and starts a drawing, ready for lines. */
async function start(page: Page, nickname = 'Ann', name = 'Sky', query = Q) {
  await join(page, nickname, query);
  await listShown(page);
  await make(page, name);
  return fake.canvasByName(name).id;
}
const saved = (canvas: string) => expect.poll(() => fake.live(canvas).length);
/** The words in the live status region (its buttons are not part of what is said). */
const status = (page: Page) => page.locator('#notice-text');
const undo = (page: Page) => page.getByRole('button', { name: 'Undo' }).click();
const backToList = async (page: Page) => {
  await page.getByRole('button', { name: 'Back' }).click();
  await listShown(page);
};
const openFromList = async (page: Page, name: string) => {
  await page.getByRole('button', { name }).click();
  await drawingShown(page);
};

async function newPerson(browser: Browser, info: TestInfo): Promise<Page> {
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const ctx = await browser.newContext(use);
  await fake.attach(ctx);
  return ctx.newPage();
}

/** A line of `n` sharp turns, so that no point can be dropped and a low split limit has to split it. */
async function zigzag(page: Page, n = 800, fy = 0.5) {
  const a = await at(page, 0.1, fy);
  const w = (await paperBox(page)).width;
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= n; i++) await page.mouse.move(a.x + i * ((w * 0.8) / n), a.y + (i % 2 ? -1 : 1) * w * 0.12);
  await page.mouse.up();
}

const wavy = async (page: Page, fy = 0.5) => {
  const o = await at(page, 0.1, fy);
  const w = (await paperBox(page)).width;
  await page.mouse.move(o.x, o.y);
  await page.mouse.down();
  for (let i = 1; i <= 160; i++) await page.mouse.move(o.x + i * ((w * 0.8) / 160), o.y + Math.sin(i / 18) * w * 0.1);
  await page.mouse.up();
};

const isRed = (c: number[]) => c[0] > 200 && c[1] < 90 && c[2] < 90;
const isBlue = (c: number[]) => c[2] > 180 && c[0] < 80;
const isGreen = (c: number[]) => c[1] > 130 && c[0] < 100 && c[2] < 100;
const isBlack = (c: number[]) => c.every((v) => v < 40);

test.describe('local page', () => {
  test('?local makes no requests to the server', async ({ page }) => {
    await page.goto('/?local');
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await page.reload();
    await expect(page.locator('#paper')).toBeVisible();
    expect(fake.calls).toEqual([]);
    await expect(page.getByRole('button', { name: 'Back' })).toBeHidden();
  });
});

test.describe('signing in', () => {
  test('nothing is sent to the server until a nickname is submitted', async ({ page }) => {
    await page.goto('/' + Q);
    await expect(page.getByRole('heading', { name: 'Choose a nickname' })).toBeVisible();
    expect(fake.calls).toEqual([]);
    await page.getByLabel('Nickname').fill('Ann');
    await page.getByRole('button', { name: 'Continue' }).click();
    await listShown(page);
    expect(fake.calls.filter((c) => c.path === 'auth/signup')).toHaveLength(1);
    expect(fake.profiles.size).toBe(1);
  });

  test('a returning person is recognised and not signed in again @core', async ({ page }) => {
    await join(page, 'Ann');
    await listShown(page);
    await make(page, 'Sky');
    await page.goto('/' + Q);
    await listShown(page);
    await expect(page.getByRole('button', { name: /Sky/ })).toBeVisible();
    await expect(page.getByText('You are Ann')).toBeVisible();
    expect(fake.calls.filter((c) => c.path === 'auth/signup')).toHaveLength(1);
  });

  test('a stored sign-in without a nickname shows the form and does not sign in a second time', async ({ page }) => {
    await join(page, 'Ann');
    await listShown(page);
    fake.profiles.clear();
    await page.goto('/' + Q);
    await expect(page.getByRole('heading', { name: 'Choose a nickname' })).toBeVisible();
    await page.getByLabel('Nickname').fill('Ann again');
    await page.getByRole('button', { name: 'Continue' }).click();
    await listShown(page);
    expect(fake.calls.filter((c) => c.path === 'auth/signup')).toHaveLength(1);
    expect([...fake.profiles.values()].map((p) => p.nickname)).toEqual(['Ann again']);
  });

  test('a sign-in the server no longer knows is cleared and the form shown', async ({ page }) => {
    await join(page, 'Ann');
    await listShown(page);
    fake.deleteUser(fake.userByNickname('Ann'));
    await page.goto('/' + Q);
    await expect(page.getByRole('heading', { name: 'Choose a nickname' })).toBeVisible();
    await page.getByLabel('Nickname').fill('Ann');
    await page.getByRole('button', { name: 'Continue' }).click();
    await listShown(page);
    expect(fake.calls.filter((c) => c.path === 'auth/signup')).toHaveLength(2);
  });

  test('a person can change their nickname', async ({ page }) => {
    await join(page, 'Ann');
    await listShown(page);
    await page.getByRole('button', { name: 'Change nickname' }).click();
    await expect(page.getByLabel('Nickname')).toHaveValue('Ann');
    await page.getByLabel('Nickname').fill('Annie');
    await page.getByRole('button', { name: 'Save' }).click();
    await listShown(page);
    await expect(page.getByText('You are Annie')).toBeVisible();
    await page.reload();
    await expect(page.getByText('You are Annie')).toBeVisible();
    expect([...fake.profiles.values()].map((p) => p.nickname)).toEqual(['Annie']);
  });

  test('sign-in turned off on the server gets its own message', async ({ page }) => {
    fake.anonymousDisabled = true;
    await join(page, 'Ann');
    await expect(page.getByRole('alert')).toContainText('turned off on the server');
    await expect(page.getByRole('heading', { name: 'Choose a nickname' })).toBeVisible();
  });
});

test.describe('names', () => {
  test('HTML in a nickname and a drawing name is shown as text', async ({ page }) => {
    const nick = '<img src=x onerror="window.pwned=1">';
    const name = '<b>B</b><script>pwned=2</script>';
    await join(page, nick);
    await listShown(page);
    await expect(page.locator('.who strong')).toHaveText(nick);
    await make(page, name);
    await expect(page.locator('#title')).toHaveText(name);
    await backToList(page);
    await expect(page.locator('.drawings .name')).toHaveText(name);
    expect(await page.locator('img, b, script:not([type=module])').count()).toBe(0);
    expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
  });

  test('names are trimmed and held to 1 to 40 characters, counted as people count them', async ({ page }) => {
    await join(page, 'Ann');
    await listShown(page);
    const tryName = async (value: string) => {
      await page.getByLabel('Name for a new drawing').fill(value);
      await page.getByRole('button', { name: 'Create drawing' }).click();
    };
    const before = () => fake.rpcCalls('draw_create_canvas').length;
    for (const bad of ['', '   ', 'x'.repeat(41), '\u{1F600}'.repeat(41)]) {
      await tryName(bad);
      await expect(page.getByRole('alert')).toHaveText('Use 1 to 40 characters.');
    }
    expect(before()).toBe(0);
    // 40 characters, though twice that many UTF-16 units, is allowed.
    await tryName('\u{1F600}'.repeat(40));
    await drawingShown(page);
    expect(fake.canvasByName('\u{1F600}'.repeat(40))).toBeTruthy();
    await backToList(page);
    await tryName('  padded  ');
    await drawingShown(page);
    expect(fake.canvasByName('padded')).toBeTruthy();
    await backToList(page);
    await tryName('y'.repeat(40));
    await drawingShown(page);
  });

  test('a nickname is held to the same limits', async ({ page }) => {
    await page.goto('/' + Q);
    await page.getByLabel('Nickname').fill('n'.repeat(41));
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('alert')).toHaveText('Use 1 to 40 characters.');
    expect(fake.calls).toEqual([]);
  });

  test('the list says how many drawings are left near the limit, and why there can be no more', async ({ page }) => {
    await join(page, 'Ann');
    await listShown(page);
    await expect(page.getByText('You can make')).toHaveCount(0);
    const me = fake.userByNickname('Ann');
    for (let i = 0; i < 18; i++) fake.addCanvas(me, `Old ${i}`);
    // A drawing somebody else made does not count.
    const bobs = fake.addCanvas('bob', 'From Bob');
    fake.members.push({ canvas_id: bobs, user_id: me });
    await page.reload();
    await expect(page.getByText('You can make 2 more.')).toBeVisible();
    // One is made on another tab, so this list is out of date and the server has to refuse.
    fake.addCanvas(me, 'Old 18');
    fake.addCanvas(me, 'Old 19');
    await page.getByLabel('Name for a new drawing').fill('One too many');
    await page.getByRole('button', { name: 'Create drawing' }).click();
    await expect(page.getByRole('alert')).toHaveText('You can make at most 20 drawings.');
    await page.reload();
    await expect(page.getByText('You have made 20 drawings')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create drawing' })).toHaveCount(0);
    await openFromList(page, 'Old 3');
  });

  test('used-up space is explained when creating and when drawing', async ({ page }) => {
    await start(page);
    fake.full = true;
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await expect(status(page)).toContainText('The space for this test is used up');
    expect(px(await shot(page), 0.5, 0.5).every((v) => v > 240)).toBe(true);
    await backToList(page);
    await page.getByLabel('Name for a new drawing').fill('More');
    await page.getByRole('button', { name: 'Create drawing' }).click();
    await expect(page.getByRole('alert')).toContainText('The space for this test is used up');
  });
});

test.describe('a saved drawing', () => {
  test('draw, reload and see the identical picture', async ({ page }) => {
    const id = await start(page);
    await pick(page, 'Red');
    await drag(page, [0.2, 0.3], [0.8, 0.3]);
    await pick(page, 'Large pen');
    await wavy(page, 0.6);
    await pick(page, 'Eraser');
    await drag(page, [0.5, 0.2], [0.5, 0.8]);
    await saved(id).toBe(3);
    const before = await shot(page);
    await page.reload();
    await drawingShown(page);
    await expect(page.locator('#title')).toHaveText('Sky');
    const after = await shot(page);
    expect(maxDiff(before, after)).toBe(0);
  });

  test('the address reopens the drawing and Back returns to the list', async ({ page }) => {
    const id = await start(page);
    expect(page.url()).toContain(`#/d/${id}`);
    await page.goBack();
    await listShown(page);
    await page.goForward();
    await drawingShown(page);
    await backToList(page);
    await page.goto('/' + Q + `#/d/${id}`);
    await drawingShown(page);
    // Opened straight from the address there is no list behind it, so Back still leads there.
    await backToList(page);
  });

  test('a second person sees neither the drawing in a list nor by its address', async ({ page, browser }, info) => {
    const id = await start(page);
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await saved(id).toBe(1);
    const other = await newPerson(browser, info);
    await join(other, 'Bob', Q, `#/d/${id}`);
    await expect(other.getByRole('heading', { name: 'Drawing not found' })).toBeVisible();
    await other.getByRole('button', { name: 'My drawings' }).click();
    await listShown(other);
    await expect(other.getByText('A fresh sketchbook')).toBeVisible();
    await expect(other.getByRole('button', { name: /Sky/ })).toHaveCount(0);
    await other.context().close();
  });

  test('an unknown address gives a message and a way back', async ({ page }) => {
    await join(page, 'Ann', Q, '#/d/not-an-id');
    await expect(page.getByRole('heading', { name: 'Drawing not found' })).toBeVisible();
    await page.getByRole('button', { name: 'My drawings' }).click();
    await listShown(page);
  });

  test('over 1000 lines load completely and in order', async ({ page }) => {
    const id = await start(page);
    const me = fake.userByNickname('Ann');
    const dot = (x: number, y: number, colour: string, width = 220) => ({ points: [x, y, 0, x, y, 0], colour, width });
    const rows = [dot(3000, 3000, '#000000')];
    for (let i = 2; i <= 1500; i++) {
      if (i === 1000) rows.push(dot(7000, 3000, '#1e88e5'));
      else if (i === 1001) rows.push(dot(3000, 3000, '#e53935'));
      else if (i === 1500) rows.push(dot(5000, 7000, '#43a047'));
      else rows.push(dot(200 + ((i * 37) % 9600), 9600, '#000000', 40));
    }
    for (const r of rows) fake.insertStroke(id, me, r);
    // One that was undone must not come back.
    const gone = fake.insertStroke(id, me, dot(7000, 7000, '#e53935'));
    Object.assign(gone, { deleted: true, points: [] });
    await page.reload();
    await drawingShown(page);
    const s = await shot(page);
    expect(isRed(px(s, 0.3, 0.3))).toBe(true);
    expect(isBlue(px(s, 0.7, 0.3))).toBe(true);
    expect(isGreen(px(s, 0.5, 0.7))).toBe(true);
    expect(isRed(px(s, 0.7, 0.7))).toBe(false);
    const pages = fake.calls.filter((c) => c.path === 'rest/draw_strokes' && c.query.get('position')?.startsWith('gt.'));
    expect(pages.length).toBeGreaterThanOrEqual(2);
  });
});

test.describe('saving', () => {
  test('a reply that is lost leads to one stroke only', async ({ page }) => {
    const id = await start(page);
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'lose' }, 2);
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await saved(id).toBe(1);
    await expect.poll(() => fake.rpcCalls('draw_save_stroke').length).toBe(3);
    await expect(status(page)).toHaveText('');
    expect(fake.strokes).toHaveLength(1);
  });

  test('a line is also kept when the connection fails before the server sees it', async ({ page }) => {
    const id = await start(page);
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'abort' }, 3);
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await saved(id).toBe(1);
    expect(fake.strokes).toHaveLength(1);
  });

  test('undo, then reload, stays undone', async ({ page }) => {
    const id = await start(page);
    await drag(page, [0.2, 0.3], [0.8, 0.3]);
    await pick(page, 'Red');
    await drag(page, [0.2, 0.6], [0.8, 0.6]);
    await saved(id).toBe(2);
    const one = await shot(page);
    await undo(page);
    await saved(id).toBe(1);
    await page.reload();
    await drawingShown(page);
    const after = await shot(page);
    expect(maxDiff(one, after)).toBeGreaterThan(50);
    expect(isRed(px(after, 0.5, 0.6))).toBe(false);
    expect(px(after, 0.5, 0.3).every((v) => v < 100)).toBe(true);
    // The line left after the reload can itself be undone, from the list the server gave.
    await undo(page);
    await saved(id).toBe(0);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  test('undo while the save is still on its way waits behind the save', async ({ page }) => {
    const id = await start(page);
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'delay', ms: 700 }, 1);
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await undo(page);
    // At once the line is off the screen.
    expect(px(await shot(page), 0.5, 0.5).every((v) => v > 240)).toBe(true);
    await expect.poll(() => fake.rpcCalls('draw_undo_line').length).toBe(1);
    const order = fake.calls.filter((c) => /^rpc\/draw_(save_stroke|undo_line)$/.test(c.path)).map((c) => c.path);
    expect(order.slice(-2)).toEqual(['rpc/draw_save_stroke', 'rpc/draw_undo_line']);
    expect(fake.live(id)).toHaveLength(0);
    await page.reload();
    await drawingShown(page);
    expect(px(await shot(page), 0.5, 0.5).every((v) => v > 240)).toBe(true);
  });

  test('a line still waiting in the queue is dropped by undo, and the one in front of it is saved', async ({ page }) => {
    const id = await start(page);
    const outage = fake.inject(() => true, { kind: 'abort' });
    await drag(page, [0.2, 0.3], [0.8, 0.3]);
    await pick(page, 'Red');
    await drag(page, [0.2, 0.6], [0.8, 0.6]);
    await undo(page);
    outage.clear();
    await saved(id).toBe(1);
    await expect(status(page)).toHaveText('');
    expect(fake.live(id)[0].colour).toBe('#000000');
    expect(fake.rpcCalls('draw_undo_line')).toHaveLength(0);
    expect(fake.strokes).toHaveLength(1);
  });

  test('a split line is saved in parts and one undo takes all of them back', async ({ page }) => {
    await page.goto('/' + Q + '&splitPoints=12');
    await page.getByLabel('Nickname').fill('Ann');
    await page.getByRole('button', { name: 'Continue' }).click();
    await listShown(page);
    await make(page, 'Sky');
    const id = fake.canvasByName('Sky').id;
    await wavy(page);
    await expect.poll(() => fake.strokes.length).toBeGreaterThanOrEqual(3);
    const parts = fake.strokes.filter((s) => s.canvas_id === id);
    expect(parts.map((p) => p.part)).toEqual(parts.map((_, i) => i));
    expect(new Set(parts.map((p) => p.group_id)).size).toBe(1);
    expect(parts[0].group_id).toBe(parts[0].id);
    const drawn = await shot(page);
    await page.reload();
    await drawingShown(page);
    expect(maxDiff(drawn, await shot(page))).toBe(0);
    await undo(page);
    await expect.poll(() => fake.live(id).length).toBe(0);
    await page.reload();
    await drawingShown(page);
    expect(px(await shot(page), 0.5, 0.5).every((v) => v > 240)).toBe(true);
  });

  test('too fast: lines are kept, retried and saved in the order they were drawn', async ({ page }) => {
    const id = await start(page);
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'status', status: 429, body: { code: 'PT429', message: 'too_fast' } }, 5);
    for (const fy of [0.2, 0.35, 0.5, 0.65, 0.8]) await drag(page, [0.2, fy], [0.8, fy], 6);
    await saved(id).toBe(5);
    const ys = fake.live(id).map((s) => s.points[1]);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
    expect(new Set(fake.live(id).map((s) => s.id)).size).toBe(5);
    await expect(status(page)).toHaveText('');
  });

  test('the real per-minute limit is handled the same way', async ({ page }) => {
    const id = await start(page);
    fake.perMinute = 2;
    for (const fy of [0.25, 0.5, 0.75]) await drag(page, [0.2, fy], [0.8, fy], 6);
    await saved(id).toBe(2);
    await expect.poll(() => fake.rpcCalls('draw_save_stroke').filter((c) => c.user).length).toBeGreaterThan(3);
    await expect(status(page)).toContainText('Too many requests');
    fake.perMinute = 300;
    await saved(id).toBe(3);
  });

  test('a refused line disappears with a message and the next ones are saved', async ({ page }) => {
    const id = await start(page);
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'status', status: 400, body: { code: 'PT400', message: 'bad_stroke' } }, 1);
    await drag(page, [0.2, 0.3], [0.8, 0.3]);
    await expect(status(page)).toContainText('could not be saved and was removed');
    expect(px(await shot(page), 0.5, 0.3).every((v) => v > 240)).toBe(true);
    await pick(page, 'Red');
    await drag(page, [0.2, 0.6], [0.8, 0.6]);
    await saved(id).toBe(1);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
    // The removed line is not in the undo list: one undo takes the red one and nothing is left to undo.
    await undo(page);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
    await saved(id).toBe(0);
  });

  test('a line refused part-way is removed whole, and the parts already saved are taken back', async ({ page }) => {
    await page.goto('/' + Q + '&splitPoints=12');
    await page.getByLabel('Nickname').fill('Ann');
    await page.getByRole('button', { name: 'Continue' }).click();
    await listShown(page);
    await make(page, 'Sky');
    const id = fake.canvasByName('Sky').id;
    fake.inject((r) => r.path === 'rpc/draw_save_stroke' && r.body.part === 2, { kind: 'status', status: 400, body: { code: 'PT400', message: 'bad_stroke' } });
    await wavy(page);
    await expect(status(page)).toContainText('could not be saved');
    expect(px(await shot(page), 0.5, 0.5).every((v) => v > 240)).toBe(true);
    await expect.poll(() => fake.rpcCalls('draw_undo_line').length).toBe(1);
    expect(fake.live(id)).toHaveLength(0);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });

  test('a full drawing refuses the line and says so', async ({ page }) => {
    const id = await start(page);
    fake.maxStrokes = 1;
    await drag(page, [0.2, 0.3], [0.8, 0.3]);
    await saved(id).toBe(1);
    await drag(page, [0.2, 0.6], [0.8, 0.6]);
    await expect(status(page)).toContainText('This drawing is full');
    expect(px(await shot(page), 0.5, 0.6).every((v) => v > 240)).toBe(true);
    expect(px(await shot(page), 0.5, 0.3).every((v) => v < 100)).toBe(true);
  });

  test('a sign-in that ran out is refreshed and the saving goes on', async ({ page }) => {
    const id = await start(page);
    fake.expireTokens();
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await saved(id).toBe(1);
    expect(fake.calls.filter((c) => c.path === 'auth/token').length).toBeGreaterThanOrEqual(1);
  });

  test('"Saving…" shows only when saving takes a while, and a line kept on the phone can be closed on', async ({ page }) => {
    const id = await start(page);
    await drag(page, [0.2, 0.3], [0.8, 0.3]);
    await saved(id).toBe(1);
    await expect(status(page)).toHaveText('');
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'delay', ms: 1200 }, 1);
    await drag(page, [0.2, 0.6], [0.8, 0.6]);
    await expect(status(page)).toHaveText('Saving…');
    // Unsent, but stored: a later visit would send it, so there is nothing to warn about.
    expect(
      await page.evaluate(() => {
        const e = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(e);
        return e.defaultPrevented;
      }),
    ).toBe(false);
    await saved(id).toBe(2);
    await expect(status(page)).toHaveText('');
    expect(
      await page.evaluate(() => {
        const e = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(e);
        return e.defaultPrevented;
      }),
    ).toBe(false);
  });
});

test.describe('several drawings', () => {
  test('leaving or switching during a slow load mixes nothing', async ({ page }) => {
    await start(page, 'Ann', 'First');
    await pick(page, 'Red');
    await drag(page, [0.2, 0.3], [0.8, 0.3]);
    await saved(fake.canvasByName('First').id).toBe(1);
    await backToList(page);
    await make(page, 'Second');
    const second = fake.canvasByName('Second').id;
    await pick(page, 'Large pen');
    await pick(page, 'Blue');
    await drag(page, [0.2, 0.7], [0.8, 0.7]);
    await saved(second).toBe(1);
    const picture = await shot(page);
    await backToList(page);
    // Opening First is slow; Second is opened before it answers.
    fake.inject((r) => r.path === 'rest/draw_strokes', { kind: 'delay', ms: 1200 }, 1);
    await page.getByRole('button', { name: /First/ }).click();
    await expect(page.locator('#loading')).toBeVisible();
    await page.goBack();
    await listShown(page);
    await openFromList(page, 'Second');
    expect(maxDiff(picture, await shot(page))).toBe(0);
    await page.waitForTimeout(1500);
    expect(maxDiff(picture, await shot(page))).toBe(0);
    // Nothing can be drawn while loading, and what is drawn after goes to the drawing on screen.
    await pick(page, 'Green');
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await saved(second).toBe(2);
    expect(fake.live(fake.canvasByName('First').id)).toHaveLength(1);
  });

  test('the canvas cannot be drawn on while a drawing loads', async ({ page }) => {
    const id = await start(page);
    fake.inject((r) => r.path === 'rest/draw_strokes', { kind: 'delay', ms: 800 }, 1);
    await page.reload();
    await expect(page.locator('#loading')).toBeVisible();
    await drag(page, [0.2, 0.5], [0.8, 0.5]).catch(() => {});
    await drawingShown(page);
    expect(px(await shot(page), 0.5, 0.5).every((v) => v > 240)).toBe(true);
    await page.waitForTimeout(300);
    expect(fake.live(id)).toHaveLength(0);
  });

  test('leaving while a line is still being saved loses nothing and puts nothing in the next drawing', async ({ page }) => {
    const a = await start(page, 'Ann', 'First');
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'delay', ms: 1200 }, 1);
    await pick(page, 'Red');
    await drag(page, [0.2, 0.4], [0.8, 0.4]);
    await backToList(page);
    await make(page, 'Second');
    const b = fake.canvasByName('Second').id;
    const blank = await shot(page);
    await pick(page, 'Blue');
    await drag(page, [0.2, 0.7], [0.8, 0.7]);
    await saved(b).toBe(1);
    await saved(a).toBe(1);
    expect(fake.live(b)).toHaveLength(1);
    expect(fake.live(a)[0].colour).toBe('#e53935');
    expect(fake.live(b)[0].colour).toBe('#1e88e5');
    expect(maxDiff(blank, await shot(page))).toBeGreaterThan(50);
    expect(px(await shot(page), 0.5, 0.4).every((v) => v > 240)).toBe(true);
  });

  test('coming back to a drawing whose line is still unsent shows it once, and the undo works', async ({ page }) => {
    const id = await start(page, 'Ann', 'First');
    const outage = fake.inject(fake.rpc('draw_save_stroke'), { kind: 'abort' });
    await pick(page, 'Red');
    await drag(page, [0.2, 0.4], [0.8, 0.4]);
    await backToList(page);
    await openFromList(page, 'First');
    expect(isRed(px(await shot(page), 0.5, 0.4))).toBe(true);
    outage.clear();
    await saved(id).toBe(1);
    await expect(status(page)).toHaveText('');
    await backToList(page);
    await openFromList(page, 'First');
    await undo(page);
    await saved(id).toBe(0);
  });
});

test.describe('reopening a drawing while its queue empties', () => {
  const PATIENT = Q.replace('requestTimeoutMs=2500', 'requestTimeoutMs=15000');
  // The list of lines is read before the queued change lands and arrives after it. The waits are
  // long enough for a busy computer to get back to the drawing in time.
  test('a line saved meanwhile is still shown', async ({ page }) => {
    const id = await start(page, 'Ann', 'Sky', PATIENT);
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'delay', ms: 4000 }, 1);
    await pick(page, 'Red');
    await drag(page, [0.2, 0.4], [0.8, 0.4]);
    await backToList(page);
    const read = fake.inject((r) => r.path === 'rest/draw_strokes', { kind: 'late', ms: 5000 }, 1);
    await page.getByRole('button', { name: /Sky/ }).click();
    await expect.poll(() => read.hits).toBe(1);
    expect(fake.live(id)).toHaveLength(0);
    await expect(page.locator('#loading')).toBeHidden({ timeout: 15_000 });
    await drawingShown(page);
    expect(fake.live(id)).toHaveLength(1);
    expect(isRed(px(await shot(page), 0.5, 0.4))).toBe(true);
    await undo(page);
    await saved(id).toBe(0);
  });

  test('a line undone meanwhile stays away', async ({ page }) => {
    const id = await start(page, 'Ann', 'Sky', PATIENT);
    await pick(page, 'Red');
    await drag(page, [0.2, 0.4], [0.8, 0.4]);
    await saved(id).toBe(1);
    fake.inject(fake.rpc('draw_undo_line'), { kind: 'delay', ms: 4000 }, 1);
    await undo(page);
    await backToList(page);
    const read = fake.inject((r) => r.path === 'rest/draw_strokes', { kind: 'late', ms: 5000 }, 1);
    await page.getByRole('button', { name: /Sky/ }).click();
    await expect.poll(() => read.hits).toBe(1);
    expect(fake.live(id)).toHaveLength(1);
    await expect(page.locator('#loading')).toBeHidden({ timeout: 15_000 });
    await drawingShown(page);
    expect(fake.live(id)).toHaveLength(0);
    expect(px(await shot(page), 0.5, 0.4).every((v) => v > 240)).toBe(true);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });
});

test.describe('the server does not answer', () => {
  test('an outage while the sign-in is being refreshed does not sign the person out', async ({ page, browserName }) => {
    // The sign-in library keeps trying for up to 30 seconds before it reports the outage, and then
    // refuses to try again for 60. Once is enough for a test this slow.
    test.skip(browserName !== 'chromium');
    test.setTimeout(150000);
    const id = await start(page);
    fake.expireTokens();
    const outage = fake.inject((r) => r.path === 'auth/token', { kind: 'abort' });
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await expect(status(page)).toContainText('not answering', { timeout: 45000 });
    outage.clear();
    await expect.poll(() => fake.live(id).length, { timeout: 75000 }).toBe(1);
    await expect(status(page)).toHaveText('');
  });

  test('a reply that stops half-way counts as no answer', async ({ page }) => {
    await start(page);
    await page.addInitScript(() => {
      const real = window.fetch;
      window.fetch = async (input, init) => {
        const res = await real(input, init);
        if (!String(input).includes('/draw_strokes')) return res;
        const stalled = new ReadableStream({
          start: (c) => {
            c.enqueue(new TextEncoder().encode('['));
            init?.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
          },
        });
        return new Response(stalled, { status: 200, headers: { 'content-type': 'application/json' } });
      };
    });
    await page.reload();
    await expect(page.getByText('The test server is not answering')).toBeVisible({ timeout: 8000 });
  });

  for (const [label, fault] of [
    ['a paused project (540)', { kind: 'status', status: 540 }],
    ['a failed connection', { kind: 'abort' }],
    ['an answer that never comes', { kind: 'delay', ms: 8000 }],
  ] as const) {
    test(`${label} gives the paused message at the start, and Try again works`, async ({ page }) => {
      await join(page, 'Ann');
      await listShown(page);
      const outage = fake.inject(() => true, fault);
      await page.goto('/' + Q);
      await expect(page.getByText('The test server is not answering')).toBeVisible({ timeout: 8000 });
      await expect(page.getByText('may be paused')).toBeVisible();
      outage.clear();
      await page.getByRole('button', { name: 'Try again' }).click();
      await listShown(page);
    });
  }

  test('it also shows when a drawing is opened, and when a line cannot be saved', async ({ page }) => {
    const id = await start(page, 'Ann', 'Sky', WAIT);
    await backToList(page);
    const outage = fake.inject((r) => r.path.startsWith('rest/'), { kind: 'status', status: 540 });
    await page.getByRole('button', { name: /Sky/ }).click().catch(() => {});
    await expect(page.getByText('The test server is not answering')).toBeVisible();
    outage.clear();
    await page.getByRole('button', { name: 'Try again' }).click();
    await drawingShown(page);
    const down = fake.inject(fake.rpc('draw_save_stroke'), { kind: 'status', status: 540 });
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await expect(status(page)).toContainText('The test server is not answering');
    await expect(status(page)).toContainText('may be paused');
    down.clear();
    await page.getByRole('button', { name: 'Try again' }).click();
    await saved(id).toBe(1);
    await expect(status(page)).toHaveText('');
  });

  test('being offline is said to be offline', async ({ page }) => {
    const id = await start(page, 'Ann', 'Sky', WAIT);
    await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true }));
    const outage = fake.inject(() => true, { kind: 'abort' });
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await expect(status(page)).toContainText('You are offline');
    outage.clear();
    await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { get: () => true, configurable: true }));
    await page.getByRole('button', { name: 'Try again' }).click();
    await saved(id).toBe(1);
  });
});

test.describe('the settings row', () => {
  const longest = async (page: Page, id: string) =>
    Math.max(0, ...fake.strokes.filter((s) => s.canvas_id === id).map((s) => s.points.length / 3));

  test('the split size comes from the row', async ({ page }) => {
    test.slow(); // 800 turns of the pen.
    fake.settings.points_before_split = 300;
    const id = await start(page);
    await zigzag(page);
    await expect.poll(() => fake.strokes.length).toBeGreaterThanOrEqual(3);
    expect(await longest(page, id)).toBeLessThanOrEqual(300);
    expect(await longest(page, id)).toBeGreaterThan(150);
  });

  test('bad values are ignored, the last good row is remembered, and a failed read does not stop opening', async ({ page }) => {
    test.slow();
    fake.settings.points_before_split = 300;
    const id = await start(page);
    // A value outside what the database allows, and one of the wrong kind.
    fake.settings.points_before_split = 9999;
    fake.settings.longest_replay_seconds = 'soon';
    await page.reload();
    await drawingShown(page);
    await zigzag(page, 800, 0.3);
    await expect.poll(() => fake.strokes.length).toBeGreaterThanOrEqual(3);
    expect(await longest(page, id)).toBeLessThanOrEqual(300);
    // Reading the row fails altogether.
    fake.inject((r) => r.path === 'rest/draw_settings', { kind: 'status', status: 540 });
    await page.reload();
    await drawingShown(page);
    const before = fake.strokes.length;
    await zigzag(page, 800, 0.7);
    await expect.poll(() => fake.strokes.length).toBeGreaterThan(before + 2);
    expect(await longest(page, id)).toBeLessThanOrEqual(300);
  });

  test('with no row to read at all the built-in values are used', async ({ page }) => {
    fake.inject((r) => r.path === 'rest/draw_settings', { kind: 'status', status: 500 });
    const id = await start(page);
    await zigzag(page, 600);
    await saved(id).toBe(1);
    expect(fake.live(id)[0].points.length / 3).toBeGreaterThan(300);
  });

  test('the URL still wins over the row', async ({ page }) => {
    fake.settings.points_before_split = 5000;
    await page.goto('/' + Q + '&splitPoints=250');
    await page.getByLabel('Nickname').fill('Ann');
    await page.getByRole('button', { name: 'Continue' }).click();
    await listShown(page);
    await make(page, 'Sky');
    const id = fake.canvasByName('Sky').id;
    await zigzag(page, 600);
    await expect.poll(() => fake.strokes.length).toBeGreaterThanOrEqual(3);
    expect(await longest(page, id)).toBeLessThanOrEqual(250);
  });

  /** A line drawn slowly for about 4 seconds, then how long its replay takes. */
  const replayTime = async (page: Page) => {
    await drag(page, [0.2, 0.4], [0.8, 0.6], 16, 250);
    const t = Date.now();
    await pressReplay(page);
    await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible();
    await openMore(page);
    await expect(page.getByRole('button', { name: 'Replay' })).toBeVisible({ timeout: 20000 });
    return Date.now() - t;
  };

  test('the longest replay comes from the row', async ({ page }) => {
    fake.settings.longest_replay_seconds = 2;
    await start(page);
    expect(await replayTime(page)).toBeLessThan(3300);
  });

  test('0 turns off automatic replay but the Replay button keeps the 15 seconds', async ({ page }) => {
    fake.settings.longest_replay_seconds = 0;
    await start(page);
    expect(await replayTime(page)).toBeGreaterThan(3500);
  });
});
