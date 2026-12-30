import { expect, test, type Page } from '@playwright/test';
import { freshApp, sourceText, withoutFileSystemAccess } from './helpers';

const nav = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name, exact: true })
    .click();

async function start(page: Page) {
  await withoutFileSystemAccess(page);
  await freshApp(page);
  await page.getByRole('button', { name: 'Import' }).first().click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Files…' }).click();
  await (
    await chooser
  ).setFiles([
    {
      name: 'Launch.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(
        '# Launch\n\n- [ ] Book the venue\n- [ ] Print badges\n- [ ] Send invites\n',
      ),
    },
  ]);
  await expect(page.getByText(/^Imported/)).toBeVisible();
}

async function newSprint(page: Page, name: string, length: string) {
  await page.getByRole('button', { name: 'New sprint' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByRole('button', { name: length }).click();
  await dialog.getByRole('button', { name: 'Create sprint' }).click();
  await expect(dialog).toBeHidden();
}

const region = (page: Page, name: string) =>
  page.getByRole('main').getByRole('region', { name, exact: true });

test('plan a week from the backlog, work it on the board, finish it', async ({ page }) => {
  await start(page);
  await nav(page, 'Board');
  await expect(page.getByRole('heading', { name: 'No sprint yet' })).toBeVisible();
  await newSprint(page, 'Launch week', '1 week');
  await expect(page.getByRole('main')).toContainText('7 days left');

  // From the backlog into the sprint: by drag, and by menu.
  await page.getByRole('button', { name: 'Backlog', exact: true }).click();
  await expect(region(page, 'Backlog')).toContainText('Send invites');
  await region(page, 'Backlog')
    .getByRole('listitem')
    .filter({ hasText: 'Book the venue' })
    .dragTo(region(page, 'Launch week'));
  await expect(region(page, 'Launch week')).toContainText('Book the venue');
  await page.getByRole('button', { name: 'Options for Print badges' }).click();
  await page.getByRole('menuitem', { name: 'Move to' }).click();
  await page.getByRole('menuitem', { name: /^Launch week/ }).click();
  await expect(region(page, 'Launch week')).toContainText('Print badges');
  await expect(region(page, 'Backlog')).not.toContainText('Print badges');

  // The board has only what was planned.
  await page.getByRole('button', { name: 'Board', exact: true }).last().click();
  await expect(region(page, 'To do').getByRole('listitem')).toHaveCount(2);
  await expect(page.getByRole('main')).not.toContainText('Send invites');
  await page
    .getByRole('listitem')
    .filter({ hasText: 'Book the venue' })
    .dragTo(region(page, 'Done'));
  await expect(region(page, 'Done')).toContainText('Book the venue');
  await page.getByRole('button', { name: 'Options for Print badges' }).click();
  await page.getByRole('menuitemradio', { name: 'In progress' }).click();
  await expect(region(page, 'In progress')).toContainText('Print badges');
  await page.getByRole('button', { name: 'Undo', exact: true }).last().click();
  await expect(region(page, 'To do')).toContainText('Print badges');
  await page.getByRole('textbox', { name: 'New task' }).fill('Order cake');
  await page.keyboard.press('Enter');
  await expect(region(page, 'To do')).toContainText('Order cake');

  // It is all in the documents, and still there after a reload.
  await page.reload();
  await expect(region(page, 'Done')).toContainText('Book the venue');
  await page.getByRole('treeitem', { name: 'Launch.md' }).click();
  await expect(page.locator('.cm-content')).toContainText('Send invites');
  expect(await sourceText(page)).toContain(
    '- [x] Book the venue #sprint/1\n- [ ] Print badges #sprint/1\n- [ ] Send invites',
  );

  // Finishing: what is left goes to a new sprint, and the next one is shown.
  await nav(page, 'Board');
  await page.getByRole('button', { name: 'Options for Print badges' }).click();
  await page.getByRole('menuitemradio', { name: 'In progress' }).click();
  await expect(region(page, 'In progress')).toContainText('Print badges');
  await page.getByRole('button', { name: 'Finish Launch week' }).click();
  await expect(
    page.getByRole('menuitem', { name: /^2 unfinished tasks in this sprint/ }),
  ).toBeVisible();
  await page.getByRole('menuitem', { name: 'New sprint…' }).click();
  // Named after its dates, until it is given a name.
  await expect(page.getByRole('dialog').getByLabel('Name')).toHaveValue(/^\w+ \w+ to \w+ \w+$/);
  await page.getByRole('dialog').getByLabel('Name').fill('Sprint 2');
  await page.getByRole('dialog').getByRole('button', { name: 'Create sprint' }).click();
  await expect(page.getByRole('button', { name: 'Sprint: Sprint 2. Change' })).toBeVisible();
  await expect(region(page, 'To do')).toContainText('Order cake');
  // How far a task is comes along.
  await expect(region(page, 'In progress')).toContainText('Print badges');

  // Undo brings the sprint back with its tasks.
  await page.getByRole('button', { name: 'Undo', exact: true }).last().click();
  await expect(page.getByRole('button', { name: 'Sprint: Launch week. Change' })).toBeVisible();
  await expect(region(page, 'In progress')).toContainText('Print badges');

  // What is left can go to the backlog instead, also when the sprint is deleted later.
  await page.getByRole('button', { name: 'Finish Launch week' }).click();
  await page.getByRole('menuitem', { name: 'Backlog' }).click();
  await page.getByRole('button', { name: 'Sprint: Sprint 2. Change' }).click();
  await page.getByRole('menuitem', { name: 'Finished' }).click();
  await page.getByRole('menuitemradio', { name: /^Launch week/ }).click();
  await expect(page.getByRole('main')).toContainText('finished');
  await page.getByRole('button', { name: 'Options for Launch week' }).click();
  await page.getByRole('menuitem', { name: 'Delete sprint…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete sprint' }).click();
  await expect(page.getByRole('button', { name: 'Sprint: Sprint 2. Change' })).toBeVisible();
  await page.getByRole('button', { name: 'Backlog', exact: true }).click();
  await expect(region(page, 'Backlog')).toContainText('Order cake');
  await expect(region(page, 'Backlog')).toContainText('Print badges');
  await expect(region(page, 'Sprint 1')).toHaveCount(0);
});

test('losing the list of sprints does not lose what was planned', async ({ page }) => {
  await start(page);
  await nav(page, 'Board');
  await newSprint(page, 'Launch week', '1 week');
  await page.getByRole('textbox', { name: 'New task' }).fill('Order cake');
  await page.keyboard.press('Enter');
  await expect(region(page, 'To do')).toContainText('Order cake');
  await page.getByRole('treeitem', { name: 'Sprints.md' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Trash/ }).click();
  await expect(page.getByRole('button', { name: 'Sprint: Sprint 1. Change' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('No dates yet');
  await expect(region(page, 'To do')).toContainText('Order cake');
});

test('the sidebar has Board and Calendar; recent and favorite files are in the File menu', async ({
  page,
}) => {
  await start(page);
  const side = page.getByRole('navigation', { name: 'Workspace' });
  await expect(side.getByRole('button', { name: /^(Recent|Favorites|Templates)$/ })).toHaveCount(0);
  await page.getByRole('treeitem', { name: 'Launch.md' }).click();
  await nav(page, 'Calendar');
  await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible();
  await page.evaluate(() => (location.hash = '#/table/calendar'));
  await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible();
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Recent' }).click();
  await page.getByRole('menuitem', { name: 'Launch.md' }).click();
  await expect(page.locator('.cm-content')).toContainText('Book the venue');
});

test('projects: tasks are kept in team, sprint and project folders, on one board', async ({
  page,
}) => {
  await start(page);
  await nav(page, 'Board');
  await newSprint(page, 'Week 1', '1 week');
  const box = page.getByRole('textbox', { name: 'New task' });
  const prompt = async (value: string) => {
    await page.getByRole('dialog').getByRole('textbox').fill(value);
    await page.keyboard.press('Enter');
  };

  // The task of the screenshot: added with no project, then given one.
  await box.fill('specs');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Options for specs' }).click();
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New project…' }).click();
  await prompt('DeepDopple');
  await prompt('Doerwise');
  // It is in both documents for a moment.
  await expect(region(page, 'To do')).toContainText('DeepDopple');
  await expect(region(page, 'To do').getByRole('listitem')).toHaveCount(1);

  await page.getByRole('button', { name: 'Project: none. Change' }).click();
  await page.getByRole('menuitem', { name: 'New project…' }).click();
  await prompt('ShopSyncer');
  await expect(page.getByRole('button', { name: 'Project: ShopSyncer. Change' })).toBeVisible();
  await box.fill('fix invoice');
  await page.keyboard.press('Enter');
  await expect(region(page, 'To do').getByRole('listitem')).toHaveCount(2);

  // One project at a time; what is added then belongs to it.
  await page.getByRole('button', { name: 'Showing: all projects. Change' }).click();
  await page.getByRole('menuitemradio', { name: 'DeepDopple' }).click();
  await expect(region(page, 'To do').getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('main')).not.toContainText('fix invoice');
  await box.fill('demo');
  await page.keyboard.press('Enter');
  await expect(region(page, 'To do').getByRole('listitem')).toHaveCount(2);

  // To the backlog and back: the board shows it whatever folder it is in.
  await page.getByRole('button', { name: 'Options for demo' }).click();
  await page.getByRole('menuitem', { name: 'Move to' }).click();
  await page.getByRole('menuitem', { name: 'Backlog' }).click();
  await expect(region(page, 'To do').getByRole('listitem')).toHaveCount(1);
  await page.reload();
  await expect(region(page, 'To do').getByRole('listitem')).toHaveCount(2);
  const files = await page.evaluate(async () => {
    const path = '/src/app/app-store.ts';
    const { ws } = (await import(/* @vite-ignore */ path)) as {
      ws(): {
        tree: { liveFiles(): { id: string }[]; pathOf(id: string): string };
        allTexts(): Map<string, string>;
      };
    };
    return Object.fromEntries(
      ws()
        .tree.liveFiles()
        .map((f) => [ws().tree.pathOf(f.id), ws().allTexts().get(f.id) ?? '']),
    );
  });
  expect(files['Doerwise/Week 1/DeepDopple/Tasks.md']).toMatch(
    /# Tasks\n\n- \[ \] specs #sprint\/1\n$/,
  );
  expect(files['Doerwise/Week 1/ShopSyncer/Tasks.md']).toContain('- [ ] fix invoice #sprint/1');
  expect(files['Doerwise/Backlog/DeepDopple/Tasks.md']).toContain('- [ ] demo\n');
  expect(files['Doerwise/Sprints.md']).toContain('| 1 | Week 1 |');
});

test('a task can be edited and deleted from its card, and undone', async ({ page }) => {
  await start(page);
  await nav(page, 'Board');
  await newSprint(page, 'Week 1', '1 week');
  const box = page.getByRole('textbox', { name: 'New task' });
  const cards = region(page, 'To do').getByRole('listitem');
  for (const n of [1, 2, 3]) {
    await box.fill('specs');
    await page.keyboard.press('Enter');
    await expect(cards).toHaveCount(n);
  }
  const options = (name: string) =>
    page.getByRole('button', { name: `Options for ${name}`, exact: true });
  await options('specs').nth(1).click();
  await page.getByRole('menuitem', { name: 'Edit…' }).click();
  await expect(page.getByRole('dialog').getByRole('textbox')).toHaveValue('specs');
  await page.getByRole('dialog').getByRole('textbox').fill('write the specs');
  await page.keyboard.press('Enter');
  await expect(cards.nth(1)).toContainText('write the specs');
  await expect(cards.nth(0)).not.toContainText('write');
  await options('write the specs').click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(cards).toHaveCount(2);
  await expect(page.getByText('Deleted “write the specs”')).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).last().click();
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(1)).toContainText('write the specs');
});
