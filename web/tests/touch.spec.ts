import { test, expect } from '@playwright/test';
import { inkBox, paperBox, shot, isWhite, px } from './helpers';

test.skip(({ browserName }) => browserName !== 'chromium', 'uses CDP multi-touch');
test.use({ hasTouch: true });

type Pt = { x: number; y: number; id: number };

async function touchSession(page: import('@playwright/test').Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, touchPoints: Pt[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  return send;
}

test.beforeEach(async ({ page }) => {
  await page.goto('/?local');
});

test('a second simultaneous finger leaves no mark', async ({ page }) => {
  const send = await touchSession(page);
  const b = await paperBox(page);
  const p = (fx: number, fy: number, id: number): Pt => ({ x: b.x + fx * b.width, y: b.y + fy * b.height, id });
  await send('touchStart', [p(0.2, 0.25, 1)]);
  await send('touchStart', [p(0.2, 0.25, 1), p(0.2, 0.75, 2)]);
  for (let i = 1; i <= 15; i++) {
    const f = 0.2 + (0.6 * i) / 15;
    await send('touchMove', [p(f, 0.25, 1), p(f, 0.75, 2)]);
  }
  await send('touchEnd', []);
  const s = await shot(page);
  expect(isWhite(px(s, 0.5, 0.25))).toBe(false);
  expect(isWhite(px(s, 0.5, 0.75))).toBe(true);
  const box = inkBox(s)!;
  expect(box.y1).toBeLessThan(0.4);
});

test('drawing with a finger does not scroll the page', async ({ page }) => {
  // Make the page scrollable so that a missing touch-action would show.
  await page.addStyleTag({
    content: 'html,body{overflow:auto!important;position:static!important;height:auto!important;touch-action:auto!important;overscroll-behavior:auto!important} body::after{content:"";display:block;height:3000px}',
  });
  const send = await touchSession(page);
  const b = await paperBox(page);
  // A swipe up over the canvas: the browser would scroll the page unless the canvas claims the gesture.
  const p = (fy: number): Pt => ({ x: b.x + b.width / 2, y: b.y + fy * b.height, id: 1 });
  await send('touchStart', [p(0.9)]);
  for (let i = 1; i <= 20; i++) await send('touchMove', [p(0.9 - (0.8 * i) / 20)]);
  await send('touchEnd', []);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(inkBox(await shot(page))).not.toBeNull();
});
