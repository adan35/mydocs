import { expect, test } from '@playwright/test';
import { freshApp, newDocInRoot, typeInEditor, waitSaved } from './helpers';

const WIDTHS = [320, 375, 390, 414, 768, 1024, 1280, 1366, 1440, 1920, 2560];

for (const width of WIDTHS) {
  test(`no horizontal overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 768 ? 740 : 900 });
    await freshApp(page);
    const overflowNow = () =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await page.goto('/#/');
    const start = page.getByRole('button', { name: /^Start writing/ });
    await expect(start).toBeVisible();
    expect(await overflowNow(), 'overflow on the start screen').toBeLessThanOrEqual(0);
    await start.click();
    await expect(page.locator('.cm-content')).toBeVisible();
    for (const hash of [
      '#/',
      '#/folder',
      '#/search?q=markdown',
      '#/trash',
      '#/settings',
      '#/notes',
      '#/graph',
    ]) {
      await page.goto(`/${hash}`);
      await page.waitForTimeout(150);
      expect(await overflowNow(), `overflow on ${hash}`).toBeLessThanOrEqual(0);
    }
  });
}

test('the narrowest sidebar keeps "New document" on one line, and Home never scrolls sideways', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('mydoc:sidebar-width', '200');
    localStorage.setItem('mydoc:settings', JSON.stringify({ palette: 'chonkpop' }));
  });
  await page.setViewportSize({ width: 1100, height: 800 });
  await freshApp(page);
  await newDocInRoot(
    page,
    'A really long quarterly planning document name that never ends 2026.md',
  );
  await typeInEditor(page, 'A few words');
  await waitSaved(page);
  await page.goto('/#/');
  const label = page.locator('.sidebar-new > span');
  await page.locator('.sidebar-new').hover();
  const box = await label.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return { lines: range.getClientRects().length, cut: el.scrollWidth - el.clientWidth };
  });
  expect(box).toEqual({ lines: 1, cut: 0 });

  // The day names stand in one column, each beside its own row of the chart.
  const days = await Promise.all(
    ['Mon', 'Wed', 'Fri'].map((d) =>
      page.getByRole('region', { name: 'Writing' }).getByText(d, { exact: true }).boundingBox(),
    ),
  );
  const rights = days.map((b) => Math.round(b!.x + b!.width));
  expect(new Set(rights).size).toBe(1);

  for (const width of [390, 1024, 1100, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const overflow = await page
      .locator('#main > .scroll-area')
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow, `Home at ${width}px`).toBeLessThanOrEqual(0);
  }
});
