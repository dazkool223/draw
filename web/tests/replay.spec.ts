import { test, expect, type Page } from '@playwright/test';
import { at, drag, inkBox, inkGap, isWhite, paperBox, pick, px, record, replayButton, shot } from './helpers';

const press = (page: Page, name: 'Replay' | 'Skip' | 'Undo') =>
  page.evaluate((n) => (document.querySelector(`[aria-label=${n}]`) as HTMLElement).click(), name);
/** Takes over the page's clock and stops it, so that time only moves when the test says so. */
async function freeze(page: Page) {
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
}
const label = (page: Page) => replayButton(page).getAttribute('aria-label');

/** A stroke with exact timestamps, sent straight to Chromium so that its timing is known. */
async function timedStroke(page: Page, pts: Array<{ fx: number; fy: number; ms: number }>) {
  const cdp = await page.context().newCDPSession(page);
  const base = Date.now() / 1000;
  const box = await paperBox(page);
  const send = async (type: string, p: { fx: number; fy: number; ms: number }) => {
    const c = { x: box.x + p.fx * box.width, y: box.y + p.fy * box.height };
    await cdp.send('Input.dispatchMouseEvent', {
      type, x: c.x, y: c.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
      timestamp: base + p.ms / 1000,
    });
  };
  await send('mousePressed', pts[0]);
  for (const p of pts.slice(1)) await send('mouseMoved', p);
  await send('mouseReleased', pts[pts.length - 1]);
}

/** A line from left to right, with a point every `step` ms. */
const line = (fy: number, fromMs: number, toMs: number, step = 20) => {
  const out = [];
  for (let ms = fromMs; ms <= toMs; ms += step) out.push({ fx: 0.1 + (0.8 * (ms - fromMs)) / (toMs - fromMs), fy, ms });
  return out;
};

test.describe('stroke size panel', () => {
  test('is not shown unless the page is opened with ?stats', async ({ page }) => {
    await page.goto('/?local');
    await drag(page, [0.2, 0.5], [0.8, 0.5]);
    await expect(page.getByTestId('stats')).toHaveCount(0);
  });

  test('reports strokes, points before and after simplification, and the row size', async ({ page }) => {
    await page.goto('/?local&stats');
    const panel = page.getByTestId('stats');
    await expect(panel).toContainText('strokes 0');
    // A slightly wavy line drawn with many events.
    const a = await at(page, 0.1, 0.5);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= 80; i++) await page.mouse.move(a.x + i * 3.5, a.y + Math.sin(i / 25) * 60);
    await page.mouse.up();
    const text = (await panel.textContent())!;
    const num = (k: string) => Number(new RegExp(`${k} ([\\d.]+)`).exec(text)![1]);
    expect(num('strokes')).toBe(1);
    expect(num('points before')).toBeGreaterThan(70);
    expect(num('points after')).toBeLessThan(num('points before') * 0.8);
    expect(num('row size')).toBeCloseTo(244 + 6 * num('points after'), -1);
  });
});

test('simplifying a fast curved line moves it by less than a device pixel', async ({ page }) => {
  await page.goto('/?local');
  const c = await at(page, 0.5, 0.5);
  const r = (await paperBox(page)).width * 0.3;
  await page.mouse.move(c.x + r, c.y);
  await page.mouse.down();
  for (let i = 1; i <= 120; i++) {
    const a = (i / 120) * Math.PI * 2.2;
    await page.mouse.move(c.x + Math.cos(a) * r * (1 - i / 400), c.y + Math.sin(a) * r * (1 - i / 400));
  }
  const during = await shot(page);
  await page.mouse.up();
  const after = await shot(page);
  expect(inkBox(during)).not.toBeNull();
  expect(inkGap(during, after)).toBeLessThanOrEqual(1);
});

test('a replay follows the stroke: slow, a pause, then fast', async ({ page }) => {
  await page.goto('/?local');
  const events = await record(page);
  const a = await at(page, 0.1, 0.5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  const box = await paperBox(page);
  const x = (f: number) => box.x + box.width * f;
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(x(0.1 + (0.4 * i) / 12), a.y);
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(1000);
  await page.mouse.move(x(0.52), a.y);
  for (let i = 1; i <= 6; i++) await page.mouse.move(x(0.52 + (0.38 * i) / 6), a.y);
  await page.mouse.up();

  const ev = await events();
  const t0 = ev[0].t;
  const moves = ev.filter((e) => e.type === 'pointermove');
  // The pause is the longest gap between two moves.
  let k = 1;
  for (let i = 1; i < moves.length; i++) if (moves[i].t - moves[i - 1].t > moves[k].t - moves[k - 1].t) k = i;
  const slowEnd = moves[k - 1].t - t0;
  const resume = moves[k].t - t0;
  expect(resume - slowEnd).toBeGreaterThan(900);
  const rawX = (tau: number) => {
    for (let i = 1; i < ev.length; i++) {
      if (ev[i].t - t0 >= tau) {
        const p = ev[i - 1], q = ev[i];
        const f = (tau - (p.t - t0)) / Math.max(1, q.t - p.t);
        return (p.x + (q.x - p.x) * f - box.x) / box.width;
      }
    }
    return (ev[ev.length - 1].x - box.x) / box.width;
  };

  await freeze(page);
  await press(page, 'Replay');
  await page.clock.runFor(20);
  let elapsed = 20;
  const tipAt = async (tau: number) => {
    await page.clock.runFor(tau - elapsed);
    elapsed = tau;
    return inkBox(await shot(page, false))!.x1;
  };
  const slow = await tipAt(slowEnd * 0.4);
  expect(Math.abs(slow - rawX(slowEnd * 0.4))).toBeLessThan(0.05);
  const pauseA = await tipAt(slowEnd + (resume - slowEnd) * 0.25);
  const pauseB = await tipAt(slowEnd + (resume - slowEnd) * 0.75);
  expect(Math.abs(pauseA - 0.5)).toBeLessThan(0.05);
  expect(Math.abs(pauseB - pauseA)).toBeLessThan(0.03);
  await page.clock.runFor(resume - elapsed + 1500);
  expect(await label(page)).toBe('Replay');
  expect(inkBox(await shot(page, false))!.x1).toBeGreaterThan(0.88);
});

test.describe('replay timing', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'timed input uses CDP');
  test.beforeEach(async ({ page }) => {
    await page.goto('/?local');
  });

  test('takes as long as the stroke did, even after points are dropped', async ({ page }) => {
    await timedStroke(page, line(0.5, 0, 2000));
    await freeze(page);
    await press(page, 'Replay');
    await page.clock.runFor(1850);
    expect(await label(page)).toBe('Skip');
    await page.clock.runFor(300);
    expect(await label(page)).toBe('Replay');
  });

  test('waits between strokes are cut to 0.3 seconds', async ({ page }) => {
    await timedStroke(page, line(0.3, 0, 200));
    await page.waitForTimeout(1500);
    await timedStroke(page, line(0.6, 0, 200));
    await freeze(page);
    await press(page, 'Replay');
    await page.clock.runFor(450);
    expect(await label(page)).toBe('Skip');
    await page.clock.runFor(350);
    expect(await label(page)).toBe('Replay');
  });

  test('a long replay is sped up to fit 15 seconds', async ({ page }) => {
    await timedStroke(page, line(0.3, 0, 20000, 250));
    await timedStroke(page, line(0.6, 0, 20000, 250));
    await freeze(page);
    await press(page, 'Replay');
    await page.clock.runFor(14700);
    expect(await label(page)).toBe('Skip');
    await page.clock.runFor(600);
    expect(await label(page)).toBe('Replay');
  });
});

test.describe('ending a replay', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?local');
    await pick(page, 'Red');
    // About 1.5 seconds of drawing.
    const a = await at(page, 0.1, 0.4);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= 15; i++) {
      await page.mouse.move(a.x + i * 20, a.y);
      await page.waitForTimeout(100);
    }
    await page.mouse.up();
  });

  test('Skip shows the finished drawing at once', async ({ page }) => {
    const before = await shot(page);
    await press(page, 'Replay');
    await expect(replayButton(page)).toHaveAttribute('aria-label', 'Skip');
    // A spot the replay reaches only after more than a second, so a slow picture still comes first.
    expect(isWhite(px(before, 0.7, 0.4))).toBe(false);
    expect(isWhite(px(await shot(page), 0.7, 0.4))).toBe(true);
    await press(page, 'Skip');
    expect(await label(page)).toBe('Replay');
    expect((await shot(page)).rgba.equals(before.rgba)).toBe(true);
  });

  test('starting to draw ends the replay, and the new stroke is kept', async ({ page }) => {
    const before = await shot(page);
    await press(page, 'Replay');
    await expect(replayButton(page)).toHaveAttribute('aria-label', 'Skip');
    await pick(page, 'Blue').catch(() => undefined);
    await drag(page, [0.2, 0.8], [0.8, 0.8], 5);
    expect(await label(page)).toBe('Replay');
    const s = await shot(page);
    expect(inkBox(s)).not.toBeNull();
    const [r, , b] = px(s, 0.5, 0.8);
    expect(b).toBeGreaterThan(200);
    expect(r).toBeLessThan(100);
    // The earlier red line is still there.
    const [r2, g2] = px(s, 0.2, 0.4);
    expect(r2).toBeGreaterThan(180);
    expect(g2).toBeLessThan(100);
    expect(s.rgba.equals(before.rgba)).toBe(false);
  });

  test('undo ends the replay and then undoes the last line', async ({ page }) => {
    await press(page, 'Replay');
    await expect(replayButton(page)).toHaveAttribute('aria-label', 'Skip');
    await press(page, 'Undo');
    expect(await label(page)).toBe('Replay');
    expect(inkBox(await shot(page))).toBeNull();
  });

  test('resizing during a replay breaks nothing', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const before = inkBox(await shot(page))!;
    await press(page, 'Replay');
    const vp = page.viewportSize()!;
    await page.waitForTimeout(500);
    await page.setViewportSize({ width: Math.round(vp.width * 0.75), height: vp.height });
    await expect(replayButton(page)).toHaveAttribute('aria-label', 'Replay', { timeout: 6000 });
    const after = inkBox(await shot(page))!;
    for (const k of ['x0', 'y0', 'x1', 'y1'] as const) expect(Math.abs(after[k] - before[k])).toBeLessThan(0.02);
    expect(errors).toEqual([]);
  });

  test('a page that goes to the background finishes the replay', async ({ page }) => {
    await press(page, 'Replay');
    await expect(replayButton(page)).toHaveAttribute('aria-label', 'Skip');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await label(page)).toBe('Replay');
  });
});

test('erasers replay in order and the finished replay matches the picture', async ({ page }) => {
  await page.goto('/?local');
  const events = await record(page);
  await pick(page, 'Large pen');
  await drag(page, [0.1, 0.5], [0.9, 0.5], 10, 40);
  await pick(page, 'Eraser');
  await pick(page, 'Large eraser');
  await drag(page, [0.5, 0.2], [0.5, 0.8], 10, 40);
  const final = await shot(page);
  expect(isWhite(px(final, 0.5, 0.5))).toBe(true);
  const ev = await events();
  const downs = ev.filter((e) => e.type === 'pointerdown').map((e) => e.t);
  const ups = ev.filter((e) => e.type === 'pointerup').map((e) => e.t);
  const lineMs = ups[0] - downs[0];
  const eraseMs = ups[1] - downs[1];

  await freeze(page);
  await press(page, 'Replay');
  await page.clock.runFor(lineMs + 150);
  // The line is done and the eraser has not started: the middle is still inked.
  expect(isWhite(px(await shot(page, false), 0.5, 0.5))).toBe(false);
  await page.clock.runFor(300 + eraseMs + 200);
  expect(await label(page)).toBe('Replay');
  expect((await shot(page, false)).rgba.equals(final.rgba)).toBe(true);
});

for (const kind of ['pen', 'eraser'] as const) {
  test(`a long ${kind} line that splits looks unbroken and undoes in one tap`, async ({ page, context }) => {
    const draw = async (p: Page) => {
      await p.goto(p.url());
      await pick(p, 'Large pen');
      await drag(p, [0.05, 0.3], [0.95, 0.3], 4);
      await drag(p, [0.05, 0.5], [0.95, 0.5], 4);
      await drag(p, [0.05, 0.7], [0.95, 0.7], 4);
      if (kind === 'eraser') {
        await pick(p, 'Eraser');
        await pick(p, 'Medium eraser');
      }
      const o = await at(p, 0.1, 0.5);
      const w = (await paperBox(p)).width;
      await p.mouse.move(o.x, o.y);
      await p.mouse.down();
      // Gentle enough that the curve is wider than the eraser's radius.
      for (let i = 1; i <= 160; i++) await p.mouse.move(o.x + i * ((w * 0.8) / 160), o.y + Math.sin(i / 18) * w * 0.12);
      await p.mouse.up();
    };
    const whole = await context.newPage();
    await whole.goto('/?local&stats');
    await whole.setViewportSize(page.viewportSize()!);
    await draw(whole);
    const parted = await context.newPage();
    await parted.goto('/?local&stats&splitPoints=12');
    await parted.setViewportSize(page.viewportSize()!);
    await draw(parted);

    for (const p of [whole, parted]) await p.addStyleTag({ content: '[data-testid=stats]{visibility:hidden}' });
    const rows = async (p: Page) => Number(/strokes (\d+)/.exec((await p.getByTestId('stats').textContent())!)![1]);
    expect(await rows(whole)).toBe(4);
    expect(await rows(parted)).toBeGreaterThan(6);
    expect(inkGap(await shot(whole), await shot(parted))).toBeLessThanOrEqual(1);

    // One tap on Undo removes the whole line, whatever number of parts it has.
    await parted.getByRole('button', { name: 'Undo' }).click();
    expect(await rows(parted)).toBe(3);
  });
}

test('a split limit that is too small still draws the line instead of freezing the page', async ({ page }) => {
  await page.goto('/?local&splitPoints=1');
  await drag(page, [0.2, 0.5], [0.8, 0.5]);
  expect(isWhite(px(await shot(page), 0.5, 0.5))).toBe(false);
  await expect(replayButton(page)).toBeEnabled();
});
