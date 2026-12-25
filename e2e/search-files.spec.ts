import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { freshApp, withoutFileSystemAccess } from './helpers';

const FILES = ['Lease agreement.pdf', 'Staff handbook.docx', 'Office costs.xlsx'];

async function importFiles(page: Page) {
  await withoutFileSystemAccess(page);
  await freshApp(page);
  await page.getByRole('button', { name: 'Import' }).first().click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Files…' }).click();
  await (await chooser).setFiles(FILES.map((f) => resolve('fixtures/search', f)));
  await expect(page.getByText(/Imported 3 files/).last()).toBeVisible();
}

async function search(page: Page, query: string) {
  await page.keyboard.press('Control+Shift+F');
  await page.getByRole('searchbox', { name: 'Search everything' }).fill(query);
  return page.getByRole('main').getByRole('listitem');
}

test('finds words inside PDF, Word and Excel files and opens them at the match', async ({
  page,
}) => {
  await importFiles(page);
  const landlord = await search(page, 'landlord');
  await expect(landlord).toHaveCount(2);
  await expect(landlord.filter({ hasText: 'Lease agreement.pdf' })).toContainText(/Page [2-9]/);
  await landlord.filter({ hasText: 'Office costs.xlsx' }).getByRole('button').click();
  await expect(page.locator('[data-cell="A63"]')).toBeInViewport();
  await expect(page.locator('[data-cell="A63"]')).toContainText('Landlord deposit');

  const fee = await search(page, 'termination fee 1234.50');
  await expect(fee).toContainText(/Page \d/);
  const label = (await fee.innerText()).match(/Page (\d+)/)![1];
  await fee.getByRole('button').click();
  await expect(page.getByTestId('pdf-toolbar')).toContainText(`Page ${label} of`);
  await expect(page.locator('.pdf-hit').first()).toBeInViewport();

  const office = await search(page, '"home office"');
  await expect(office).toContainText('Staff handbook.docx');
  await office.getByRole('button').click();
  await expect(page.getByText('home office', { exact: true })).toBeInViewport();
});

test('filters by kind, separates close matches and still finds everything after a reload', async ({
  page,
}) => {
  await importFiles(page);
  const all = await search(page, 'office');
  await expect(all).toHaveCount(3);
  await page.getByRole('button', { name: 'Word', exact: true }).click();
  await expect(all).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear filters' }).click();

  await page.reload();
  const again = await search(page, 'landlrod');
  await expect(again.first()).toContainText('No exact match for "landlrod"');
  await expect(again).toHaveCount(2);
});
