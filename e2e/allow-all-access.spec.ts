import { expect, test, type Page } from '@playwright/test';
import { freshApp, waitSaved } from './helpers';

/**
 * Files imported with permission the browser won't give back by itself (as after a
 * restart). Like Chrome's restore prompt, answering for one stored file restores all of
 * them. Until the import is done every prompt is refused, so the files start out waiting.
 * With `holdPrompt` the prompt stays open until the test answers it.
 */
async function linkedFiles(page: Page, names: string[], opts: { holdPrompt?: boolean } = {}) {
  await page.addInitScript(
    ({ names, holdPrompt }) => {
      const w = window as unknown as Record<string, unknown>;
      const disks: Record<string, string> = Object.fromEntries(names.map((n) => [n, `# ${n}\n`]));
      let allowed = false;
      w.__disks = disks;
      w.__picks = 0;
      w.__prompts = 0;
      w.__restarted = false;
      const grant = () => {
        allowed = true;
        return 'granted';
      };
      const ask = () => {
        if (!w.__restarted) return Promise.resolve('prompt');
        (w.__prompts as number)++;
        if (!holdPrompt) return Promise.resolve(grant());
        return new Promise((resolve) => {
          w.__answerPrompt = () => resolve(grant());
        });
      };
      const files = names.map((name) => ({
        kind: 'file',
        name,
        getFile: async () => new File([disks[name]!], name, { lastModified: 1_700_000_000_000 }),
        createWritable: async () => {
          if (!allowed) throw new DOMException('denied', 'NotAllowedError');
          let next = '';
          return {
            write: async (t: string) => void (next = t),
            close: async () => void (disks[name] = next),
          };
        },
        queryPermission: async () => (allowed ? 'granted' : 'prompt'),
        requestPermission: ask,
      }));
      w.showOpenFilePicker = async () => files;
      w.showDirectoryPicker = async () => {
        (w.__picks as number)++;
        throw new DOMException('cancelled', 'AbortError');
      };
    },
    { names, holdPrompt: !!opts.holdPrompt },
  );
  await freshApp(page);
  await page.getByRole('button', { name: 'Import' }).first().click();
  await page.getByRole('menuitem', { name: 'Files…' }).click();
  await expect(page.getByText(new RegExp(`^Imported ${names.length} files`))).toBeVisible();
  await page.evaluate(() => void ((window as never as Record<string, unknown>).__restarted = true));
}

const count = (page: Page, key: '__picks' | '__prompts') =>
  page.evaluate((k) => (window as never as Record<string, number>)[k], key);

test('Allow all asks the browser once, opens no file picker, and restores every file', async ({
  page,
}) => {
  await linkedFiles(page, ['a.md', 'b.md', 'c.md']);
  const banner = page.getByRole('region', { name: 'Disk access' });
  await expect(banner).toContainText('3 linked files need permission');
  await banner.getByRole('button', { name: 'Allow all' }).click();

  await expect(banner).toBeHidden();
  await expect(page.getByText('Allowed access to 3 linked items.')).toBeVisible();
  expect(await count(page, '__picks')).toBe(0);
  expect(await count(page, '__prompts')).toBe(1);

  // Saving now reaches the file on disk.
  await page.getByRole('treeitem', { name: 'b.md' }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('edited');
  await waitSaved(page);
  await expect
    .poll(() =>
      page.evaluate(() => (window as never as { __disks: Record<string, string> }).__disks['b.md']),
    )
    .toContain('edited');
});

test('the details dialog offers the folder pick only as a choice of its own', async ({ page }) => {
  await linkedFiles(page, ['a.md', 'b.md']);
  await page
    .getByRole('region', { name: 'Disk access' })
    .getByRole('button', { name: 'Details' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Allow access to your files' });
  await expect(dialog).toContainText('2 linked items');
  await dialog.getByRole('button', { name: 'Choose folder' }).click();
  await expect(dialog).toBeHidden();
  expect(await count(page, '__picks')).toBe(1);
  expect(await count(page, '__prompts')).toBe(0);
  // Cancelled: the banner comes back so there is still a way to allow access.
  await expect(page.getByRole('region', { name: 'Disk access' })).toBeVisible();
});

test('after one click the banner gets out of the way while the browser asks', async ({ page }) => {
  await linkedFiles(page, ['a.md', 'b.md'], { holdPrompt: true });
  const banner = page.getByRole('region', { name: 'Disk access' });
  await banner.getByRole('button', { name: 'Allow all' }).click();
  await expect(banner).toBeHidden();
  // Nothing is blocked while the browser is still asking.
  await page.getByRole('treeitem', { name: 'b.md' }).click();
  await expect(page.locator('.cm-content')).toContainText('b.md');

  await page.evaluate(() => (window as never as { __answerPrompt: () => void }).__answerPrompt());
  await expect(page.getByText('Allowed access to 2 linked items.')).toBeVisible();
  await expect(banner).toBeHidden();
  expect(await count(page, '__picks')).toBe(0);
});
