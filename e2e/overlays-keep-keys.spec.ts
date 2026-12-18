import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { freshApp, mod, withoutFileSystemAccess } from './helpers';

type PaletteName = 'Open document' | 'Command palette';
const overlay = (page: Page, name: PaletteName) => page.getByRole('dialog', { name });
const field = (page: Page, name: PaletteName) => overlay(page, name).getByRole('combobox');

test.describe('overlays keep working after a click on their own text', () => {
  test('quick open: the Esc hint is a button that closes it', async ({ page }) => {
    await freshApp(page);
    await page.keyboard.press('Alt+s');
    await overlay(page, 'Open document').getByRole('button', { name: 'Close' }).click();
    await expect(overlay(page, 'Open document')).toHaveCount(0);
  });

  test('quick open: typing, arrows and Escape work after a click on a label or the footer', async ({
    page,
  }) => {
    await freshApp(page);
    await page.keyboard.press(`${mod}+Shift+F`);
    const search = page.getByRole('searchbox', { name: 'Search everything' });
    await search.fill('zzqqxxnothing');
    await page.getByRole('button', { name: 'Open by name instead' }).click();
    const dialog = overlay(page, 'Open document');
    await expect(dialog).toBeVisible();
    await expect(field(page, 'Open document')).toBeFocused();

    // The group label and the footer hint take no focus of their own.
    await dialog.getByText('Recent', { exact: true }).click();
    await expect(field(page, 'Open document')).toBeFocused();
    await page.keyboard.type('wel');
    await expect(field(page, 'Open document')).toHaveValue('wel');
    await page.keyboard.press('ArrowDown');
    await expect(field(page, 'Open document')).toHaveAttribute('aria-activedescendant', /-1$/);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    // Focus goes back to what had it before: the button that opened the overlay.
    await expect(page.getByRole('button', { name: 'Open by name instead' })).toBeFocused();

    // Opened from the keyboard instead: back to the field that had focus.
    await search.focus();
    await page.keyboard.press('Alt+s');
    await expect(dialog).toBeVisible();
    await dialog.getByText('to navigate').click();
    await expect(field(page, 'Open document')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(search).toBeFocused();
  });

  test('quick open: nothing behind it takes focus, and Escape closes it when focus is lost', async ({
    page,
  }) => {
    await freshApp(page);
    await page.keyboard.press('Alt+s');
    const dialog = overlay(page, 'Open document');
    await expect(dialog).toBeVisible();

    // The page behind is inert: a control there cannot pull focus out of the overlay.
    await page
      .getByRole('button', { name: 'New document' })
      .first()
      .evaluate((el) => el.focus());
    await expect(field(page, 'Open document')).toBeFocused();
    await page.keyboard.type('abc');
    await expect(field(page, 'Open document')).toHaveValue('abc');

    // Should focus be lost anyway, Escape is still the way out.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    // The page is usable again.
    await page
      .getByRole('button', { name: 'New document' })
      .first()
      .evaluate((el) => el.focus());
    await expect(page.getByRole('button', { name: 'New document' }).first()).toBeFocused();
  });

  test('command palette: keys keep working after a click on a group label', async ({ page }) => {
    await freshApp(page);
    await page.keyboard.press(`${mod}+K`);
    const dialog = overlay(page, 'Command palette');
    await dialog.locator('.section-label').first().click();
    await expect(field(page, 'Command palette')).toBeFocused();
    await page.keyboard.type('theme');
    await expect(field(page, 'Command palette')).toHaveValue('theme');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });
});

test.describe('the frame itself can hold focus', () => {
  const typeOnFrame = async (page: Page, name: PaletteName, text: string) => {
    await overlay(page, name).focus();
    await expect(overlay(page, name)).toBeFocused();
    await page.keyboard.type(text);
    await expect(field(page, name)).toHaveValue(text);
  };

  test('quick open: text typed with the frame focused goes to the field', async ({ page }) => {
    await freshApp(page);
    await page.keyboard.press('Alt+s');
    await expect(overlay(page, 'Open document')).toBeVisible();
    await typeOnFrame(page, 'Open document', 'wel');
    await overlay(page, 'Open document').focus();
    await page.keyboard.press('Escape');
    await expect(overlay(page, 'Open document')).toHaveCount(0);
  });

  test('quick open: Enter with the frame focused opens the highlighted document', async ({
    page,
  }) => {
    await freshApp(page);
    await page.keyboard.press('Alt+s');
    const dialog = overlay(page, 'Open document');
    await expect(dialog).toBeVisible();
    await dialog.focus();
    await expect(dialog).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/#\/doc\//);
  });
});

test('menus: the arrow keys and Escape still work after a click on a separator', async ({
  page,
}) => {
  await freshApp(page);
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  const menu = page.getByRole('menu');
  await menu.locator('[role="separator"]').first().click();
  // The click leaves focus in the menu instead of dropping it to the page.
  await expect(menu).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'File', exact: true })).toBeFocused();
});

test.describe('tablet drawer', () => {
  const drawer = (page: Page) => page.getByRole('dialog', { name: 'Sidebar' });
  /** The empty space of the file list under its last row, which takes no focus of its own. */
  const belowFiles = async (tree: Locator) => {
    const box = (await tree.boundingBox())!;
    await tree.page().mouse.click(box.x + 150, box.y + box.height + 20);
  };

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 900 });
  });

  test('Escape still closes it after a click on empty space', async ({ page }) => {
    await freshApp(page);
    await page.getByRole('button', { name: 'Open sidebar' }).click();
    const files = drawer(page).getByRole('tree');
    await expect(files).toBeVisible();
    await belowFiles(files);
    // The click leaves focus in the drawer instead of dropping it to the page.
    await expect(drawer(page)).toBeVisible();
    await expect(drawer(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(drawer(page)).toHaveCount(0);
  });

  test('quick open from the drawer closes the drawer first', async ({ page }) => {
    await freshApp(page);
    await page.getByRole('button', { name: 'Open sidebar' }).click();
    await drawer(page)
      .getByRole('button', { name: /^Search/ })
      .click();
    await expect(overlay(page, 'Open document')).toBeVisible();
    await expect(drawer(page)).toHaveCount(0);
    await expect(field(page, 'Open document')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(overlay(page, 'Open document')).toHaveCount(0);
  });
});

test.describe('sheet popovers', () => {
  const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const openSales = async (page: Page) => {
    await freshApp(page);
    await page.getByRole('button', { name: 'Import' }).first().click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('menuitem', { name: 'Files…' }).click();
    await (
      await chooser
    ).setFiles({
      name: 'sales.xlsx',
      mimeType: XLSX,
      buffer: readFileSync(resolve(process.cwd(), 'fixtures', 'sales.xlsx')),
    });
    await page.getByRole('treeitem', { name: 'sales.xlsx' }).click();
    await expect(page.getByTestId('sheet-grid')).toBeVisible();
  };

  test.beforeEach(({ page }) => withoutFileSystemAccess(page));

  test('the column filter still closes on Escape after a click on its title', async ({ page }) => {
    await openSales(page);
    const grid = page.getByTestId('sheet-grid');
    await grid.getByRole('columnheader', { name: /^F\b/ }).hover();
    await page.getByRole('button', { name: 'Filter column F' }).click();
    const panel = page.getByTestId('column-filter');
    await expect(panel).toBeVisible();
    await panel.getByText(/^Filter F/).click();
    // The click leaves focus in the panel instead of dropping it to the page.
    await expect(panel).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  });

  test('the color palette keeps its keys after a click on one of its labels', async ({ page }) => {
    await openSales(page);
    await page.getByTestId('sheet-grid').locator('[data-cell="B2"]').click();
    await page.getByRole('button', { name: 'Fill color' }).click();
    const palette = page.getByTestId('color-palette');
    await expect(palette).toBeVisible();
    await palette.getByText('Apply to', { exact: true }).click();
    // The click leaves focus in the palette instead of dropping it to the page.
    await expect(palette).toBeFocused();
    // An arrow key picks the swatches back up from the first one.
    await page.keyboard.press('ArrowDown');
    await expect(palette.locator('[data-swatch="palette"]').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);
  });
});
