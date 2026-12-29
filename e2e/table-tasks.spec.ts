import { expect, test, type Page } from '@playwright/test';
import { freshApp, mod, prompt, sourceText, withoutFileSystemAccess } from './helpers';

const day = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const FILES = {
  'Launch.md': `---\n# keep this comment\nstatus: Idea\ntags: [work, web]\ndue: ${day(2)}\n---\n\n# Launch\n\n- [ ] Book the venue 📅 ${day(-1)}\n- [x] Pick a name\n- [ ] Print badges\n`,
  'Trip.md': `# Trip\n\n- [ ] Renew passport 📅 ${day(0)} 🔁 every year\n\n\`\`\`\n- [ ] not a task\n\`\`\`\n`,
  'Broken.md': `---\nstatus: [oops\n---\n\nText\n`,
};

async function start(page: Page) {
  await withoutFileSystemAccess(page);
  await freshApp(page);
  await page.getByRole('button', { name: 'Import' }).first().click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Files…' }).click();
  await (
    await chooser
  ).setFiles(
    Object.entries(FILES).map(([name, text]) => ({
      name,
      mimeType: 'text/markdown',
      buffer: Buffer.from(text),
    })),
  );
  await expect(page.getByText(/^Imported 3 files/)).toBeVisible();
}

const go = (page: Page, name: 'Table' | 'Tasks') =>
  page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .first()
    .click();

const openDoc = (page: Page, name: string) => page.getByRole('treeitem', { name }).click();

test('table: change status, due date and tags in the document itself, with undo', async ({
  page,
}) => {
  await start(page);
  await go(page, 'Table');
  const row = page.getByRole('row').filter({ hasText: 'Launch' });
  await expect(row).toContainText('1/3');

  await row.getByRole('button', { name: /^Status: Idea/ }).click();
  await page.getByRole('menuitemradio', { name: 'In progress' }).click();
  await expect(row).toContainText('In progress');
  await row.getByRole('button', { name: /^Tags: web, work/ }).click();
  await page.getByRole('menuitem', { name: 'New tag…' }).click();
  await prompt(page, 'soon');
  await expect(row.getByRole('button', { name: /^Tags: .*soon/ })).toBeVisible();
  await row.getByRole('button', { name: /^Due: / }).click();
  await page.getByRole('menuitem', { name: /^Tomorrow/ }).click();
  await expect(row).toContainText('Tomorrow');

  await openDoc(page, 'Launch.md');
  await expect(page.locator('.cm-content')).toContainText('In progress');
  expect(await sourceText(page)).toContain(
    `# keep this comment\nstatus: In progress\ntags: [work, web, soon]\ndue: ${day(1)}\n---`,
  );

  // The document is open now, so this goes through its editor.
  await go(page, 'Table');
  await row.getByRole('button', { name: /^Status: In progress/ }).click();
  await page.getByRole('menuitem', { name: 'No status' }).click();
  await expect(row).toContainText('Add status');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row).toContainText('In progress');

  // Front matter that can't be read is never rewritten.
  const broken = page.getByRole('row').filter({ hasText: 'Broken' });
  await expect(broken.getByRole('button', { name: /^Status/ })).toBeDisabled();
});

test('table: sort, filter, group and look inside with the keyboard', async ({ page }) => {
  await start(page);
  await go(page, 'Table');
  const names = page.locator('.name-btn');
  const sorted = async () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.doc-row')]
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
        .map((r) => r.querySelector('.name-btn')!.textContent),
    );
  await page.getByRole('button', { name: 'Due', exact: true }).click();
  await expect(page.getByRole('columnheader', { name: 'Due' })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );
  await expect.poll(async () => (await sorted())[0]).toBe('Launch');
  await page.getByRole('button', { name: 'Due', exact: true }).click();
  // Without a date stays last both ways.
  await expect.poll(async () => (await sorted())[0]).toBe('Launch');

  await page.getByRole('searchbox', { name: 'Filter documents' }).fill('#web');
  await expect(names).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Filter documents' }).fill('');
  await page.getByRole('button', { name: /^Group:/ }).click();
  await page.getByRole('menuitemradio', { name: 'Status' }).click();
  await expect(page.locator('.doc-group').first()).toContainText('Idea');

  const launch = names.filter({ hasText: 'Launch' });
  await launch.press('Enter');
  const peek = page.getByRole('complementary', { name: 'Document: Launch' });
  await expect(peek).toContainText('Book the venue');
  await page.keyboard.press('Escape');
  await expect(peek).toBeHidden();
  await expect(launch).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(launch).not.toBeFocused();

  // The view is remembered.
  await page.reload();
  await expect(page.locator('.doc-group').first()).toContainText('Idea');
});

test('tasks: tick, undo, move by date and by drag, and add one', async ({ page }) => {
  await start(page);
  await go(page, 'Tasks');
  const list = (name: string) => page.getByRole('list', { name, exact: true });
  await expect(list('Overdue')).toContainText('Book the venue');
  await expect(list('Today')).toContainText('Renew passport');
  await expect(page.getByText('not a task')).toHaveCount(0);

  const venue = page.getByRole('checkbox', { name: 'Book the venue' });
  await venue.click();
  await expect(venue).toBeChecked();
  await expect(venue).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(venue).not.toBeChecked();

  // Other marks on the line stay as they are.
  const passport = page.getByRole('listitem').filter({ hasText: 'Renew passport' });
  await passport.getByRole('button', { name: /^Due: Today/ }).click();
  await page.getByRole('menuitem', { name: 'Pick a date…' }).click();
  await page.getByRole('dialog').getByLabel('Date').fill(day(30));
  await page.getByRole('dialog').getByRole('button', { name: 'Set date' }).click();
  await expect(list('Later')).toContainText('Renew passport');

  await page
    .getByRole('listitem')
    .filter({ hasText: 'Print badges' })
    .dragTo(page.getByRole('button', { name: /^Tomorrow, / }));
  await expect(list('Next 7 days')).toContainText('Print badges');

  const tomorrow = page.getByRole('button', { name: /^Tomorrow, 1 task/ });
  await tomorrow.click();
  await expect(page.getByRole('checkbox')).toHaveCount(1);
  await page.getByRole('textbox', { name: 'New task' }).fill('Call the printer');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('checkbox', { name: 'Call the printer' })).toBeVisible();

  await openDoc(page, 'Trip.md');
  await expect(page.locator('.cm-content')).toContainText(day(30));
  expect(await sourceText(page)).toContain(`Renew passport 📅 ${day(30)} 🔁 every year`);
});

test('tasks: an open, unsaved document is edited in place and can be undone there', async ({
  page,
}) => {
  await start(page);
  await openDoc(page, 'Trip.md');
  await page.locator('.cm-content').click();
  await page.keyboard.press(`${mod}+End`);
  await page.keyboard.type('typed just now');
  await go(page, 'Tasks');
  await page.getByRole('checkbox', { name: 'Renew passport' }).click();
  await expect(page.getByText('Done. The next one is added below it')).toBeVisible();
  await openDoc(page, 'Trip.md');
  await expect(page.locator('.cm-content')).toContainText('[x] Renew passport');
  await expect(page.locator('.cm-content')).toContainText('typed just now');
  await page.locator('.cm-content').click();
  await page.keyboard.press(`${mod}+z`);
  await expect(page.locator('.cm-content')).toContainText('[ ] Renew passport');
  await expect(page.locator('.cm-content')).not.toContainText('[x] Renew passport');
  await expect(page.locator('.cm-content')).toContainText('typed just now');
});
