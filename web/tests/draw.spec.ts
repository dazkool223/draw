import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { at, drag, inkBox, inkGap, isWhite, openTray, paperBox, pick, px, shot, thickness } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/?local');
  await expect(page.locator('#paper canvas')).toHaveCount(2);
});

test('toolbar offers eight colours and three sizes, each at least 44px, with one selected', async ({ page }) => {
  await openTray(page);
  const colours = page.getByRole('radiogroup', { name: 'Colour' }).getByRole('radio');
  const sizes = page.getByRole('radiogroup', { name: 'Pen size' }).getByRole('radio');
  await expect(colours).toHaveCount(8);
  await expect(sizes).toHaveCount(3);
  for (const group of [colours, sizes]) {
    for (const b of await group.all()) {
      const box = (await b.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    await expect(group.and(page.locator('[aria-checked=true]'))).toHaveCount(1);
  }
  await page.getByRole('radio', { name: 'Blue', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Blue', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', { name: 'Black', exact: true })).toHaveAttribute('aria-checked', 'false');
});

test('a line appears in the chosen colour along the path and nowhere else @core', async ({ page }) => {
  await pick(page, 'Red');
  await drag(page, [0.2, 0.3], [0.8, 0.3]);
  await pick(page, 'Blue');
  await drag(page, [0.2, 0.7], [0.8, 0.7]);
  const s = await shot(page);
  const [r, g, b] = px(s, 0.5, 0.3);
  expect(Math.abs(r - 0xe5) + Math.abs(g - 0x39) + Math.abs(b - 0x35)).toBeLessThan(30);
  const [r2, g2, b2] = px(s, 0.5, 0.7);
  expect(Math.abs(r2 - 0x1e) + Math.abs(g2 - 0x88) + Math.abs(b2 - 0xe5)).toBeLessThan(30);
  expect(isWhite(px(s, 0.5, 0.5))).toBe(true);
  expect(isWhite(px(s, 0.5, 0.1))).toBe(true);
});

test('a tap leaves a dot', async ({ page }) => {
  const p = await at(page, 0.5, 0.5);
  await page.mouse.click(p.x, p.y);
  const s = await shot(page);
  expect(isWhite(px(s, 0.5, 0.5))).toBe(false);
  expect(isWhite(px(s, 0.2, 0.2))).toBe(true);
});

test('each pen size is thicker than the one before, in proportion', async ({ page }) => {
  for (const [i, name] of ['Small pen', 'Medium pen', 'Large pen'].entries()) {
    await pick(page, name);
    await drag(page, [0.2, 0.2 + i * 0.3], [0.8, 0.2 + i * 0.3]);
  }
  const s = await shot(page);
  const band = (y0: number, y1: number) => {
    const sub = { ...s, h: Math.round((y1 - y0) * s.h), rgba: s.rgba.subarray(Math.round(y0 * s.h) * s.w * 4) };
    return thickness(sub, 0.5) * sub.h / s.h;
  };
  const [a, b, c] = [band(0.1, 0.3), band(0.4, 0.6), band(0.7, 0.9)];
  expect(b).toBeGreaterThan(a * 1.8);
  expect(c).toBeGreaterThan(b * 1.8);
  expect(c / a).toBeGreaterThan(4);
  expect(c / a).toBeLessThan(7);
});

test('slow and fast versions of the same path have the same thickness', async ({ page }) => {
  await drag(page, [0.2, 0.3], [0.8, 0.3], 60, 8);
  await drag(page, [0.2, 0.7], [0.8, 0.7], 2, 0);
  const s = await shot(page);
  const band = (y0: number, y1: number) => {
    const sub = { ...s, h: Math.round((y1 - y0) * s.h), rgba: s.rgba.subarray(Math.round(y0 * s.h) * s.w * 4) };
    return thickness(sub, 0.5) * sub.h;
  };
  const slow = band(0.15, 0.45);
  const fast = band(0.55, 0.85);
  expect(slow).toBeGreaterThan(2);
  expect(Math.abs(slow - fast) / slow).toBeLessThan(0.05);
});

test('a finished stroke looks like it did while being drawn, within one device pixel', async ({ page }) => {
  const a = await at(page, 0.2, 0.2);
  const b = await at(page, 0.8, 0.7);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 30; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / 30, a.y + ((b.y - a.y) * i) / 30 + Math.sin(i / 3) * 10);
  const during = await shot(page);
  await page.mouse.up();
  const after = await shot(page);
  expect(inkBox(during)).not.toBeNull();
  // Simplifying the stored line may move it, but never by a whole device pixel.
  console.log('INKGAP', inkGap(during, after));
  expect(inkGap(during, after)).toBeLessThanOrEqual(1);
});

test('the canvas is square and white in dark mode', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const box = await paperBox(page);
  expect(Math.abs(box.width - box.height)).toBeLessThan(1.5);
  const s = await shot(page);
  for (const [x, y] of [[0.05, 0.05], [0.5, 0.5], [0.95, 0.95]]) expect(isWhite(px(s, x, y))).toBe(true);
  await drag(page, [0.2, 0.5], [0.8, 0.5]);
  const s2 = await shot(page);
  expect(isWhite(px(s2, 0.5, 0.2))).toBe(true);
});

test('the drawing keeps its proportions when the screen is resized or rotated', async ({ page }) => {
  await pick(page, 'Large pen');
  await drag(page, [0.2, 0.25], [0.8, 0.25]);
  await drag(page, [0.8, 0.25], [0.5, 0.85]);
  const before = inkBox(await shot(page))!;
  const vp = page.viewportSize()!;
  await page.setViewportSize({ width: vp.height, height: Math.min(vp.width, 420) });
  await expect.poll(async () => (await paperBox(page)).width).toBeLessThan(vp.width);
  const small = await paperBox(page);
  expect(Math.abs(small.width - small.height)).toBeLessThan(1.5);
  const after = inkBox(await shot(page))!;
  for (const k of ['x0', 'y0', 'x1', 'y1'] as const) expect(Math.abs(after[k] - before[k])).toBeLessThan(0.02);
});

test('the page is one self-contained HTML file, with only the Home Screen files beside it', async ({ page, baseURL }) => {
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  const beside = ['icon-180.png', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest'];
  expect(readdirSync(dist).sort()).toEqual([...beside, 'index.html'].sort());
  // The phone fetches those for the Home Screen. The page works without them, and links to nothing else.
  const html = readFileSync(dist + 'index.html', 'utf8').replace(/<link rel="(manifest|icon|apple-touch-icon)"[^>]* href="\.\/(manifest\.webmanifest|icon-\d+\.png)">/g, '');
  expect(html).not.toMatch(/<(script|link|img)[^>]+(src|href)=["'](?!data:|#)/i);
  expect(html).not.toMatch(/url\(\s*["']?https?:/i);
  const urls: string[] = [];
  page.on('request', (r) => urls.push(r.url()));
  await page.goto('/?local');
  await page.reload();
  expect(urls.filter((u) => !u.startsWith('data:') && !u.startsWith('blob:') && !beside.some((f) => u === baseURL + f))).toEqual([baseURL + '?local', baseURL + '?local']);
});
