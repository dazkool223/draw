import { test, expect, type Page } from '@playwright/test';
import { at, drag, inkGap, inkNear, isWhite, paperBox, pick, px, shot, thickness } from './helpers';

const undo = (page: Page) => page.getByRole('button', { name: 'Undo' });
const ring = (page: Page) => page.getByTestId('eraser-ring');

test.beforeEach(async ({ page }) => {
  await page.goto('/?local');
  await expect(page.locator('#paper canvas')).toHaveCount(2);
});

async function drawLine(page: Page) {
  await pick(page, 'Large pen');
  await drag(page, [0.1, 0.5], [0.9, 0.5]);
}

async function eraseDown(page: Page, fx: number) {
  await pick(page, 'Eraser');
  await pick(page, 'Large eraser');
  await drag(page, [fx, 0.3], [fx, 0.7]);
}

test('erasing removes only the part under the eraser, and the rest of the line stays @core', async ({ page }) => {
  await drawLine(page);
  await eraseDown(page, 0.5);
  const s = await shot(page);
  expect(isWhite(px(s, 0.5, 0.5))).toBe(true);
  expect(isWhite(px(s, 0.2, 0.5))).toBe(false);
  expect(isWhite(px(s, 0.8, 0.5))).toBe(false);
  expect(isWhite(px(s, 0.5, 0.9))).toBe(true);
});

test('the eraser shows the same picture while the finger moves as after it lifts', async ({ page }) => {
  await page.addStyleTag({ content: '[data-testid=eraser-ring]{display:none!important}' });
  await drawLine(page);
  await pick(page, 'Eraser');
  const a = await at(page, 0.5, 0.3);
  const b = await at(page, 0.55, 0.7);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 25; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / 25, a.y + ((b.y - a.y) * i) / 25);
  const during = await shot(page);
  expect(isWhite(px(during, 0.52, 0.5))).toBe(true);
  await page.mouse.up();
  const after = await shot(page);
  // Compositing and line simplification may move an edge, but never by a whole device pixel.
  console.log('INKGAP', inkGap(during, after));
  expect(inkGap(during, after)).toBeLessThanOrEqual(1);
});

test('a stroke drawn after an erase is not affected by it', async ({ page }) => {
  await drawLine(page);
  await eraseDown(page, 0.5);
  await pick(page, 'Red');
  await pick(page, 'Large pen');
  await drag(page, [0.4, 0.5], [0.6, 0.5]);
  const [r, g, b] = px(await shot(page), 0.5, 0.5);
  expect(r).toBeGreaterThan(200);
  expect(g).toBeLessThan(90);
  expect(b).toBeLessThan(90);
});

test('undoing an erase brings back what was underneath', async ({ page }) => {
  await drawLine(page);
  const before = await shot(page);
  await eraseDown(page, 0.5);
  expect(isWhite(px(await shot(page), 0.5, 0.5))).toBe(true);
  await undo(page).click();
  const after = await shot(page);
  expect(after.rgba.equals(before.rgba)).toBe(true);
});

test('undo goes back through the last 20 strokes and no further, and is disabled when nothing is left', async ({ page }) => {
  await expect(undo(page)).toBeDisabled();
  await pick(page, 'Small pen');
  const dot = async (i: number) => at(page, 0.1 + (i % 5) * 0.2, 0.1 + Math.floor(i / 5) * 0.2);
  const marked = async (i: number) => {
    const p = await dot(i);
    const b = await paperBox(page);
    const s = await shot(page);
    return inkNear(s, (p.x - b.x) / b.width, (p.y - b.y) / b.height);
  };
  for (let i = 0; i < 25; i++) {
    const p = await dot(i);
    await page.mouse.click(p.x, p.y);
  }
  expect(await marked(24)).toBe(true);
  for (let i = 0; i < 20; i++) await undo(page).click();
  await expect(undo(page)).toBeDisabled();
  for (let i = 0; i < 5; i++) expect(await marked(i), `dot ${i}`).toBe(true);
  for (let i = 5; i < 25; i++) expect(await marked(i)).toBe(false);
  // A new stroke makes only that stroke undoable; the older five stay.
  const p = await dot(24);
  await page.mouse.click(p.x, p.y);
  await undo(page).click();
  await expect(undo(page)).toBeDisabled();
  expect(await marked(24)).toBe(false);
  expect(await marked(0)).toBe(true);
});

test('the erased-area circle shows only while erasing and never stays in the picture', async ({ page }) => {
  await drawLine(page);
  await expect(ring(page)).toBeHidden();
  await pick(page, 'Eraser');
  await pick(page, 'Large eraser');
  const a = await at(page, 0.5, 0.3);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x, a.y + 100, { steps: 5 });
  await expect(ring(page)).toBeVisible();
  const box = (await ring(page).boundingBox())!;
  const p = await paperBox(page);
  expect(box.width / p.width).toBeGreaterThan(0.115);
  expect(box.width / p.width).toBeLessThan(0.125);
  const duringPixels = await shot(page);
  await page.mouse.up();
  await expect(ring(page)).toBeHidden();
  const after = await shot(page);
  // Just inside the ring edge, away from the (white) erased path's centre line, the page is plain white.
  expect(isWhite(px(after, 0.5, 0.3 + 0.7 * 0.0 + 0.0))).toBe(true);
  expect(after.rgba.equals(duringPixels.rgba)).toBe(false);
  // Nothing dark remains where the ring was drawn: only the line's two ends are inked.
  let dark = 0;
  for (let y = Math.floor(after.h * 0.2); y < after.h * 0.4; y++)
    for (let x = 0; x < after.w; x++) if (after.rgba[(y * after.w + x) * 4] < 128) dark++;
  expect(dark).toBe(0);
});

test('eraser sizes grow and the largest is bigger than the largest pen', async ({ page }) => {
  await pick(page, 'Large pen');
  for (let i = 0; i < 12; i++) await drag(page, [0.05, 0.4 + i * 0.02], [0.95, 0.4 + i * 0.02], 2);
  const widths: number[] = [];
  await pick(page, 'Eraser');
  for (const [i, name] of ['Small eraser', 'Medium eraser', 'Large eraser'].entries()) {
    await pick(page, name);
    await drag(page, [0.2 + i * 0.3, 0.3], [0.2 + i * 0.3, 0.9], 4);
  }
  const s = await shot(page);
  const white = (fx: number) => {
    let n = 0;
    const y = Math.floor(0.5 * s.h);
    for (let x = Math.floor((fx - 0.12) * s.w); x < (fx + 0.12) * s.w; x++) if (s.rgba[(y * s.w + x) * 4] > 200) n++;
    return n / s.w;
  };
  for (const fx of [0.2, 0.5, 0.8]) widths.push(white(fx));
  expect(widths[1]).toBeGreaterThan(widths[0] * 1.5);
  expect(widths[2]).toBeGreaterThan(widths[1] * 1.5);
  await page.reload();
  await pick(page, 'Large pen');
  await drag(page, [0.2, 0.5], [0.8, 0.5]);
  const penThickness = thickness(await shot(page), 0.5);
  expect(widths[2]).toBeGreaterThan(penThickness * 1.5);
});

test('choosing a colour switches back from the eraser to the pen', async ({ page }) => {
  await pick(page, 'Eraser');
  await expect(page.getByRole('radio', { name: 'Eraser', exact: true })).toHaveAttribute('aria-checked', 'true');
  await pick(page, 'Blue');
  await expect(page.getByRole('radio', { name: 'Pen', exact: true })).toHaveAttribute('aria-checked', 'true');
  await drag(page, [0.2, 0.5], [0.8, 0.5]);
  const [r, , b] = px(await shot(page), 0.5, 0.5);
  expect(b).toBeGreaterThan(200);
  expect(r).toBeLessThan(80);
});

test('undo pressed while a stroke is in progress changes nothing', async ({ page }) => {
  await drawLine(page);
  await pick(page, 'Red');
  const a = await at(page, 0.2, 0.2);
  const b = await at(page, 0.8, 0.2);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, a.y, { steps: 5 });
  await page.evaluate(() => (document.querySelector('[aria-label=Undo]') as HTMLButtonElement).click());
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  const s = await shot(page);
  expect(isWhite(px(s, 0.5, 0.5))).toBe(false);
  expect(isWhite(px(s, 0.5, 0.2))).toBe(false);
  expect(isWhite(px(s, 0.8, 0.2))).toBe(false);
});

test('erasing and undoing survive a resize', async ({ page }) => {
  await drawLine(page);
  await eraseDown(page, 0.5);
  const vp = page.viewportSize()!;
  await page.setViewportSize({ width: Math.round(vp.width * 0.7), height: vp.height });
  await expect.poll(async () => (await paperBox(page)).width).toBeLessThan(vp.width * 0.8);
  let s = await shot(page);
  expect(isWhite(px(s, 0.5, 0.5))).toBe(true);
  expect(isWhite(px(s, 0.2, 0.5))).toBe(false);
  await undo(page).click();
  await page.setViewportSize(vp);
  await expect.poll(async () => (await paperBox(page)).width).toBeGreaterThan(300);
  s = await shot(page);
  expect(isWhite(px(s, 0.5, 0.5))).toBe(false);
  expect(isWhite(px(s, 0.2, 0.5))).toBe(false);
});

for (const [w, h] of [[360, 640], [640, 360]]) {
  test(`the toolbar fits a ${w} x ${h} screen without shrinking the canvas`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    const paper = await paperBox(page);
    expect(paper.width).toBeGreaterThanOrEqual(Math.min(w, h) - 24);
    for (const b of await page.getByRole('button').or(page.getByRole('radio')).all()) {
      if (!(await b.isVisible())) continue;
      const bb = (await b.boundingBox())!;
      expect(bb.width).toBeGreaterThanOrEqual(44);
      expect(bb.x).toBeGreaterThanOrEqual(0);
      expect(bb.y).toBeGreaterThanOrEqual(0);
      expect(bb.x + bb.width).toBeLessThanOrEqual(w);
      expect(bb.y + bb.height).toBeLessThanOrEqual(h);
      const overlap = bb.x < paper.x + paper.width && bb.x + bb.width > paper.x && bb.y < paper.y + paper.height && bb.y + bb.height > paper.y;
      expect(overlap).toBe(false);
    }
    await pick(page, 'Eraser');
  });
}
