import { test, expect, type Page } from '@playwright/test';
import { drag, maxDiff, shot } from './helpers';

// Runs against the real test project, and only when asked:
//   LIVE=1 APPROVAL_CODE=XXXX-XXXX-XXXX-XXXX npx playwright test live.spec.ts --project=chromium
// An approval code works once, so run it in one project only. Each run leaves one small drawing and
// three people behind, since nothing here may delete rows.
test.skip(process.env.LIVE !== '1' || !process.env.APPROVAL_CODE, 'set LIVE=1 and APPROVAL_CODE to run against the real Supabase project');

const API = 'https://tpdngjniapvciaykeozw.supabase.co';
const KEY = 'sb_publishable_8WEmnQI2eDU6_iFOO1e3_A_3SbfbNb2';

const drawingShown = async (page: Page) => {
  await expect(page.locator('#paper')).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
};

/** A request to the project with the signed-in person's own token, as the page makes it. */
const asPerson = (page: Page, path: string, init: { method?: string; body?: unknown } = {}) =>
  page.evaluate(
    async ([api, key, path, init]) => {
      const stored = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith('-auth-token'))!)!);
      const r = await fetch(`${api}${path}`, {
        method: init.method ?? 'GET',
        headers: { apikey: key, authorization: `Bearer ${stored.access_token}`, 'content-type': 'application/json' },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [API, KEY, path, init] as const,
  );

test('an approved person makes and shares a drawing; a friend joins and sees it; a stranger can neither read it nor make one', async ({ page, browser }, info) => {
  const name = `autotest ${Date.now()}`;
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;

  // Approve, create, draw, reload.
  await page.goto('/');
  await page.getByLabel('Nickname').fill('autotest');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByLabel('Name for a new drawing')).toHaveCount(0);
  await page.getByLabel('Code', { exact: true }).fill(process.env.APPROVAL_CODE!);
  await page.getByRole('button', { name: 'Use code' }).click();
  await expect(page.getByText('You can make drawings now.')).toBeVisible();
  await page.getByLabel('Name for a new drawing').fill(name);
  await page.getByRole('button', { name: 'Create drawing' }).click();
  await drawingShown(page);
  await drag(page, [0.2, 0.3], [0.8, 0.6]);
  await expect(page.locator('#notice-text')).toHaveText('', { timeout: 15000 });
  await page.waitForTimeout(1500);
  const id = page.url().split('#/d/')[1];

  // Make an invite.
  await page.getByRole('button', { name: 'People' }).click();
  await page.getByRole('button', { name: 'Make an invite' }).click();
  const link = await page.locator('.link').innerText();
  await page.getByRole('button', { name: 'Close' }).click();
  const before = await shot(page);

  // A friend joins by the link.
  const friend = await (await browser.newContext(use)).newPage();
  await friend.goto(link);
  await friend.getByLabel('Nickname').fill('autotest friend');
  await friend.getByRole('button', { name: 'Continue' }).click();
  await drawingShown(friend);
  expect(maxDiff(before, await shot(friend))).toBe(0);
  await friend.getByRole('button', { name: 'People' }).click();
  await expect(friend.locator('.people li')).toHaveCount(2);
  await expect(friend.locator('.people')).toContainText('autotest');
  await expect(friend.locator('.people')).toContainText('autotest friend');
  await friend.context().close();

  // A stranger: not in the drawing, not approved.
  const stranger = await (await browser.newContext(use)).newPage();
  await stranger.goto('/');
  await stranger.getByLabel('Nickname').fill('autotest stranger');
  await stranger.getByRole('button', { name: 'Continue' }).click();
  await expect(stranger.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
  await expect(stranger.getByLabel('Name for a new drawing')).toHaveCount(0);
  expect((await asPerson(stranger, `/rest/v1/draw_strokes?canvas_id=eq.${id}&select=id`)).body).toEqual([]);
  expect((await asPerson(stranger, `/rest/v1/draw_canvases?id=eq.${id}&select=id,name`)).body).toEqual([]);
  expect((await asPerson(stranger, `/rest/v1/draw_members?canvas_id=eq.${id}&select=user_id`)).body).toEqual([]);
  expect((await asPerson(stranger, `/rest/v1/draw_invites?canvas_id=eq.${id}&select=canvas_id`)).body).toEqual([]);
  expect((await asPerson(stranger, '/rest/v1/draw_creators?select=*')).status).toBe(403);
  const made = await asPerson(stranger, '/rest/v1/rpc/draw_create_canvas', {
    method: 'POST',
    body: { canvas: crypto.randomUUID(), name: 'not allowed' },
  });
  expect(made.status).toBe(403);
  expect(made.body.message).toBe('not_approved');
  await stranger.goto(`/#/d/${id}`);
  await expect(stranger.getByRole('heading', { name: 'Drawing not found' })).toBeVisible();
  await stranger.context().close();
});
