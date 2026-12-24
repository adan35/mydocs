import { test, expect, type Page } from '@playwright/test';
import { freshApp, mod, newDocInRoot, prompt, setDoc, typeInEditor, waitSaved } from './helpers';

const side = (page: Page, name: 'Left' | 'Right') =>
  page.getByRole('region', { name: new RegExp(`^${name} document`) });
const editor = (page: Page, name: 'Left' | 'Right') => side(page, name).locator('.cm-content');

async function twoDocs(page: Page) {
  await freshApp(page);
  await newDocInRoot(page, 'Alpha');
  await typeInEditor(page, 'alpha text');
  await newDocInRoot(page, 'Beta');
  await typeInEditor(page, 'beta text');
  await waitSaved(page);
}

async function openToSide(page: Page, name: RegExp) {
  await page.getByRole('tab', { name }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open to the side' }).click();
}

test.describe('two documents side by side', () => {
  test('both are editable, saved, and still there after a reload', async ({ page }) => {
    await twoDocs(page);
    await openToSide(page, /Alpha/);
    await expect(editor(page, 'Left')).toContainText('beta text');
    await expect(editor(page, 'Right')).toContainText('alpha text');

    await editor(page, 'Right').click();
    await page.keyboard.press(`${mod}+End`);
    await page.keyboard.type(' plus');
    await editor(page, 'Left').click();
    await page.keyboard.press(`${mod}+End`);
    await page.keyboard.type(' more');
    await expect(page.getByRole('tab', { selected: true })).toContainText('Beta');
    await expect(side(page, 'Left').getByRole('status').first()).toHaveText(/Saved/);
    await expect(side(page, 'Right').getByRole('status').first()).toHaveText(/Saved/);

    await page.reload();
    await expect(editor(page, 'Left')).toHaveText(/beta text more$/);
    await expect(editor(page, 'Right')).toHaveText(/alpha text plus$/);
  });

  test('the same document on both sides stays one document, with one undo', async ({ page }) => {
    await twoDocs(page);
    await page.keyboard.press('Alt+\\');
    await expect(editor(page, 'Right')).toBeFocused();
    await page.keyboard.press(`${mod}+End`);
    await page.keyboard.type(' right');
    await expect(editor(page, 'Left')).toContainText('beta text right');
    await editor(page, 'Left').click();
    await page.keyboard.press(`${mod}+End`);
    await page.keyboard.type(' left');
    await expect(editor(page, 'Right')).toContainText('beta text right left');

    // Undo on one side takes back what was typed on the other too.
    await editor(page, 'Right').click();
    for (let i = 0; i < 4; i++) await page.keyboard.press(`${mod}+z`);
    await expect(editor(page, 'Right')).not.toContainText('right');
    await expect(editor(page, 'Left')).not.toContainText('right');
    await page.keyboard.press(`${mod}+End`);
    await page.keyboard.type(' kept');

    // Each side has its own view.
    await side(page, 'Right').getByRole('button', { name: 'Rich', exact: true }).click();
    await expect(editor(page, 'Left')).toContainText('kept');
    await side(page, 'Right').locator('.prose [contenteditable="true"]').last().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' rich');
    await editor(page, 'Left').click();
    await expect(editor(page, 'Left')).toContainText('kept rich');

    // Closing the side whose editor came first loses nothing.
    await side(page, 'Right').getByRole('button', { name: 'Source', exact: true }).click();
    await side(page, 'Left').getByRole('button', { name: 'Close this side' }).click();
    await expect(page.locator('.cm-content')).toHaveCount(1);
    await typeInEditor(page, ' end');
    await waitSaved(page);
    await page.reload();
    await expect(page.locator('.cm-content')).toContainText('kept rich end');
  });

  test('commands, tabs and links act on the side in use', async ({ page }) => {
    await twoDocs(page);
    await openToSide(page, /Alpha/);
    // Find opens in the side in use only.
    await editor(page, 'Left').click();
    await page.keyboard.press(`${mod}+f`);
    await expect(side(page, 'Left').locator('.cm-search')).toBeVisible();
    await expect(side(page, 'Right').locator('.cm-search')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // The other side by keyboard; typing goes there.
    await page.keyboard.press('Alt+o');
    await expect(editor(page, 'Right')).toBeFocused();
    // From the palette, focus ends up in the document on screen.
    await page.keyboard.press(`${mod}+k`);
    await page.getByRole('dialog').getByRole('combobox').fill('Close side by side');
    await page.keyboard.press('Enter');
    await expect(page.locator('.cm-content')).toHaveCount(1);
    await expect(page.locator('.cm-content')).toBeFocused();
    await expect(page.locator('.cm-content')).toContainText('alpha text');

    // A tab already shown on the other side is gone to, not shown twice.
    await openToSide(page, /Beta/);
    await page.getByRole('tab', { name: /Alpha/ }).first().click();
    await expect(page.locator('[data-pane="active"] .cm-content')).toContainText('alpha text');
    await expect(page.locator('[data-pane="inactive"] .cm-content')).toContainText('beta text');

    // Closing a document leaves the other one.
    await page.keyboard.press('Alt+w');
    await expect(page.locator('.cm-content')).toHaveCount(1);
    await expect(page.locator('.cm-content')).toContainText('beta text');
  });

  test('moving a document to Trash leaves the other one on screen', async ({ page }) => {
    await twoDocs(page);
    await openToSide(page, /Alpha/);
    await side(page, 'Right').getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Move to Trash' }).click();
    await expect(page.locator('.cm-content')).toHaveCount(1);
    await expect(page.locator('.cm-content')).toContainText('beta text');
    // Undo brings the text back whole.
    await page.getByRole('button', { name: 'Undo', exact: true }).last().click();
    await page.getByRole('treeitem', { name: /Alpha/ }).click();
    await expect(page.locator('.cm-content')).toContainText('alpha text');
  });

  test('leaving a sheet cell for the other side keeps the value and the focus', async ({
    page,
  }) => {
    await twoDocs(page);
    await setDoc(page, '| A | B |\n| - | - |\n| one | two |\n');
    await openToSide(page, /Alpha/);
    await side(page, 'Left').getByRole('button', { name: 'Sheet', exact: true }).click();
    await side(page, 'Left').getByRole('gridcell', { name: 'one' }).dblclick();
    await page.keyboard.press(`${mod}+a`);
    await page.keyboard.type('changed');
    await editor(page, 'Right').click();
    await expect(side(page, 'Left').getByRole('gridcell', { name: 'changed' })).toBeVisible();
    await expect(editor(page, 'Right')).toBeFocused();
    // Closing the side in use hands the keyboard to the document that stays.
    await side(page, 'Left').getByRole('button', { name: 'Close this side' }).click();
    await expect(page.locator('.cm-content')).toBeFocused();
    await expect(page.locator('.cm-content')).toContainText('alpha text');
  });

  test('a new document opens on the side in use, and phones show one side', async ({ page }) => {
    await twoDocs(page);
    await openToSide(page, /Alpha/);
    await page
      .getByRole('button', { name: 'New document', exact: true })
      .first()
      .click({
        modifiers: ['Shift'],
      });
    await expect(editor(page, 'Left')).toContainText('beta text');
    await side(page, 'Right').getByRole('navigation').getByRole('button').last().click();
    await prompt(page, 'Gamma');
    await expect(side(page, 'Right')).toHaveAccessibleName(/Gamma/);
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(page.locator('.cm-content')).toHaveCount(1);
  });
});
