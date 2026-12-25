import { test, expect as baseExpect, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { FakeSupabase } from './fake-supabase';
import { drag } from './helpers';

const expect = baseExpect.configure({ timeout: 15000 });
test.describe.configure({ timeout: 60000 });
const Q = '?retryBaseMs=50&retryMaxMs=200&liveRetryMs=50&statusDelayMs=150&clearWaitMs=600';

let fake: FakeSupabase;
let crashes: string[];
let contexts: BrowserContext[] = [];
test.beforeEach(() => {
  fake = new FakeSupabase();
  fake.approveNewPeople = true;
  crashes = [];
});
test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map((c) => c.close()));
  expect(crashes).toEqual([]);
});

const drawingShown = async (page: Page) => {
  await expect(page.locator('#paper')).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
};
async function person(browser: Browser, info: TestInfo, nickname: string): Promise<Page> {
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const ctx = await browser.newContext(use);
  contexts.push(ctx);
  await fake.attach(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => crashes.push(e.message));
  await page.goto('/' + Q);
  await page.getByLabel('Nickname').fill(nickname);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
  return page;
}
async function openDrawing(page: Page, id: string) {
  await page.evaluate((h) => (location.hash = h), `#/d/${id}`);
  await drawingShown(page);
}
/** Ann made "Sky"; the others joined it in this order and have it open too. */
async function together(browser: Browser, info: TestInfo, ...friends: string[]) {
  const ann = await person(browser, info, 'Ann');
  const id = fake.addCanvas(fake.userByNickname('Ann'), 'Sky');
  await openDrawing(ann, id);
  const pages: Page[] = [];
  for (const name of friends) {
    const page = await person(browser, info, name);
    fake.join(id, fake.userByNickname(name));
    await openDrawing(page, id);
    pages.push(page);
  }
  await expect.poll(() => fake.joined(id)).toBe(1 + friends.length);
  return { ann, id, pages };
}
const panel = (page: Page) => page.getByRole('dialog', { name: 'People' });
async function openPeople(page: Page) {
  await page.locator('#people-btn').click();
  await expect(panel(page).locator('.people li').first()).toBeVisible();
}
const tap = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true }).click();
const closed = (page: Page) => expect(page.getByRole('heading', { name: 'Drawing closed' })).toBeVisible();
const role = (id: string, nickname: string) => fake.members.find((m) => m.canvas_id === id && m.user_id === fake.userByNickname(nickname))?.role;

test('a removed person sees their open drawing close, cannot open it again, and the invite is dead @core', async ({ browser }, info) => {
  const { ann, id, pages: [bob] } = await together(browser, info, 'Bob');
  const code = fake.replaceInvite(id);
  await drag(bob, [0.2, 0.3], [0.7, 0.3]);
  await expect.poll(() => fake.live(id).length).toBe(1);
  await openPeople(ann);
  await tap(ann, 'Manage Bob');
  await tap(ann, 'Remove');
  // Keeping them is the first choice.
  await expect(panel(ann).getByRole('button', { name: 'Keep', exact: true })).toBeFocused();
  await tap(ann, 'Keep');
  expect(role(id, 'Bob')).toBe('member');
  await tap(ann, 'Remove');
  await tap(ann, 'Remove Bob');
  await closed(bob);
  await expect(bob.locator('#paper')).toBeHidden();
  await expect(panel(ann).locator('.people li')).toHaveCount(1);
  await expect(panel(ann).getByRole('button', { name: 'Make an invite' })).toBeVisible();
  // Their line stays.
  expect(fake.live(id)).toHaveLength(1);

  await bob.getByRole('button', { name: 'My drawings' }).click();
  await expect(bob.getByRole('button', { name: /Sky/ })).toHaveCount(0);
  await bob.goto(`/${Q}#/d/${id}`);
  await expect(bob.getByRole('heading', { name: 'Drawing not found' })).toBeVisible();
  await bob.goto(`/${Q}#/join/${code}`);
  await bob.reload();
  await expect(bob.getByRole('heading', { name: 'Could not join' })).toBeVisible();
});

test('a removal whose announcement is lost is found at the next line, which is not saved', async ({ browser }, info) => {
  const { id, pages: [bob] } = await together(browser, info, 'Bob');
  // The page looks once more right after it connects. That look has to be over, or it finds the removal first.
  await bob.waitForTimeout(700);
  fake.muted = true;
  fake.endMembership(id, fake.userByNickname('Bob'));
  await drag(bob, [0.2, 0.3], [0.7, 0.3]);
  await closed(bob);
  expect(fake.live(id)).toHaveLength(0);
  await expect(bob.locator('#notice')).toHaveAttribute('data-empty', 'true');
});

test('a co-creator has the same powers, and a member has none of them', async ({ browser }, info) => {
  const { ann, id, pages: [bob] } = await together(browser, info, 'Bob');
  await openPeople(bob);
  await expect(panel(bob).getByRole('button', { name: /^Manage/ })).toHaveCount(0);
  await expect(panel(bob).getByRole('button', { name: 'Delete drawing' })).toHaveCount(0);
  await expect(panel(bob).getByRole('button', { name: 'Leave drawing' })).toBeVisible();
  await tap(bob, 'Close');
  await openPeople(ann);
  await tap(ann, 'Manage Bob');
  await tap(ann, 'Make co-creator');
  await expect(panel(ann).locator('.people li').filter({ hasText: 'Bob' })).toContainText('creator');
  expect(role(id, 'Bob')).toBe('creator');
  await tap(ann, 'Manage Bob');
  await expect(panel(ann).getByRole('button', { name: 'Make co-creator' })).toHaveCount(0);
  // Bob can now even remove Ann.
  await openPeople(bob);
  await tap(bob, 'Manage Ann');
  await tap(bob, 'Remove');
  await tap(bob, 'Remove Ann');
  await closed(ann);
  await expect(panel(ann)).toBeHidden();
});

test('leaving hands over to whoever joined first, and the last one out deletes the drawing', async ({ browser }, info) => {
  const { ann, id, pages: [bob, cat] } = await together(browser, info, 'Bob', 'Cat');
  await openPeople(ann);
  await tap(ann, 'Leave drawing');
  await expect(panel(ann)).toContainText('Bob will be in charge');
  await tap(ann, 'Leave');
  await expect(ann.getByText('You left "Sky".')).toBeVisible();
  await expect(ann.getByRole('button', { name: /Sky/ })).toHaveCount(0);
  expect([role(id, 'Bob'), role(id, 'Cat')]).toEqual(['creator', 'member']);
  await drawingShown(bob);
  await openPeople(cat);
  await tap(cat, 'Leave drawing');
  await tap(cat, 'Leave');
  await expect(cat.getByText('You left "Sky".')).toBeVisible();
  await openPeople(bob);
  await tap(bob, 'Leave drawing');
  await expect(panel(bob)).toContainText('leaving deletes it for good');
  await tap(bob, 'Leave and delete');
  await expect(bob.getByText('You left "Sky".')).toBeVisible();
  expect(fake.canvases.size).toBe(0);
});

test('leaving waits for lines that are not saved yet', async ({ browser }, info) => {
  const { id, pages: [bob] } = await together(browser, info, 'Bob');
  const stuck = fake.inject(fake.rpc('draw_save_stroke'), { kind: 'abort' });
  await drag(bob, [0.2, 0.3], [0.7, 0.3]);
  await openPeople(bob);
  await tap(bob, 'Leave drawing');
  await tap(bob, 'Leave');
  await expect(panel(bob).getByRole('alert')).toContainText('still being saved');
  expect(role(id, 'Bob')).toBe('member');
  stuck.clear();
  await tap(bob, 'Leave');
  await expect(bob.getByText('You left "Sky".')).toBeVisible();
  expect(fake.live(id)).toHaveLength(1);
});

test('deleting asks first, closes the open drawings and refuses a late line', async ({ browser }, info) => {
  const { ann, id, pages: [bob, cat] } = await together(browser, info, 'Bob', 'Cat');
  // Cat draws while cut off, and comes back when the drawing is gone.
  fake.cutOff(fake.userByNickname('Cat'));
  await drag(cat, [0.2, 0.3], [0.7, 0.3]);
  await openPeople(ann);
  await tap(ann, 'Delete drawing');
  await expect(panel(ann)).toContainText('cannot be undone');
  await tap(ann, 'Keep the drawing');
  expect(fake.canvases.size).toBe(1);
  await tap(ann, 'Delete drawing');
  await tap(ann, 'Delete for everyone');
  await expect(ann.getByText('"Sky" was deleted.')).toBeVisible();
  await closed(bob);
  fake.restore(fake.userByNickname('Cat'));
  await closed(cat);
  expect(fake.strokes.filter((s) => s.canvas_id === id)).toHaveLength(0);
  // Nothing is kept to be tried again on the next visit.
  const before = fake.rpcCalls('draw_save_stroke').length;
  await cat.reload();
  await expect(cat.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
  expect(fake.rpcCalls('draw_save_stroke').length).toBe(before);
});

test('a failed removal or deletion is said, and the drawing stays open', async ({ browser }, info) => {
  const { ann, id, pages: [bob] } = await together(browser, info, 'Bob');
  fake.inject((r) => /draw_(remove_member|delete_canvas)/.test(r.path), { kind: 'abort' }, 2);
  await openPeople(ann);
  await tap(ann, 'Manage Bob');
  await tap(ann, 'Remove');
  await tap(ann, 'Remove Bob');
  await expect(panel(ann).getByRole('alert').filter({ hasText: 'not answering' })).toBeVisible();
  await tap(ann, 'Keep');
  await tap(ann, 'Delete drawing');
  await tap(ann, 'Delete for everyone');
  await expect(panel(ann).getByRole('alert').filter({ hasText: 'not answering' })).toBeVisible();
  await expect(panel(ann)).toBeVisible();
  await drawingShown(bob);
  expect(role(id, 'Bob')).toBe('member');
});

test('after 14 days without a creator the member who joined first becomes one by opening it', async ({ browser }, info) => {
  const bob = await person(browser, info, 'Bob');
  const ann = await person(browser, info, 'Ann');
  const id = fake.addCanvas(fake.userByNickname('Ann'), 'Sky');
  fake.join(id, fake.userByNickname('Bob'));
  await openDrawing(bob, id);
  await expect.poll(() => fake.rpcCalls('draw_opened').length).toBe(1);
  expect(role(id, 'Bob')).toBe('member');
  fake.members.find((m) => m.role === 'creator')!.seen -= 15 * 86400000;
  await bob.reload();
  await drawingShown(bob);
  await expect.poll(() => role(id, 'Bob')).toBe('creator');
  await openPeople(bob);
  await expect(panel(bob).getByRole('button', { name: 'Manage Ann' })).toBeVisible();
  await ann.close();
});
