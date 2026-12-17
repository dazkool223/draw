import { test, expect } from '@playwright/test';
import { drag, maxDiff, shot } from './helpers';

// Runs against the real test project, and only when asked: LIVE=1 npm test -- live.spec.ts
// Each run leaves one small drawing behind, since nothing here may delete rows.
test.skip(process.env.LIVE !== '1', 'set LIVE=1 to run against the real Supabase project');

const API = 'https://tpdngjniapvciaykeozw.supabase.co';
const KEY = 'sb_publishable_8WEmnQI2eDU6_iFOO1e3_A_3SbfbNb2';

test('a drawing made with the nickname autotest is the same after a reload, and a stranger cannot read it', async ({ page, browser }, info) => {
  const name = `autotest ${Date.now()}`;
  await page.goto('/');
  await page.getByLabel('Nickname').fill('autotest');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Name for a new drawing').fill(name);
  await page.getByRole('button', { name: 'Create drawing' }).click();
  await expect(page.locator('#title')).toHaveText(name);
  await expect(page.locator('#loading')).toBeHidden();
  await drag(page, [0.2, 0.3], [0.8, 0.6]);
  // The line is saved once nothing waits in the queue and no status is shown.
  await expect(page.locator('#notice-text')).toHaveText('', { timeout: 15000 });
  await page.waitForTimeout(1500);
  const before = await shot(page);
  const id = page.url().split('#/d/')[1];
  await page.reload();
  await expect(page.locator('#title')).toHaveText(name);
  await expect(page.locator('#loading')).toBeHidden();
  expect(maxDiff(before, await shot(page))).toBe(0);

  // Someone else, signed in as a different anonymous person.
  const { defaultBrowserType: _ignored, ...use } = info.project.use as Record<string, unknown>;
  const stranger = await (await browser.newContext(use)).newPage();
  await stranger.goto('/');
  await stranger.getByLabel('Nickname').fill('autotest stranger');
  await stranger.getByRole('button', { name: 'Continue' }).click();
  await expect(stranger.getByRole('heading', { name: 'Your drawings' })).toBeVisible();
  const read = (table: string, filter: string) =>
    stranger.evaluate(
      async ([api, key, table, filter]) => {
        const stored = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith('-auth-token'))!)!);
        const r = await fetch(`${api}/rest/v1/${table}?${filter}`, { headers: { apikey: key, authorization: `Bearer ${stored.access_token}` } });
        return { status: r.status, body: await r.json() };
      },
      [API, KEY, table, filter],
    );
  expect((await read('draw_strokes', `canvas_id=eq.${id}&select=id`)).body).toEqual([]);
  expect((await read('draw_canvases', `id=eq.${id}&select=id,name`)).body).toEqual([]);
  await stranger.goto(`/#/d/${id}`);
  await expect(stranger.getByRole('heading', { name: 'Drawing not found' })).toBeVisible();
  await stranger.context().close();
});
