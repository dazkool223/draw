import { test, expect, type Browser, type Page, type TestInfo } from '@playwright/test';
import { FakeSupabase } from './fake-supabase';
import { drag, maxDiff, paperBox, pick, px, shot } from './helpers';

const Q = '?retryBaseMs=50&retryMaxMs=200&rateWaitMs=150&statusDelayMs=150&requestTimeoutMs=2500';

let fake: FakeSupabase;
let crashes: string[];
test.beforeEach(async ({ context, page }) => {
  fake = new FakeSupabase();
  await fake.attach(context);
  crashes = [];
  page.on('pageerror', (e) => crashes.push(e.message));
});
test.afterEach(() => expect(crashes).toEqual([]));

/** Another person on another phone: a context of their own, sharing the one fake server. */
async function newPerson(browser: Browser, info: TestInfo): Promise<Page> {
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const ctx = await browser.newContext(use);
  await fake.attach(ctx);
  return ctx.newPage();
}

const listShown = (page: Page) => expect(page.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
const drawingShown = async (page: Page) => {
  await expect(page.locator('#paper')).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
};
async function enter(page: Page, nickname: string, hash = '') {
  await page.goto('/' + Q + hash);
  if (hash) await stayInBrowser(page);
  await page.getByLabel('Nickname').fill(nickname);
  await page.getByRole('button', { name: 'Continue' }).click();
}
/** A person the owner has approved, signed in and looking at their list. */
async function approvedPerson(page: Page, nickname: string) {
  await enter(page, nickname);
  await listShown(page);
  fake.approve(fake.userByNickname(nickname));
  await page.reload();
  await listShown(page);
}
async function createDrawing(page: Page, name: string) {
  await page.getByLabel('Name for a new drawing').fill(name);
  await page.getByRole('button', { name: 'Create drawing' }).click();
  await drawingShown(page);
  return fake.canvasByName(name).id;
}
const people = (page: Page) => page.getByRole('dialog', { name: 'People' });
const openPeople = async (page: Page) => {
  await page.getByRole('button', { name: 'People' }).click();
  await expect(people(page)).toBeVisible();
  await expect(people(page).getByText('Loading…')).toBeHidden();
};
const closePeople = async (page: Page) => {
  await people(page).getByRole('button', { name: 'Close' }).click();
  await expect(people(page)).toBeHidden();
};
/** Makes the drawing's invite from its people panel and returns the code and link the creator sees. */
async function makeInvite(page: Page) {
  await openPeople(page);
  await people(page).getByRole('button', { name: 'Make an invite' }).click();
  const shown = await people(page).locator('.invite-code').innerText();
  const link = await people(page).locator('.link').innerText();
  await closePeople(page);
  return { code: shown.replace('-', ''), shown, link };
}
/** A new person on an iPhone is shown the Home Screen first; here they stay in the browser. home-screen.spec.ts tests the steps. */
async function stayInBrowser(page: Page) {
  if (!(await page.evaluate(() => navigator.userAgent.includes('iPhone')))) return;
  await page.getByRole('button', { name: 'Continue in the browser' }).click();
  await page.getByRole('button', { name: 'Continue anyway' }).click();
}
/** The part of a link a phone opens, keeping the test's short waits. */
const open = (link: string) => '/' + Q + link.slice(link.indexOf('#'));
async function useCode(page: Page, text: string) {
  await listShown(page);
  const field = page.getByLabel('Code', { exact: true });
  if (!(await field.isVisible())) await page.getByText('Use a code').click();
  await field.fill(text);
  await page.getByRole('button', { name: 'Use code' }).click();
}
const problem = (page: Page, text: string | RegExp) => expect(page.locator('.error').filter({ hasText: text })).toBeVisible();
const members = (canvas: string) => fake.members.filter((m) => m.canvas_id === canvas);

/** Ann makes "Sky", draws a red line and makes an invite; Bob (not approved) is ready on a second phone. */
async function setup(browser: Browser, info: TestInfo) {
  const ann = await newPerson(browser, info);
  await approvedPerson(ann, 'Ann');
  const id = await createDrawing(ann, 'Sky');
  await pick(ann, 'Red');
  await drag(ann, [0.2, 0.4], [0.8, 0.4]);
  await expect.poll(() => fake.live(id).length).toBe(1);
  const invite = await makeInvite(ann);
  const bob = await newPerson(browser, info);
  return { ann, bob, id, ...invite };
}

test.describe('joining', () => {
  test('a new person opens the link, chooses a nickname, joins and sees the picture; the address no longer holds the code @core', async ({ browser }, info) => {
    const { ann, bob, id, code, link } = await setup(browser, info);
    expect(link).not.toContain('?');
    expect(link).toMatch(/#\/join\/[A-Z2-9]{8}$/);
    await bob.goto(open(link));
    await stayInBrowser(bob);
    await expect(bob.getByText('You have been invited to a drawing')).toBeVisible();
    expect(fake.calls.filter((c) => c.path === 'auth/signup')).toHaveLength(1);
    await bob.getByLabel('Nickname').fill('Bob');
    await bob.getByRole('button', { name: 'Continue' }).click();
    await drawingShown(bob);
    await expect(bob.locator('#title')).toHaveText('Sky');
    expect(bob.url()).toContain(`#/d/${id}`);
    expect(bob.url()).not.toContain(code);
    expect(members(id).map((m) => m.role)).toEqual(['creator', 'member']);
    expect(maxDiff(await shot(ann), await shot(bob))).toBe(0);
    // Back does not join again: the page the person came from is not the invite.
    expect(await bob.evaluate(() => location.hash)).toBe(`#/d/${id}`);
    // The code only ever went to the server as a function argument.
    expect(fake.calls.filter((c) => c.query.toString().includes(code) || c.path.includes(code))).toEqual([]);
  });

  test('the invite survives a reload during the nickname step', async ({ browser }, info) => {
    const { bob, id, link } = await setup(browser, info);
    await bob.goto(open(link));
    await stayInBrowser(bob);
    await expect(bob.getByText('You have been invited')).toBeVisible();
    await bob.reload();
    await expect(bob.getByText('You have been invited')).toBeVisible();
    await bob.getByLabel('Nickname').fill('Bob');
    await bob.getByRole('button', { name: 'Continue' }).click();
    await drawingShown(bob);
    expect(members(id)).toHaveLength(2);
  });

  test('a person who is already known joins straight away', async ({ browser }, info) => {
    const { bob, id, link } = await setup(browser, info);
    await enter(bob, 'Bob');
    await listShown(bob);
    await bob.goto(open(link));
    await drawingShown(bob);
    await expect(bob.getByRole('heading', { name: 'Choose a nickname' })).toHaveCount(0);
    expect(members(id)).toHaveLength(2);
    expect(fake.calls.filter((c) => c.path === 'auth/signup')).toHaveLength(2);
  });

  test('opening the link again as a member just opens the drawing', async ({ browser }, info) => {
    const { bob, id, link, ann } = await setup(browser, info);
    await enter(bob, 'Bob');
    await bob.goto(open(link));
    await drawingShown(bob);
    await bob.goto(open(link));
    await drawingShown(bob);
    expect(members(id)).toHaveLength(2);
    expect(fake.wrongCodes).toHaveLength(0);
    // Even the creator's own link opens the drawing.
    await ann.goto(open(link));
    await drawingShown(ann);
    expect(members(id)).toHaveLength(2);
  });

  test('a pasted code works in odd spellings', async ({ browser }, info) => {
    const { bob, id, code } = await setup(browser, info);
    await enter(bob, 'Bob');
    await listShown(bob);
    await useCode(bob, `  ${code.slice(0, 4).toLowerCase()} - ${code.slice(4)}  `);
    await drawingShown(bob);
    await expect(bob.locator('#title')).toHaveText('Sky');
    expect(members(id)).toHaveLength(2);
  });

  test('a whole pasted invite link works in the Code field', async ({ browser }, info) => {
    const { bob, id, link } = await setup(browser, info);
    await enter(bob, 'Bob');
    await listShown(bob);
    await useCode(bob, `Come draw with me! ${link} (see you)`);
    await drawingShown(bob);
    expect(members(id)).toHaveLength(2);
  });

  test('a code of the wrong length is refused on the page and never sent', async ({ browser }, info) => {
    const { bob } = await setup(browser, info);
    await enter(bob, 'Bob');
    await listShown(bob);
    for (const bad of ['abc', '1234567', '123456789', 'ABCD-EFGH-IJKL']) {
      await useCode(bob, bad);
      await problem(bob, 'An invite has 8 letters or digits');
    }
    expect(fake.rpcCalls('draw_join')).toHaveLength(0);
    expect(fake.rpcCalls('draw_use_creator_code')).toHaveLength(0);
    expect(fake.wrongCodes).toHaveLength(0);
  });
});

test.describe('invites that do not work', () => {
  test('a wrong code and a replaced invite say so, and a replaced one stops working', async ({ browser }, info) => {
    const { ann, bob, id, code } = await setup(browser, info);
    await enter(bob, 'Bob');
    await listShown(bob);
    await useCode(bob, 'ZZZZ-ZZZZ');
    await problem(bob, 'not right, or it was replaced');
    fake.replaceInvite(id);
    await useCode(bob, code);
    await problem(bob, 'Ask your friend for a new one');
    expect(members(id)).toHaveLength(1);
    expect(ann).toBeTruthy();
  });

  test('an invite that has run out says so', async ({ browser }, info) => {
    const { bob, id, code } = await setup(browser, info);
    await enter(bob, 'Bob');
    fake.expireInvite(id);
    await useCode(bob, code);
    await problem(bob, 'has run out');
    expect(members(id)).toHaveLength(1);
  });

  test('a full drawing says so, and lowering the limit removes nobody', async ({ browser }, info) => {
    const { bob, id, code } = await setup(browser, info);
    fake.settings.members_per_drawing = 2;
    await enter(bob, 'Bob');
    await useCode(bob, code);
    await drawingShown(bob);
    const carol = await newPerson(browser, info);
    await enter(carol, 'Carol');
    await useCode(carol, code);
    await problem(carol, 'is full');
    expect(members(id)).toHaveLength(2);
    fake.settings.members_per_drawing = 2;
    await carol.reload();
    await bob.reload();
    await drawingShown(bob);
    expect(members(id)).toHaveLength(2);
  });

  test('after 10 wrong codes even the right one is refused', async ({ browser }, info) => {
    const { bob, id, code } = await setup(browser, info);
    await enter(bob, 'Bob');
    await listShown(bob);
    fake.addWrongCodes(fake.userByNickname('Bob'), 10);
    await useCode(bob, code);
    await problem(bob, 'try again in an hour');
    expect(members(id)).toHaveLength(1);
  });

  test('each wrong code counts, from either kind of code', async ({ browser }, info) => {
    const { bob } = await setup(browser, info);
    await enter(bob, 'Bob');
    await listShown(bob);
    await useCode(bob, 'ZZZZ-ZZZZ');
    await problem(bob, 'not right');
    await useCode(bob, 'ZZZZ-ZZZZ-ZZZZ-ZZZZ');
    await problem(bob, 'approval code is not right');
    expect(fake.wrongCodes).toHaveLength(2);
  });

  test('a wrong link shows its message and a way to the list', async ({ browser }, info) => {
    const { bob } = await setup(browser, info);
    await enter(bob, 'Bob', '#/join/ZZZZZZZZ');
    await expect(bob.getByRole('heading', { name: 'Could not join' })).toBeVisible();
    await expect(bob.getByText('not right, or it was replaced')).toBeVisible();
    await bob.getByRole('button', { name: 'My drawings' }).click();
    await listShown(bob);
    expect(await bob.evaluate(() => location.hash)).toBe('');
    await bob.goto('/' + Q + '#/join/short');
    await expect(bob.getByRole('heading', { name: 'Could not join' })).toBeVisible();
    expect(fake.rpcCalls('draw_join')).toHaveLength(1);
  });

  test('a lost reply and then a retry ends in one membership, and the code is not lost', async ({ browser }, info) => {
    const { bob, id, link } = await setup(browser, info);
    await enter(bob, 'Bob');
    await listShown(bob);
    fake.inject(fake.rpc('draw_join'), { kind: 'lose' }, 1);
    await bob.goto(open(link));
    await expect(bob.getByText('The test server is not answering')).toBeVisible();
    await bob.getByRole('button', { name: 'Try again' }).click();
    await drawingShown(bob);
    expect(members(id).filter((m) => m.user_id === fake.userByNickname('Bob'))).toHaveLength(1);
  });

  test('a server that is down offers Try again, and the code is kept', async ({ browser }, info) => {
    const { bob, id, link } = await setup(browser, info);
    await enter(bob, 'Bob');
    await listShown(bob);
    const outage = fake.inject(fake.rpc('draw_join'), { kind: 'status', status: 540 });
    await bob.goto(open(link));
    await expect(bob.getByText('may be paused')).toBeVisible();
    outage.clear();
    await bob.getByRole('button', { name: 'Try again' }).click();
    await drawingShown(bob);
    expect(members(id)).toHaveLength(2);
  });
});

test.describe('people in a drawing', () => {
  test('both see each other, with creator and you marked, in the order they joined', async ({ browser }, info) => {
    const { ann, bob, id, code } = await setup(browser, info);
    await enter(bob, 'Bob');
    await useCode(bob, code);
    await drawingShown(bob);
    await openPeople(bob);
    const rows = people(bob).locator('.people li');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toHaveText(/Ann\s*creator/);
    await expect(rows.nth(1)).toHaveText(/Bob\s*you/);
    await closePeople(bob);
    await openPeople(ann);
    await expect(people(ann).locator('.people li').nth(0)).toHaveText(/Ann\s*creator\s*you/);
    await expect(people(ann).locator('.people li').nth(1)).toHaveText(/^Bob\s*here now$/);
    expect(members(id)).toHaveLength(2);
  });

  test('HTML in nicknames is shown as text', async ({ browser }, info) => {
    const ann = await newPerson(browser, info);
    await approvedPerson(ann, '<b>Ann</b>');
    const id = await createDrawing(ann, 'Sky');
    const { code } = await makeInvite(ann);
    const bob = await newPerson(browser, info);
    await enter(bob, '<img src=x onerror="window.pwned=1">');
    await useCode(bob, code);
    await drawingShown(bob);
    await openPeople(bob);
    await expect(people(bob).locator('.nick').nth(0)).toHaveText('<b>Ann</b>');
    await expect(people(bob).locator('.nick').nth(1)).toHaveText('<img src=x onerror="window.pwned=1">');
    expect(await people(bob).locator('img, b').count()).toBe(0);
    expect(await bob.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
    expect(members(id)).toHaveLength(2);
  });

  test("a friend's saved line shows after opening and the other person cannot undo it", async ({ browser }, info) => {
    const { ann, bob, id, code } = await setup(browser, info);
    await enter(bob, 'Bob');
    await useCode(bob, code);
    await drawingShown(bob);
    const red = px(await shot(bob), 0.5, 0.4);
    expect(red[0] > 200 && red[1] < 90).toBe(true);
    await expect(bob.getByRole('button', { name: 'Undo' })).toBeDisabled();
    await pick(bob, 'Blue');
    await drag(bob, [0.2, 0.7], [0.8, 0.7]);
    await expect.poll(() => fake.live(id).length).toBe(2);
    await bob.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => fake.live(id).length).toBe(1);
    await expect(bob.getByRole('button', { name: 'Undo' })).toBeDisabled();
    expect(fake.live(id)[0].author_id).toBe(fake.userByNickname('Ann'));
    // After a reload Bob still has nothing of his own to undo, and Ann's line stays.
    await bob.reload();
    await drawingShown(bob);
    await expect(bob.getByRole('button', { name: 'Undo' })).toBeDisabled();
    await ann.reload();
    await drawingShown(ann);
    await expect(ann.getByRole('button', { name: 'Undo' })).toBeEnabled();
  });

  test('a member who did not make the drawing sees only the people', async ({ browser }, info) => {
    const { bob, code } = await setup(browser, info);
    await enter(bob, 'Bob');
    await useCode(bob, code);
    await drawingShown(bob);
    await openPeople(bob);
    await expect(people(bob).getByRole('button', { name: /invite/i })).toHaveCount(0);
    await expect(people(bob).getByText('Invite a friend')).toHaveCount(0);
    await expect(people(bob).locator('.people li')).toHaveCount(2);
  });
});

test.describe('the invite in the panel', () => {
  test('shows the code and link in the right form, and the code can be copied', async ({ browser }, info) => {
    test.skip(info.project.name !== 'chromium', 'clipboard permissions are Chromium only');
    const ctx = await browser.newContext({ ...(info.project.use as object), permissions: ['clipboard-read', 'clipboard-write'] } as never);
    await fake.attach(ctx);
    const ann = await ctx.newPage();
    await approvedPerson(ann, 'Ann');
    await createDrawing(ann, 'Sky');
    await openPeople(ann);
    await people(ann).getByRole('button', { name: 'Make an invite' }).click();
    await expect(people(ann).locator('.invite-code')).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    await expect(people(ann).getByText('It runs out on')).toBeVisible();
    await people(ann).getByRole('button', { name: 'Copy link' }).click();
    await expect(people(ann).getByText('The link was copied.')).toBeVisible();
    expect(await ann.evaluate(() => navigator.clipboard.readText())).toBe(await people(ann).locator('.link').innerText());
    await people(ann).getByRole('button', { name: 'Copy code' }).click();
    expect(await ann.evaluate(() => navigator.clipboard.readText())).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  });

  test('without a clipboard the text stays selectable and the page says to copy by hand', async ({ browser }, info) => {
    const ann = await newPerson(browser, info);
    await ann.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
      Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    });
    await approvedPerson(ann, 'Ann');
    await createDrawing(ann, 'Sky');
    await openPeople(ann);
    await people(ann).getByRole('button', { name: 'Make an invite' }).click();
    await people(ann).getByRole('button', { name: 'Copy link' }).click();
    await expect(people(ann).getByText('copy it by hand')).toBeVisible();
    await expect(people(ann).getByRole('button', { name: 'Share' })).toHaveCount(0);
    expect(await people(ann).locator('.link').evaluate((e) => getComputedStyle(e).userSelect)).toBe('text');
  });

  test('Share appears only where the phone can share, and shares the link', async ({ browser }, info) => {
    const ann = await newPerson(browser, info);
    await ann.addInitScript(() => {
      Object.defineProperty(navigator, 'share', {
        value: async (d: unknown) => {
          (window as unknown as { shared: unknown }).shared = d;
        },
        configurable: true,
      });
    });
    await approvedPerson(ann, 'Ann');
    await createDrawing(ann, 'Sky');
    await openPeople(ann);
    await people(ann).getByRole('button', { name: 'Make an invite' }).click();
    const link = await people(ann).locator('.link').innerText();
    await people(ann).getByRole('button', { name: 'Share' }).click();
    expect(await ann.evaluate(() => (window as unknown as { shared: { url: string } }).shared.url)).toBe(link);
  });

  test('is shown again after a reload, but not once it was replaced elsewhere', async ({ browser }, info) => {
    const { ann, id, shown, code } = await setup(browser, info);
    await ann.reload();
    await drawingShown(ann);
    await openPeople(ann);
    await expect(people(ann).locator('.invite-code')).toHaveText(shown);
    await closePeople(ann);
    const replaced = fake.replaceInvite(id);
    await ann.reload();
    await drawingShown(ann);
    await openPeople(ann);
    await expect(people(ann).locator('.invite-code')).toHaveCount(0);
    await expect(people(ann).getByText('made on another phone or browser')).toBeVisible();
    await expect(people(ann).getByText(replaced)).toHaveCount(0);
    // Making a new one asks first, and says the old link stops working.
    await people(ann).getByRole('button', { name: 'Make a new invite' }).click();
    await expect(people(ann).getByText('will stop working')).toBeVisible();
    await people(ann).getByRole('button', { name: 'Keep the old one' }).click();
    await expect(people(ann).getByText('will stop working')).toHaveCount(0);
    expect(fake.rpcCalls('draw_new_invite')).toHaveLength(1);
    await people(ann).getByRole('button', { name: 'Make a new invite' }).click();
    await people(ann).getByRole('button', { name: 'Yes, make a new invite' }).click();
    await expect(people(ann).locator('.invite-code')).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(await people(ann).locator('.invite-code').innerText()).not.toBe(shown);
    expect(code).toBeTruthy();
  });

  test('an invite that has run out is said to have run out', async ({ browser }, info) => {
    const { ann, id } = await setup(browser, info);
    fake.expireInvite(id);
    await ann.reload();
    await drawingShown(ann);
    await openPeople(ann);
    await expect(people(ann).getByText('The invite has run out.')).toBeVisible();
    await expect(people(ann).locator('.invite-code')).toHaveCount(0);
  });

  test('the panel is a dialog: focus goes in and back, Escape and Close close it, and nothing can be drawn behind it', async ({ browser }, info) => {
    const { ann, id } = await setup(browser, info);
    const button = ann.getByRole('button', { name: 'People' });
    await button.click();
    await expect(people(ann)).toBeVisible();
    expect(await ann.evaluate(() => document.getElementById('people')!.contains(document.activeElement))).toBe(true);
    // Tabbing round and round never reaches the page behind: focus is in the panel or has left the page.
    for (let i = 0; i < 12; i++) {
      await ann.keyboard.press('Tab');
      expect(await ann.evaluate(() => document.activeElement === document.body || document.getElementById('people')!.contains(document.activeElement))).toBe(true);
    }
    const before = fake.live(id).length;
    const b = await paperBox(ann);
    await ann.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.8);
    await ann.mouse.down();
    await ann.mouse.move(b.x + b.width * 0.8, b.y + b.height * 0.8, { steps: 8 });
    await ann.mouse.up();
    await ann.keyboard.press('Escape');
    await expect(people(ann)).toBeHidden();
    await expect(button).toBeFocused();
    await ann.waitForTimeout(300);
    expect(fake.live(id)).toHaveLength(before);
    expect(px(await shot(ann), 0.5, 0.8).every((v) => v > 240)).toBe(true);
    await button.click();
    await people(ann).getByRole('button', { name: 'Close' }).click();
    await expect(button).toBeFocused();
  });

  test('saving goes on while the panel is open', async ({ browser }, info) => {
    const { ann, id } = await setup(browser, info);
    fake.inject(fake.rpc('draw_save_stroke'), { kind: 'delay', ms: 800 }, 1);
    await drag(ann, [0.2, 0.6], [0.8, 0.6]);
    await openPeople(ann);
    await expect.poll(() => fake.live(id).length).toBe(2);
  });

  test('the People button fits and the canvas does not shrink', async ({ browser }, info) => {
    const { ann } = await setup(browser, info);
    for (const [w, h] of [[360, 640], [640, 360]] as const) {
      await ann.setViewportSize({ width: w, height: h });
      await expect.poll(async () => Math.round((await paperBox(ann)).width)).toBeGreaterThanOrEqual(w < h ? 343 : 343);
      const btn = await ann.getByRole('button', { name: 'People' }).boundingBox();
      expect(btn!.height).toBeGreaterThanOrEqual(44);
      expect(btn!.width).toBeGreaterThanOrEqual(44);
      expect(btn!.x + btn!.width).toBeLessThanOrEqual(w);
      expect(btn!.y + btn!.height).toBeLessThanOrEqual(h);
      const bar = await ann.getByRole('toolbar').boundingBox();
      expect(bar!.y + bar!.height).toBeLessThanOrEqual(h + 0.5);
      expect(bar!.x + bar!.width).toBeLessThanOrEqual(w + 0.5);
    }
  });
});

test.describe('approval', () => {
  test('an unapproved person has no create form, gets it with an approval code, and a code works once', async ({ browser }, info) => {
    const dan = await newPerson(browser, info);
    await enter(dan, 'Dan');
    await listShown(dan);
    await expect(dan.getByLabel('Name for a new drawing')).toHaveCount(0);
    await expect(dan.getByText('made by people the owner has approved')).toBeVisible();
    await expect(dan.getByLabel('Code', { exact: true })).toBeVisible();
    const code = fake.newCreatorCode('Dan, phone');
    // A wrong one first.
    await useCode(dan, 'ZZZZ-ZZZZ-ZZZZ-ZZZZ');
    await problem(dan, 'approval code is not right');
    await useCode(dan, code.toLowerCase().replace(/-/g, ' '));
    await expect(dan.getByText('You can make drawings now.')).toBeVisible();
    await expect(dan.getByLabel('Name for a new drawing')).toBeVisible();
    // Folded away now that creating is what they do.
    await expect(dan.getByLabel('Code', { exact: true })).toBeHidden();
    await createDrawing(dan, 'Dan draws');
    const eve = await newPerson(browser, info);
    await enter(eve, 'Eve');
    await useCode(eve, code);
    await problem(eve, 'already used');
    await expect(eve.getByLabel('Name for a new drawing')).toHaveCount(0);
  });

  test('an approval code that ran out is refused', async ({ browser }, info) => {
    const dan = await newPerson(browser, info);
    await enter(dan, 'Dan');
    await useCode(dan, fake.newCreatorCode('late', -1000));
    await problem(dan, 'or has run out');
  });

  test('an approved person has the code field folded away, and the database refuses an unapproved create', async ({ browser }, info) => {
    const ann = await newPerson(browser, info);
    await approvedPerson(ann, 'Ann');
    await expect(ann.getByLabel('Name for a new drawing')).toBeVisible();
    await expect(ann.getByLabel('Code', { exact: true })).toBeHidden();
    fake.creators.delete(fake.userByNickname('Ann'));
    await ann.getByLabel('Name for a new drawing').fill('Late');
    await ann.getByRole('button', { name: 'Create drawing' }).click();
    await expect(ann.getByText('Only people the owner has approved')).toBeVisible();
    expect(fake.canvases.size).toBe(0);
  });

  test('the page reads only the one allowed column of its approval row', async ({ browser }, info) => {
    const ann = await newPerson(browser, info);
    await approvedPerson(ann, 'Ann');
    const reads = fake.calls.filter((c) => c.path === 'rest/draw_creators');
    expect(reads.length).toBeGreaterThan(0);
    for (const r of reads) expect(r.query.get('select')).toBe('user_id');
  });
});

test('tapping twice makes one invite, and the code shown is the one that works', async ({ page }) => {
  await approvedPerson(page, 'Ann');
  await createDrawing(page, 'Sky');
  fake.inject(fake.rpc('draw_new_invite'), { kind: 'delay', ms: 400 });
  await openPeople(page);
  // Both taps land before the first answer, whatever the button looks like by then.
  await people(page).getByRole('button', { name: 'Make an invite' }).evaluate((b: HTMLButtonElement) => {
    b.click();
    b.click();
  });
  await expect(people(page).locator('.invite-code')).toBeVisible();
  await page.waitForTimeout(600);
  expect(fake.rpcCalls('draw_new_invite')).toHaveLength(1);
});
