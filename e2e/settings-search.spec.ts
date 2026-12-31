import { expect, test } from '@playwright/test';
import { freshApp } from './helpers';

test('the Settings search shows only what matches', async ({ page }) => {
  await freshApp(page);
  await page.goto('/#/settings');
  const search = page.getByRole('searchbox', { name: 'Search settings' });
  const heading = (name: string) => page.getByRole('heading', { name, exact: true });

  await search.fill('spell check');
  await expect(page.getByRole('switch', { name: 'Spellcheck' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Word wrap' })).toBeHidden();
  await expect(heading('Editor')).toBeVisible();
  await expect(heading('Appearance')).toBeHidden();
  await expect(page.getByText('1 setting found')).toBeAttached();

  // A setting stays usable while found.
  await page.getByRole('switch', { name: 'Spellcheck' }).click();
  await expect(page.getByRole('switch', { name: 'Spellcheck' })).toBeVisible();

  await search.fill('dark mode');
  await expect(page.getByRole('radio', { name: 'Dark', exact: true })).toBeVisible();
  await search.fill('chonkpop');
  await expect(page.getByText('Color palette')).toBeVisible();
  await search.fill('reset');
  await expect(page.getByRole('button', { name: 'Reset settings to defaults' })).toBeVisible();

  await search.fill('zzz');
  await expect(page.getByText('No settings match “zzz”.')).toBeVisible();
  await expect(heading('Editor')).toBeHidden();

  // Stays in reach from the bottom of the page.
  await search.fill('');
  await page.getByRole('button', { name: 'Reset settings to defaults' }).scrollIntoViewIfNeeded();
  await expect(search).toBeInViewport();
});

test('a setting keeps focus when its text stops matching the search', async ({ page }) => {
  await freshApp(page);
  await page.goto('/#/settings');
  await page.getByRole('searchbox', { name: 'Search settings' }).fill('picked for');
  const model = page.getByRole('combobox', { name: 'Model' });
  await model.click();
  await page.keyboard.type('my-model');
  await expect(model).toBeFocused();
  await expect(model).toHaveValue('my-model');
  // Once left, the row goes and the page says why it is empty.
  await model.blur();
  await expect(model).toBeHidden();
  await expect(page.getByText('No settings match “picked for”.')).toBeVisible();
});
