import { test, expect as baseExpect, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { FakeSupabase } from './fake-supabase';
import { drag, isWhite, maxDiff, paperBox, pick, px, shot } from './helpers';

// Screenshots of several browsers on a busy computer are slow. A failing test still fails, only later.
const expect = baseExpect.configure({ timeout: 15000 });
test.describe.configure({ timeout: 60000 });

// The regular check stays far apart, so only what the tests are about can make the page ask.
const QUERY = '/?retryBaseMs=50&retryMaxMs=200&statusDelayMs=150&requestTimeoutMs=2500&liveRetryMs=50';

let fake: FakeSupabase;
let crashes: string[];
let people: BrowserContext[] = [];
test.beforeEach(() => {
  fake = new FakeSupabase();
  fake.approveNewPeople = true;
  crashes = [];
});
// The page must never throw an error nobody handled, with or without a connection or storage.
test.afterEach(async () => {
  await Promise.all(people.splice(0).map((c) => c.close()));
  expect(crashes).toEqual([]);
});

const listShown = (page: Page) => expect(page.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
const drawingShown = async (page: Page) => {
  await expect(page.locator('#paper')).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
};
const openDrawing = async (page: Page, id: string) => {
  await page.evaluate((h) => (location.hash = h), `#/d/${id}`);
  await drawingShown(page);
};
const watchCrashes = (page: Page) => page.on('pageerror', (e) => crashes.push(e.message));

/** A new phone, signed in as `nickname` and on the list. `before` runs ahead of the page's own code. */
async function newPerson(browser: Browser, info: TestInfo, nickname: string, extra = '', before?: () => void): Promise<Page> {
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const ctx = await browser.newContext(use);
  people.push(ctx);
  await fake.attach(ctx);
  if (before) await ctx.addInitScript(before);
  const page = await ctx.newPage();
  watchCrashes(page);
  await page.goto(QUERY + extra);
  await page.getByLabel('Nickname').fill(nickname);
  await page.getByRole('button', { name: 'Continue' }).click();
  await listShown(page);
  return page;
}

/** Ann makes "Sky" and has it open. */
async function artist(browser: Browser, info: TestInfo, extra = '', before?: () => void) {
  const ann = await newPerson(browser, info, 'Ann', extra, before);
  await ann.getByLabel('Name for a new drawing').fill('Sky');
  await ann.getByRole('button', { name: 'Create drawing' }).click();
  await drawingShown(ann);
  return { ann, id: fake.canvasByName('Sky').id, annId: fake.userByNickname('Ann') };
}

async function friend(browser: Browser, info: TestInfo, id: string, nickname: string): Promise<Page> {
  const page = await newPerson(browser, info, nickname);
  fake.join(id, fake.userByNickname(nickname));
  await openDrawing(page, id);
  return page;
}

const label = (page: Page) => page.locator('#offline');
const note = (page: Page) => page.locator('#notice-text');
const undo = (page: Page) => page.getByRole('button', { name: 'Undo' });
/** A line across the drawing at height `fy`. */
const line = (page: Page, fy: number) => drag(page, [0.2, fy], [0.8, fy], 8);
const inked = async (page: Page, fy: number) => !isWhite(px(await shot(page), 0.5, fy));
const same = (a: Page, b: Page) => expect.poll(async () => maxDiff(await shot(a), await shot(b))).toBe(0);
const liveColours = (id: string) => fake.live(id).map((s) => s.colour);
const saves = () => fake.rpcCalls('draw_save_stroke');
const warns = (page: Page) =>
  page.evaluate(() => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
/** Waits until everything unsent is on the phone, which is when closing no longer warns. */
const stored = (page: Page) => expect.poll(() => warns(page)).toBe(false);
const comeOnline = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('online')));
/** How many lines the page keeps in storage. */
const kept = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open('draw-outbox');
        open.onsuccess = () => {
          const count = open.result.transaction('items').objectStore('items').count();
          count.onsuccess = () => {
            open.result.close();
            resolve(count.result);
          };
        };
      }),
  );

const RED = '#e53935';
const BLUE = '#1e88e5';
const GREEN = '#43a047';
const BLACK = '#000000';

/** Back to the list, which cannot be read while cut off. The address changes a moment after the click. */
async function backToList(page: Page) {
  await page.getByRole('button', { name: 'Back' }).click();
  await expect.poll(() => page.url()).not.toContain('#/d/');
}

/** Cuts Ann off, reloads her page into the "not answering" screen, and leaves it there. */
async function reloadCutOff(page: Page) {
  await stored(page);
  await page.reload();
  await expect(page.getByText('The test server is not answering')).toBeVisible();
}
/** The connection returns: the screen tries again by itself. */
async function reconnect(page: Page, user: string) {
  fake.restore(user);
  await comeOnline(page);
}

test.describe('drawing without a connection', () => {
  test('lines drawn offline survive a reload and arrive once, in order, the same for both people @core', async ({ browser }, info) => {
    const { ann, id, annId } = await artist(browser, info);
    const bob = await friend(browser, info, id, 'Bob');
    fake.cutOff(annId);
    await expect(label(ann)).toHaveText('Offline');
    await pick(ann, 'Red');
    await line(ann, 0.3);
    await pick(ann, 'Blue');
    await line(ann, 0.6);
    await pick(ann, 'Eraser');
    await drag(ann, [0.5, 0.2], [0.5, 0.8], 8);
    // The status notice lies over the top of the paper while offline; the picture under it is compared.
    await ann.addStyleTag({ content: '#notice { visibility: hidden }' });
    const drawn = await shot(ann);
    await reloadCutOff(ann);
    await expect(ann.getByText('Your unsent lines are kept on this phone.')).toBeVisible();
    expect(fake.live(id)).toHaveLength(0);
    await reconnect(ann, annId);
    await drawingShown(ann);
    await expect.poll(() => fake.live(id).length).toBe(3);
    expect(fake.live(id).map((s) => s.kind)).toEqual(['pen', 'pen', 'eraser']);
    expect(liveColours(id)).toEqual([RED, BLUE, '#ffffff']);
    expect(fake.strokes).toHaveLength(3);
    await expect(label(ann)).toHaveText('');
    await expect.poll(async () => maxDiff(drawn, await shot(ann))).toBe(0);
    await same(ann, bob);
    await ann.reload();
    await drawingShown(ann);
    await same(ann, bob);
    expect(maxDiff(drawn, await shot(ann))).toBe(0);
    await expect.poll(() => kept(ann)).toBe(0);
  });

  test('a save whose reply was lost is sent again by the next visit and appears once', async ({ browser }, info) => {
    const { ann, id } = await artist(browser, info);
    const lost = fake.inject(fake.rpc('draw_save_stroke'), { kind: 'lose' });
    await line(ann, 0.5);
    await expect.poll(() => fake.live(id).length).toBe(1);
    await stored(ann);
    const context = ann.context();
    await ann.close();
    lost.clear();
    const before = saves().length;
    const again = await context.newPage();
    watchCrashes(again);
    await again.goto(QUERY);
    await listShown(again);
    await expect.poll(() => saves().length).toBeGreaterThan(before);
    await expect.poll(() => kept(again)).toBe(0);
    expect(fake.strokes).toHaveLength(1);
    await openDrawing(again, id);
    expect(await inked(again, 0.5)).toBe(true);
  });

  test('lines undone while offline stay gone after a reload, saved before or never sent', async ({ browser }, info) => {
    const { ann, id, annId } = await artist(browser, info);
    const bob = await friend(browser, info, id, 'Bob');
    await line(ann, 0.2);
    await expect.poll(() => fake.live(id).length).toBe(1);
    fake.cutOff(annId);
    await pick(ann, 'Red');
    await line(ann, 0.4);
    await pick(ann, 'Green');
    await line(ann, 0.6);
    // Green was never sent, red was tried, black is saved.
    for (let i = 0; i < 3; i++) await undo(ann).click();
    await pick(ann, 'Blue');
    await line(ann, 0.8);
    await reloadCutOff(ann);
    // Slow, so the drawing is read while the saved line is still in it.
    fake.inject(fake.rpc('draw_undo_line'), { kind: 'delay', ms: 1500 }, 1);
    await reconnect(ann, annId);
    await drawingShown(ann);
    for (const fy of [0.2, 0.4, 0.6]) expect(await inked(ann, fy)).toBe(false);
    await expect.poll(() => liveColours(id)).toEqual([BLUE]);
    await expect.poll(() => kept(ann)).toBe(0);
    expect(fake.strokes.map((s) => s.colour)).not.toContain(GREEN);
    for (const fy of [0.2, 0.4, 0.6]) expect(await inked(ann, fy)).toBe(false);
    await same(ann, bob);
  });

  test('a restored line can be undone', async ({ browser }, info) => {
    const { ann, id, annId } = await artist(browser, info);
    fake.cutOff(annId);
    await pick(ann, 'Red');
    await line(ann, 0.3);
    await pick(ann, 'Blue');
    await line(ann, 0.6);
    await reloadCutOff(ann);
    // Back again, but saving still fails, so both lines are waiting when the drawing opens.
    const outage = fake.inject(fake.rpc('draw_save_stroke'), { kind: 'abort' });
    await reconnect(ann, annId);
    await drawingShown(ann);
    expect(await inked(ann, 0.3)).toBe(true);
    expect(await inked(ann, 0.6)).toBe(true);
    await undo(ann).click();
    expect(await inked(ann, 0.6)).toBe(false);
    outage.clear();
    await expect.poll(() => kept(ann)).toBe(0);
    expect(liveColours(id)).toEqual([RED]);
    expect(fake.strokes).toHaveLength(1);
    await ann.reload();
    await drawingShown(ann);
    expect(await inked(ann, 0.3)).toBe(true);
    expect(await inked(ann, 0.6)).toBe(false);
  });

  test('a restored line the server refuses goes away with a message on the list, and later ones are saved', async ({ browser }, info) => {
    const { ann, id, annId } = await artist(browser, info);
    fake.cutOff(annId);
    await pick(ann, 'Red');
    await line(ann, 0.3);
    await pick(ann, 'Blue');
    await line(ann, 0.6);
    await backToList(ann);
    await reloadCutOff(ann);
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'status', status: 400, body: { code: 'PT400', message: 'bad_stroke' } }, 1);
    await reconnect(ann, annId);
    await listShown(ann);
    await expect(note(ann)).toContainText('could not be saved and was removed');
    await expect(ann.locator('#notice')).toHaveAttribute('data-empty', 'false');
    await expect(note(ann)).toBeInViewport();
    await expect.poll(() => liveColours(id)).toEqual([BLUE]);
    await openDrawing(ann, id);
    expect(await inked(ann, 0.3)).toBe(false);
    expect(await inked(ann, 0.6)).toBe(true);
  });

  test('lines of a drawing that is not opened again are sent from the list', async ({ browser }, info) => {
    const { ann, id, annId } = await artist(browser, info);
    fake.cutOff(annId);
    await line(ann, 0.4);
    await line(ann, 0.6);
    await backToList(ann);
    await reloadCutOff(ann);
    const reads = () => fake.calls.filter((c) => c.path === 'rest/draw_strokes').length;
    const before = reads();
    await reconnect(ann, annId);
    await listShown(ann);
    await expect.poll(() => fake.live(id).length).toBe(2);
    const ys = fake.live(id).map((s) => s.points[1]);
    expect(ys[0]).toBeLessThan(ys[1]);
    expect(reads()).toBe(before);
  });

  test('lines drawn offline arrive although two others hold both places', async ({ browser }, info) => {
    const { ann, id, annId } = await artist(browser, info);
    const bob = await friend(browser, info, id, 'Bob');
    const cat = await friend(browser, info, id, 'Cat');
    fake.cutOff(annId);
    await line(bob, 0.2);
    await line(cat, 0.3);
    await expect.poll(() => fake.holders(id)).toEqual(['Bob', 'Cat']);
    await pick(ann, 'Red');
    await line(ann, 0.6);
    await line(ann, 0.7);
    fake.restore(annId);
    await expect.poll(() => fake.live(id).filter((s) => s.author_id === annId).length).toBe(2);
    expect(fake.holders(id)).toEqual(['Bob', 'Cat']);
    await same(ann, bob);
  });

  test('a connection that returns unannounced sends what is waiting at once', async ({ browser }, info) => {
    // Retries so far apart that only being woken can send the line in time.
    const { ann, id, annId } = await artist(browser, info, '&retryBaseMs=40000&retryMaxMs=40000');
    await expect.poll(() => fake.joined(id)).toBe(1);
    fake.cutOff(annId);
    await line(ann, 0.5);
    // The page has seen the save fail and is waiting; before that there is nothing to wake.
    await expect(note(ann)).toContainText('not answering');
    fake.restore(annId);
    await expect.poll(() => fake.live(id).length).toBe(1);
  });

  test('a line dealt with by another tab is not sent again', async ({ browser }, info) => {
    const { ann, id, annId } = await artist(browser, info);
    fake.cutOff(annId);
    await line(ann, 0.5);
    await reloadCutOff(ann);
    const outage = fake.inject(fake.rpc('draw_save_stroke'), { kind: 'abort' });
    await reconnect(ann, annId);
    await drawingShown(ann);
    await expect.poll(() => outage.hits).toBeGreaterThan(0);
    await ann.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const open = indexedDB.open('draw-outbox');
          open.onsuccess = () => {
            const tx = open.result.transaction('items', 'readwrite');
            tx.objectStore('items').clear();
            tx.oncomplete = () => (open.result.close(), resolve());
          };
        }),
    );
    // The next retry finds the line gone from the phone and drops it.
    await expect(note(ann)).toHaveText('');
    outage.clear();
    expect(fake.live(id)).toHaveLength(0);
  });

  test('another person’s kept lines are neither sent nor removed', async ({ browser }, info) => {
    const { ann, id, annId } = await artist(browser, info);
    fake.cutOff(annId);
    await line(ann, 0.5);
    await stored(ann);
    // Ann's sign-in is lost and somebody else signs in on this phone.
    await ann.evaluate(() => localStorage.clear());
    await ann.goto(QUERY);
    await ann.getByLabel('Nickname').fill('Dan');
    await ann.getByRole('button', { name: 'Continue' }).click();
    await listShown(ann);
    // A member of the drawing, so a line wrongly sent would be taken.
    fake.join(id, fake.userByNickname('Dan'));
    await ann.reload();
    await listShown(ann);
    await openDrawing(ann, id);
    expect(await inked(ann, 0.5)).toBe(false);
    expect(saves().filter((c) => c.user === fake.userByNickname('Dan'))).toHaveLength(0);
    expect(fake.strokes).toHaveLength(0);
    expect(await kept(ann)).toBe(1);
  });
});

test.describe('the Offline label', () => {
  test('follows what the phone says, without moving the paper', async ({ browser }, info) => {
    const { ann } = await artist(browser, info);
    await expect(label(ann)).toHaveText('');
    await expect(label(ann)).toHaveAttribute('aria-live', 'polite');
    const before = await paperBox(ann);
    await ann.context().setOffline(true);
    await expect(label(ann)).toHaveText('Offline');
    await expect(label(ann)).toBeInViewport();
    expect(await paperBox(ann)).toEqual(before);
    await ann.context().setOffline(false);
    await expect(label(ann)).toHaveText('');
  });

  test('appears on an idle phone that silently loses its connection, and goes when it returns', async ({ browser }, info) => {
    const { ann, id, annId } = await artist(browser, info);
    await expect.poll(() => fake.joined(id)).toBe(1);
    const before = await paperBox(ann);
    fake.cutOff(annId);
    await expect(label(ann)).toHaveText('Offline');
    expect(await ann.evaluate(() => navigator.onLine)).toBe(true);
    expect(await paperBox(ann)).toEqual(before);
    fake.restore(annId);
    await expect(label(ann)).toHaveText('');
  });

  test('is not shown for a paused server or a channel closed for too many messages', async ({ browser }, info) => {
    const { ann, id, annId } = await artist(browser, info);
    await expect.poll(() => fake.joined(id)).toBe(1);
    const paused = fake.inject((r) => r.path.startsWith('rest/'), { kind: 'status', status: 540 });
    fake.closeSockets();
    await expect.poll(() => paused.hits).toBeGreaterThan(0);
    await expect(label(ann)).toHaveText('');
    paused.clear();
    await expect.poll(() => fake.joined(id)).toBe(1);
    const reads = () => fake.calls.filter((c) => c.path === 'rest/draw_canvases').length;
    const before = reads();
    fake.cutForMessages(annId);
    await expect.poll(reads).toBeGreaterThan(before);
    await expect(label(ann)).toHaveText('');
  });

  test('the notice says the lines are kept while the phone says it is offline', async ({ browser }, info) => {
    const { ann, id, annId } = await artist(browser, info);
    await ann.context().setOffline(true);
    fake.cutOff(annId);
    await line(ann, 0.5);
    await expect(note(ann)).toHaveText('You are offline. Your lines are kept on this phone and sent when you are back.');
    fake.restore(annId);
    await ann.context().setOffline(false);
    await expect.poll(() => fake.live(id).length).toBe(1);
    await expect(note(ann)).toHaveText('');
  });
});

test.describe('settings while offline', () => {
  // With no settings row ever read the built-in values apply: save.spec, "with no row to read at all".
  test('the last row read still applies after a reload that could not read it', async ({ browser }, info) => {
    fake.settings.points_before_split = 300;
    const { ann, id, annId } = await artist(browser, info);
    const unread = fake.inject((r) => r.path === 'rest/draw_settings', { kind: 'abort' });
    await ann.reload();
    await drawingShown(ann);
    expect(unread.hits).toBeGreaterThan(0);
    fake.cutOff(annId);
    const box = await paperBox(ann);
    await ann.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.5);
    await ann.mouse.down();
    for (let i = 1; i <= 700; i++) await ann.mouse.move(box.x + box.width * (0.1 + i / 900), box.y + box.height * (i % 2 ? 0.4 : 0.6));
    await ann.mouse.up();
    fake.restore(annId);
    await expect.poll(() => fake.live(id).length).toBeGreaterThanOrEqual(3);
    for (const s of fake.live(id)) expect(s.points.length / 3).toBeLessThanOrEqual(300);
  });
});

test.describe('without storage', () => {
  for (const [what, breakStorage] of [
    ['no IndexedDB', () => Object.defineProperty(window, 'indexedDB', { value: undefined })],
    ['an IndexedDB that never answers', () => (IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest)],
  ] as const) {
    test(`with ${what}, drawing and saving work, and closing warns while a line is unsent`, async ({ browser }, info) => {
      const { ann, id } = await artist(browser, info, '', breakStorage);
      await line(ann, 0.3);
      await expect.poll(() => fake.live(id).length).toBe(1);
      await expect.poll(() => warns(ann)).toBe(false);
      const outage = fake.inject(fake.rpc('draw_save_stroke'), { kind: 'abort' });
      await line(ann, 0.6);
      await expect.poll(() => outage.hits).toBeGreaterThan(1);
      expect(await warns(ann)).toBe(true);
      outage.clear();
      await expect.poll(() => fake.live(id).length).toBe(2);
      await expect.poll(() => warns(ann)).toBe(false);
    });
  }

  test('a storage connection the phone closed is opened again, and later lines are kept', async ({ browser }, info) => {
    const { ann, id, annId } = await artist(browser, info, '', () => {
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (...args) {
        const request = open.apply(this, args);
        request.addEventListener('success', () => ((window as unknown as { db: IDBDatabase }).db ??= request.result));
        return request;
      };
    });
    await line(ann, 0.3);
    await expect.poll(() => fake.live(id).length).toBe(1);
    await expect.poll(() => kept(ann)).toBe(0);
    await ann.evaluate(() => (window as unknown as { db: IDBDatabase }).db.close());
    fake.cutOff(annId);
    await line(ann, 0.5);
    await line(ann, 0.7);
    await expect.poll(() => kept(ann)).toBe(2);
    await reloadCutOff(ann);
    await reconnect(ann, annId);
    await drawingShown(ann);
    await expect.poll(() => fake.live(id).length).toBe(3);
    const ys = fake.live(id).map((s) => s.points[1]);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
  });

  test('?local keeps nothing on the phone',async ({ browser }, info) => {
    const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
    const ctx = await browser.newContext(use);
    people.push(ctx);
    await fake.attach(ctx);
    const page = await ctx.newPage();
    watchCrashes(page);
    await page.goto('/?local');
    await line(page, 0.5);
    expect(await page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
    expect(fake.calls).toEqual([]);
  });
});
