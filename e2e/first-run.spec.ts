import { expect, test } from '@playwright/test';
import { typeInEditor, waitSaved, withoutFileSystemAccess } from './helpers';

test('a first visit offers three ways in, and Home turns into the dashboard once used', async ({
  page,
}) => {
  await page.goto('/');
  const start = page.getByRole('region', { name: 'Get started', exact: true });
  await expect(start.getByRole('button')).toHaveCount(3);
  await expect(page.getByRole('region', { name: 'Quick actions' })).toBeHidden();

  // Reading a guide is not a start: Home still offers the ways in after a reload.
  await page.getByRole('main').getByRole('button', { name: 'Markdown guide' }).click();
  await expect(page.getByRole('tab', { name: /Markdown guide/ })).toBeVisible();
  await page.goto('/#/');
  await page.reload();
  await expect(start).toBeVisible();

  await start.getByRole('button', { name: /Start writing/ }).click();
  await typeInEditor(page, 'My first words');
  await waitSaved(page);
  await page.goto('/#/');
  await expect(page.getByRole('region', { name: 'Quick actions' })).toBeVisible();
  await expect(start).toBeHidden();
  await expect(page.getByRole('region', { name: 'Writing' })).toBeVisible();
});

test('first visit: Open files brings a file in and opens it', async ({ page }) => {
  await withoutFileSystemAccess(page);
  await page.goto('/');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Open files/ }).click();
  await (
    await chooser
  ).setFiles({ name: 'mine.md', mimeType: 'text/markdown', buffer: Buffer.from('# Mine') });
  await expect(page.getByRole('tab', { name: /mine\.md/ })).toBeVisible();
  await page.goto('/#/');
  await expect(page.getByRole('region', { name: 'Quick actions' })).toBeVisible();
});
