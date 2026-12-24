import { expect, test, type Page } from '@playwright/test';
import {
  freshApp,
  newDocInRoot,
  typeInEditor,
  waitSaved,
  withoutFileSystemAccess,
} from './helpers';

/** The picker answers with a real folder handle (the browser's private file system). */
async function pickerFolder(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('Backups', { create: true });
  });
}

const backups = (page: Page) =>
  page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await (
      await root.getDirectoryHandle('Backups')
    ).getDirectoryHandle('My Doc backups');
    const out: { name: string; bytes: number[] }[] = [];
    for await (const h of (
      dir as unknown as { values(): AsyncIterable<FileSystemFileHandle> }
    ).values())
      out.push({
        name: h.name,
        bytes: [...new Uint8Array(await (await h.getFile()).arrayBuffer())],
      });
    return out;
  });

const openSettings = (page: Page) => page.goto('/#/settings');

test('asks once for a folder and a password, then keeps encrypted backups that restore', async ({
  playwright,
  launchOptions,
  baseURL,
}, info) => {
  // A normal profile on disk: the headless browser crashes when a private one reads a stored
  // folder handle after a reload (Chromium 153, also on a bare page without My Doc).
  const context = await playwright.chromium.launchPersistentContext(info.outputPath('profile'), {
    ...launchOptions,
    baseURL,
    viewport: { width: 1366, height: 768 },
  });
  const page = context.pages()[0]!;
  page.setDefaultTimeout(8000);
  await pickerFolder(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome to My Doc' })).toBeVisible();
  await newDocInRoot(page, 'Precious.md');
  await typeInEditor(page, 'Never lose this line.');
  await waitSaved(page);

  // The next start asks, now that there is something to lose.
  await page.reload();
  const setup = page.getByRole('dialog', { name: 'Protect your documents with a backup' });
  await setup.getByRole('button', { name: 'Choose folder…' }).click();
  await expect(setup.getByTestId('backup-folder')).toHaveText('Backups');
  const start = setup.getByRole('button', { name: 'Start backing up' });
  await setup.getByLabel('Password', { exact: true }).fill('correct horse');
  await setup.getByLabel('Repeat the password').fill('correct hors');
  await expect(setup.getByRole('alert')).toHaveText('The two passwords are not the same.');
  await expect(start).toBeDisabled();
  await setup.getByLabel('Repeat the password').fill('correct horse');
  await start.click();
  await expect(page.getByText('Backed up to "Backups".')).toBeVisible();
  await openSettings(page);
  await expect(page.getByText(/Daily backup is on\. Last backup just now/)).toBeVisible();
  const [file] = await backups(page);
  expect(file!.name).toMatch(/^My Workspace \(\w{8}\) \d{4}-\d\d-\d\d \d{6}\.zip\.enc$/);

  expect(Buffer.from(file!.bytes).includes('Precious')).toBe(false);

  await page.reload();
  await expect(page.getByText(/Daily backup is on\. Last backup/)).toBeVisible();
  await expect(setup).toHaveCount(0);

  // As on another computer, which doesn't know the password.
  await page.getByRole('button', { name: 'Turn off' }).click();

  await page.getByLabel('Backup file').setInputFiles({
    name: file!.name,
    mimeType: 'application/zip',
    buffer: Buffer.from(file!.bytes),
  });
  const unlock = page.getByRole('dialog', { name: 'This backup is encrypted' });
  await unlock.locator('input').fill('wrong password');
  await unlock.getByRole('button', { name: 'Open' }).click();
  await expect(unlock).toContainText('That password does not open it');
  await unlock.locator('input').fill('correct horse');
  await unlock.getByRole('button', { name: 'Open' }).click();
  await expect(page.getByText(/^Restored \d+ files into a new workspace/)).toBeVisible();
  await expect(page.getByText(/My Workspace \d{4}-\d\d-\d\d \(restored\)/).first()).toBeVisible();
  await page.getByRole('treeitem', { name: 'Precious' }).click();
  await expect(page.locator('.cm-content')).toContainText('Never lose this line.');
  await context.close();
});

test('browsers without folder access remind once a week and offer a download', async ({ page }) => {
  await withoutFileSystemAccess(page);
  await page.clock.install();
  await freshApp(page);
  await openSettings(page);
  await expect(page.getByText(/This browser can’t save backups by itself/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set up…' })).toHaveCount(0);

  await page.clock.fastForward(8 * 86_400_000);
  await expect(page.getByText('Your documents have no recent backup.')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).last().click();
  expect((await download).suggestedFilename()).toBe('My Workspace.zip');
  await expect(page.getByText(/No backup yet/)).toHaveCount(0);
});

test('Home says it at the top when the daily backup stops, and stays quiet when it works', async ({
  page,
}) => {
  await freshApp(page);
  await newDocInRoot(page, 'Mine.md');
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  const line = page.getByRole('region', { name: 'Workspace safety' });
  const actions = page.getByRole('region', { name: 'Quick actions' });
  const gap = async () => (await line.boundingBox())!.y - (await actions.boundingBox())!.y;
  await expect(line).toBeVisible();
  expect(await gap()).toBeGreaterThan(0);

  await page.evaluate(
    `import('/src/app/backup.ts').then((m) => m.useBackup.setState({ folder: 'Backups', state: 'error', error: 'The folder is gone.' }))`,
  );
  await expect(line).toHaveCount(1);
  await expect(line).toContainText('Daily backup failed');
  expect(await gap()).toBeLessThan(0);
});
