import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { freshApp, mode, sourceText, withoutFileSystemAccess } from './helpers';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const TRIP = `# Lisbon trip

First line
second line %%private note%%

![[People/Ana]]

![[Packing#Clothes]]

> [!faq]- Which tram?
> Tram 28.

![[tram.png|120]]

Jump to [[#Budget]] or [[Packing#^passport|the passport]].

## Budget

About 900 euros.
`;

const VAULT: Record<string, string | Buffer> = {
  'Trips/Lisbon.md': TRIP,
  'People/Ana.md': 'Ana lives in **Alfama**.\n\n- [ ] call Ana\n\nSee [[Packing]].',
  'Packing.md': `# Packing\n\n## Clothes\n\nTwo shirts\n\n## Papers\n\n${'filler\n\n'.repeat(60)}Bring the passport ^passport\n`,
  'Attachments/tram.png': PNG,
  '.obsidian/app.json': '{}',
  '.trash/Old.md': 'deleted',
};

test('an Obsidian vault works after import', async ({ page }, info) => {
  await withoutFileSystemAccess(page);
  const dir = info.outputPath('My vault');
  for (const [path, data] of Object.entries(VAULT)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), data);
  }
  await freshApp(page);
  await page.getByRole('button', { name: 'Import' }).first().click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Obsidian vault…' }).click();
  await (await chooser).setFiles(dir);
  await expect(page.getByText(/Imported 4 files/)).toBeVisible();
  await expect(page.getByText(/Single line breaks now show/)).toBeVisible();

  await page.getByRole('treeitem', { name: 'Trips' }).click();
  await page.getByRole('treeitem', { name: 'Lisbon.md' }).click();
  await mode(page, 'Read');
  const doc = page.locator('article.prose');
  const embeds = doc.locator('.embed-body');
  await expect(embeds).toHaveCount(2);
  await expect(embeds.first()).toContainText('Ana lives in Alfama');
  await expect(embeds.first().getByRole('checkbox')).toBeDisabled();
  await expect(embeds.nth(1)).toContainText('Two shirts');
  await expect(embeds.nth(1)).not.toContainText('passport');
  await expect(doc).not.toContainText('private note');
  await expect(doc.locator('.link-broken')).toHaveCount(0);
  await expect(doc.locator('img')).toHaveAttribute('src', /^blob:/);
  expect((await doc.locator('img').boundingBox())!.width).toBe(120);
  const first = doc.locator('p').first();
  expect((await first.boundingBox())!.height).toBeGreaterThan(40);

  await expect(doc.getByText('Tram 28.')).toBeHidden();
  await doc.getByText('Which tram?').click();
  await expect(doc.getByText('Tram 28.')).toBeVisible();

  // Editing next to embeds and sized images keeps their syntax.
  await mode(page, 'Rich');
  await doc.getByText('About 900 euros.').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Maybe 950.');
  await expect(embeds).toHaveCount(2);
  await mode(page, 'Source');
  await expect
    .poll(() => sourceText(page))
    .toBe(TRIP.replace('900 euros.', '900 euros. Maybe 950.'));

  // A block link lands on its block.
  await mode(page, 'Read');
  await doc.getByRole('link', { name: 'the passport' }).click();
  await mode(page, 'Read');
  await page.goBack();
  await doc.getByRole('link', { name: 'the passport' }).click();
  await expect(doc.getByText('Bring the passport')).toBeInViewport();
});
