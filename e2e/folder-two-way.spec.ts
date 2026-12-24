import { expect, test } from '@playwright/test';
import { freshApp, prompt, waitSaved } from './helpers';

/** The folder on disk is a real one with real handles: the browser's private file system. */
test('a linked folder follows what is made, edited, renamed and deleted here', async ({
  playwright,
  launchOptions,
  baseURL,
}, info) => {
  test.setTimeout(90_000);
  // A normal profile, for the same reason as in backup.spec.ts.
  const context = await playwright.chromium.launchPersistentContext(info.outputPath('profile'), {
    ...launchOptions,
    baseURL,
    viewport: { width: 1366, height: 768 },
  });
  const page = context.pages()[0]!;
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('Work', { create: true });
      for (const [name, text] of [
        ['Plan.md', '# Plan\n'],
        ['Old.md', 'Old\n'],
      ] as const) {
        const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await out.write(text);
        await out.close();
      }
      return dir;
    };
  });
  const disk = () =>
    page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const out: Record<string, string> = {};
      const walk = async (d: FileSystemDirectoryHandle, at: string) => {
        for await (const h of (
          d as unknown as { values(): AsyncIterable<FileSystemHandle> }
        ).values())
          if (h.kind === 'file')
            out[at + h.name] = await (await (h as FileSystemFileHandle).getFile()).text();
          else await walk(h as FileSystemDirectoryHandle, `${at}${h.name}/`);
      };
      await walk(await root.getDirectoryHandle('Work'), '');
      return out;
    });

  await freshApp(page);
  await page.getByRole('button', { name: 'Import' }).first().click();
  await page.getByRole('menuitem', { name: 'Folder…' }).click();
  await expect(page.getByText(/^Imported 2 files/)).toBeVisible();
  await expect(page.getByTestId('folder-sync-status')).toContainText('Live sync');

  const item = (name: string) => page.getByRole('treeitem', { name });
  await item('Plan').click();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Ship it');
  await waitSaved(page);
  await expect.poll(disk).toEqual({ 'Plan.md': '# Plan\nShip it', 'Old.md': 'Old\n' });

  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button').last().click();
  await prompt(page, 'Roadmap.md');
  await expect
    .poll(disk, { timeout: 10_000 })
    .toEqual({ 'Roadmap.md': '# Plan\nShip it', 'Old.md': 'Old\n' });

  await item('Old').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Trash|Delete/ }).click();
  await expect(page.getByText('"Old.md" moved to Trash.')).toBeVisible();
  // It waits long enough to undo, then goes from the disk too.
  await expect.poll(disk, { timeout: 60_000 }).toEqual({ 'Roadmap.md': '# Plan\nShip it' });

  await page.reload();
  await expect(item('Roadmap')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await disk()).toEqual({ 'Roadmap.md': '# Plan\nShip it' });
  await context.close();
});
