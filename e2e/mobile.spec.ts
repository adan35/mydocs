import { expect, test } from '@playwright/test';
import { freshApp } from './helpers';

test('phone layout uses bottom navigation and full-screen views', async ({ page }) => {
  await freshApp(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav).toBeVisible();
  await nav.getByRole('button', { name: 'Files' }).click();
  await page.getByRole('main').getByRole('button', { name: 'Guides', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Markdown guide.md', exact: true })
    .click();
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.getByRole('button', { name: 'Read', exact: true }).click();
  await expect(page.locator('.prose h1')).toHaveText(/Markdown guide/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('phone: usable filter box, and toasts never cover an open sheet', async ({ page }) => {
  await freshApp(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: 'Files' }).click();
  const filter = page.getByRole('searchbox', { name: 'Filter by name' });
  expect((await filter.boundingBox())!.width).toBeGreaterThan(200);

  // Trash a document (shows an Undo toast), then open the More sheet straight away.
  await page.getByRole('main').getByRole('button', { name: 'Guides', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Markdown guide.md', exact: true })
    .click();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Move to Trash' }).click();
  await expect(page.getByText(/moved to Trash/)).toBeVisible();
  await nav.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
});

test('phone: the PDF export preview fits the dialog', async ({ page }) => {
  await freshApp(page);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Files' })
    .click();
  await page.getByRole('main').getByRole('button', { name: 'Guides', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Markdown guide.md', exact: true })
    .click();
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Convert or export/ }).click();
  const dialog = page.getByRole('dialog', { name: /Convert or export/ });
  await dialog.getByRole('radio', { name: /^PDF/ }).click();
  const preview = dialog.getByTestId('pdf-preview');
  await expect(preview.locator('canvas').first()).toBeVisible();
  const fit = await preview.evaluate((el) => ({
    scroll: el.scrollWidth,
    client: el.clientWidth,
    page: el.querySelector('[data-page]')!.getBoundingClientRect().width,
  }));
  expect(fit.scroll).toBeLessThanOrEqual(fit.client);
  expect(fit.page).toBeLessThanOrEqual(fit.client);
});

test('phone: split view stacks source over preview and scrolls them together', async ({ page }) => {
  await freshApp(page);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Files' })
    .click();
  await page.getByRole('main').getByRole('button', { name: 'Guides', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Markdown guide.md', exact: true })
    .click();
  await expect(page.locator('.cm-content')).toBeVisible();
  await page
    .getByRole('group', { name: 'View mode' })
    .getByRole('button', { name: 'Split', exact: true })
    .click();
  const preview = page.locator('[data-testid="preview-pane"]');
  await expect(preview).toBeVisible();
  const src = await page.locator('.cm-scroller').boundingBox();
  const pre = await preview.boundingBox();
  expect(src!.y + src!.height).toBeLessThanOrEqual(pre!.y + 2);
  expect(src!.width).toBeGreaterThan(300);

  const scrollTop = () => preview.evaluate((el) => el.scrollTop);
  expect(await scrollTop()).toBe(0);
  await page.locator('.cm-scroller').hover();
  await page.mouse.wheel(0, 700);
  await expect.poll(scrollTop).toBeGreaterThan(50);
});

test('phone: Reveal in Files opens the files drawer on the file', async ({ page }) => {
  await freshApp(page);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Files' })
    .click();
  await page.getByRole('main').getByRole('button', { name: 'Guides', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Markdown guide.md', exact: true })
    .click();
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Reveal in Files' }).click();
  const drawer = page.getByRole('navigation', { name: 'Workspace' });
  await expect(drawer.getByRole('treeitem', { name: 'Markdown guide.md' })).toBeVisible();
});

test('phone: Table and Tasks fit, and the document opens as a sheet', async ({ page }) => {
  await freshApp(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  for (const name of ['Tasks', 'Table']) {
    await nav.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name }).click();
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
  await page.locator('.name-btn').first().click();
  const sheet = page.getByRole('complementary', { name: /^Document: / });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Close document' }).click();
  await expect(sheet).toBeHidden();
});

test('phone: a switch is as tall as the filters beside it, and its fill stays inside the frame', async ({
  page,
}) => {
  await page.goto('/#/graph');
  const scope = page.getByRole('group', { name: 'Scope' });
  const frame = (await scope.boundingBox())!;
  const select = (await page.getByLabel('Filter by folder').boundingBox())!;
  const on = (await scope.getByRole('button', { name: 'Whole workspace' }).boundingBox())!;
  expect(frame.height).toBe(select.height);
  expect(frame.y).toBe(select.y);
  // 3px frame plus a 2px gap, the same on every side.
  expect(on.x - frame.x).toBeCloseTo(5, 0);
  expect(on.y - frame.y).toBeCloseTo(5, 0);
  expect(frame.y + frame.height - on.y - on.height).toBeCloseTo(5, 0);
});
