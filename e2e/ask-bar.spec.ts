import { expect, test, type Page } from '@playwright/test';
import { mockProvider } from './aon-mock';
import { freshApp, mod, mode, newDocInRoot, setDoc } from './helpers';

/** The parts of the app's own workspace the private folder test uses. */
interface Workspace {
  createFolder(parent: string | null, name: string): Promise<{ id: string }>;
  createFile(parent: string | null, name: string, text: string): Promise<{ id: string }>;
}

const bar = (page: Page) => page.getByTestId('ask-bar');
const pill = (page: Page) => bar(page).getByRole('button');
const panel = (page: Page) => page.getByTestId('aon-panel');

test('no key, no button; it appears once a key is added', async ({ page }) => {
  await freshApp(page);
  await page.goto('/#/tasks');
  await expect(page.getByRole('heading', { name: 'Tasks', level: 1 })).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await page.evaluate(() =>
    localStorage.setItem('mydoc:ai', JSON.stringify({ provider: 'anthropic', key: 'sk-test' })),
  );
  await page.reload();
  await expect(pill(page)).toHaveText('Ask AON');
});

test('asks about the Board, and the answer comes in the panel', async ({ page }) => {
  const calls = await mockProvider(page, () => 'Start with the specs.');
  await freshApp(page);
  await page.goto('/#/board');
  await pill(page).click();
  await expect(bar(page).getByRole('textbox', { name: 'Ask AON' })).toBeFocused();
  // Escape closes it and gives the focus back.
  await page.keyboard.press('Escape');
  await expect(pill(page)).toBeFocused();
  await pill(page).click();
  await bar(page).getByRole('button', { name: 'What should I do next in this sprint?' }).click();
  await expect(panel(page)).toContainText('Start with the specs.');
  await expect(bar(page)).toHaveCount(0);
  expect(calls[0]!.system).toContain('looking at the Board');
  // The document opened earlier is not what the question is about.
  expect(calls[0]!.system).not.toContain('The document the user has open');
  await panel(page).getByRole('button', { name: 'Close AON' }).click();
  await expect(pill(page)).toBeVisible();
});

test('steps aside while typing, and offers to ask about a selection', async ({ page }) => {
  const calls = await mockProvider(page, () => 'It means later.');
  await freshApp(page);
  await newDocInRoot(page, 'Plan.md');
  const long = Array.from({ length: 40 }, (_, i) => `Line ${i} of the plan`).join('\n');
  await setDoc(page, long);
  await expect(bar(page)).toHaveCount(0);
  await page.keyboard.press(`${mod}+a`);
  await expect(pill(page)).toHaveText('Ask about selection');
  await pill(page).click();
  await bar(page).getByRole('button', { name: 'Explain this' }).click();
  await expect(panel(page)).toContainText('It means later.');
  const sent = calls[0]!.messages.at(-1)!.content;
  expect(sent).toContain('<selection path="Plan.md">\nLine 0 of the plan');
  expect(sent).toContain('Line 39 of the plan');
  expect(sent).toMatch(/Explain this$/);
  // The next question goes without it.
  await panel(page).getByRole('textbox', { name: 'Message AON' }).fill('thanks');
  await page.keyboard.press('Enter');
  await expect.poll(() => calls.length).toBe(2);
  expect(calls[1]!.messages.at(-1)!.content).toBe('thanks');
});

test('selected text in the reading view can be left out again', async ({ page }) => {
  const calls = await mockProvider(page, () => 'Sure.');
  await freshApp(page);
  await newDocInRoot(page, 'Read.md');
  await setDoc(page, 'Only one paragraph here.');
  await mode(page, 'Read');
  await page.getByTestId('preview-pane').getByText('Only one paragraph').click({ clickCount: 3 });
  await expect(pill(page)).toHaveText('Ask about selection');
  // Leaving the document leaves its selection behind.
  await page.goto('/#/tasks');
  await expect(pill(page)).toHaveText('Ask AON');
  await page.goBack();
  await page.getByTestId('preview-pane').getByText('Only one paragraph').click({ clickCount: 3 });
  await expect(pill(page)).toHaveText('Ask about selection');
  await pill(page).click();
  await expect(bar(page)).toContainText('Only one paragraph here.');
  await bar(page).getByRole('button', { name: 'Leave out the selected text' }).click();
  await bar(page).getByRole('textbox', { name: 'Ask AON' }).fill('hello');
  await page.keyboard.press('Enter');
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]!.messages.at(-1)!.content).toBe('hello');
  expect(calls[0]!.system).toContain('The document the user has open: Read.md');
});

test('never shows on a document in a private folder', async ({ page }) => {
  await mockProvider(page, () => 'x');
  await freshApp(page);
  const add = (name: string, rules: string) =>
    page.evaluate(
      async ([name, rules]) => {
        const path = '/src/app/app-store.ts';
        const { ws } = (await import(path)) as { ws(): Workspace };
        const folder = await ws().createFolder(null, name!);
        await ws().createFile(folder.id, 'AON.md', rules!);
        return (await ws().createFile(folder.id, 'Text.md', 'A text to select.')).id;
      },
      [name, rules],
    );
  const open = await add('Open', 'Be brief.');
  const secret = await add('Secret', '---\nprivate: true\n---\n');
  await page.goto(`/#/doc/${open}`);
  await expect(pill(page)).toBeVisible();
  await page.goto(`/#/doc/${secret}`);
  await expect(page.locator('.cm-content')).toContainText('A text to select.');
  await expect(bar(page)).toHaveCount(0);
  await page.locator('.cm-content').click();
  await page.keyboard.press(`${mod}+a`);
  await page.waitForTimeout(500);
  await expect(bar(page)).toHaveCount(0);
});

test('text shown from another document is not offered', async ({ page }) => {
  await mockProvider(page, () => 'x');
  await freshApp(page);
  await newDocInRoot(page, 'Host.md');
  await setDoc(page, 'Own words here.\n\nMore of them.\n\n![[Markdown guide]]');
  await mode(page, 'Read');
  const embed = page.getByTestId('preview-pane').locator('.embed-body');
  await embed.locator('p').first().click({ clickCount: 3 });
  await expect.poll(() => page.evaluate(() => String(getSelection()).length)).toBeGreaterThan(3);
  await page.waitForTimeout(500);
  await expect(pill(page)).toHaveText('Ask AON');
  await page.getByText('Own words here.').click({ clickCount: 3 });
  await expect(pill(page)).toHaveText('Ask about selection');
});

test('can be hidden, undone, and turned on again in Settings', async ({ page }) => {
  await mockProvider(page, () => 'x');
  await freshApp(page);
  await page.goto('/#/tasks');
  await pill(page).click();
  await bar(page).getByRole('button', { name: 'Hide this button' }).click();
  await expect(bar(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(pill(page)).toBeVisible();
  await page.goto('/#/settings');
  await expect(bar(page)).toHaveCount(0);
  await page.getByRole('switch', { name: 'Button on pages' }).click();
  await page.goto('/#/tasks');
  await expect(page.getByRole('heading', { name: 'Tasks', level: 1 })).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
});

test('on a phone it opens the panel with questions about the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockProvider(page, () => 'x');
  await page.goto('/#/board');
  await pill(page).click();
  await expect(
    panel(page).getByRole('button', { name: 'What should I do next in this sprint?' }),
  ).toBeVisible();
});
