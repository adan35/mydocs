import { expect, test, type Page } from '@playwright/test';
import {
  freshApp,
  mod,
  mode,
  newDocInRoot,
  prompt,
  setDoc,
  sourceText,
  waitSaved,
  withoutFileSystemAccess,
} from './helpers';

const day = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function importDocs(page: Page, files: Record<string, string>) {
  await page.getByRole('button', { name: 'Import' }).first().click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Files…' }).click();
  await (
    await chooser
  ).setFiles(
    Object.entries(files).map(([name, text]) => ({
      name,
      mimeType: 'text/markdown',
      buffer: Buffer.from(text),
    })),
  );
  await expect(page.getByText(/^Imported \d+ files?/)).toBeVisible();
}

async function command(page: Page, name: string) {
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole('combobox', { name: 'Command palette' }).fill(name);
  await page.getByRole('option', { name }).first().click();
}

const openDoc = (page: Page, name: string) => page.getByRole('treeitem', { name }).click();

/** Selects words in the source editor. */
async function selectText(page: Page, words: string) {
  await page.evaluate((w) => {
    for (const line of document.querySelectorAll('.cm-content .cm-line')) {
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const at = n.textContent!.indexOf(w);
        if (at < 0) continue;
        document.querySelector<HTMLElement>('.cm-content')!.focus();
        getSelection()!.setBaseAndExtent(n, at, n, at + w.length);
        return;
      }
    }
    throw new Error(`"${w}" is not in the editor`);
  }, words);
}

test.beforeEach(async ({ page }) => {
  await withoutFileSystemAccess(page);
  await freshApp(page);
});

test('board: move a document by menu and by drag, with undo', async ({ page }) => {
  await importDocs(page, {
    'Launch.md': '---\nstatus: idea\n---\n\n- [ ] One\n- [x] Two\n',
    'Trip.md': '---\nstatus: Someday\n---\n\nHi\n',
    'Broken.md': '---\nstatus: [oops\n---\n',
  });
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: /^Table/ })
    .click();
  await page.getByRole('button', { name: 'Board', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Board', level: 1 })).toBeVisible();
  const column = (name: string) => page.getByRole('region', { name, exact: true });
  // The spelling in the documents names the column.
  const launch = column('idea').getByRole('listitem').filter({ hasText: 'Launch' });
  await expect(launch).toContainText('1/2');
  await expect(column('Someday')).toContainText('Trip');
  await expect(
    column('No status').getByRole('button', { name: /Change for Broken/ }),
  ).toBeDisabled();

  await launch.getByRole('button', { name: /Change for Launch/ }).click();
  await page.getByRole('menuitemradio', { name: 'Waiting' }).click();
  await expect(column('Waiting')).toContainText('Launch');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(column('idea')).toContainText('Launch');
  await launch.dragTo(column('Done'));
  await expect(column('Done')).toContainText('Launch');

  // The view is remembered.
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: /^Tasks/ })
    .click();
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: /^Table/ })
    .click();
  await expect(column('Done')).toContainText('Launch');
});

test('calendar: shows and moves what is due, and makes a daily note only when asked', async ({
  page,
}) => {
  await importDocs(page, {
    'Launch.md': `---\ndue: ${day(0)}\n---\n\n- [ ] Book it 📅 ${day(0)}\n- [x] Old 📅 ${day(0)}\n`,
  });
  await command(page, 'Go to Calendar');
  const today = page.getByTestId(`day-${day(0)}`);
  await expect(today).toContainText('Launch');
  await expect(today).toContainText('Book it');
  await expect(today).not.toContainText('Old');
  const agenda = page.getByRole('region').filter({ has: page.getByText(/daily note$/) });
  await expect(agenda.getByRole('button', { name: 'Create daily note' })).toBeVisible();

  const next = page.getByTestId(`day-${day(1)}`);
  // The last day of a month shown alone has its tomorrow in the next month's page.
  if (await next.count()) {
    await today.getByRole('button', { name: 'Book it' }).dragTo(next);
    await expect(next).toContainText('Book it');
    await expect(today).not.toContainText('Book it');
  }
  await agenda.getByRole('button', { name: 'Change the date of Launch' }).click();
  await page.getByRole('menuitem', { name: 'No date' }).click();
  await expect(today).not.toContainText('Launch');

  await agenda.getByRole('button', { name: 'Create daily note' }).click();
  await expect(page.locator('.cm-content')).toContainText(day(0));
  await command(page, 'Go to Calendar');
  await expect(agenda.getByRole('button', { name: 'Open daily note' })).toBeVisible();
});

test('tasks: a repeating task comes back, from the page and from the preview', async ({ page }) => {
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: /^Tasks/ })
    .click();
  const add = page.getByRole('textbox', { name: /task/i });
  await add.fill('Water the plants tomorrow every week');
  await add.press('Enter');
  const row = page.getByRole('listitem').filter({ hasText: 'Water the plants' });
  await expect(row).toContainText('Tomorrow');
  await row.getByRole('checkbox').click();
  await expect(row.filter({ hasNotText: 'Tomorrow' })).toHaveCount(1);

  await newDocInRoot(page, 'Chores');
  await setDoc(page, `- [ ] Bins 🔁 every day 📅 ${day(0)}\n- [ ] Other\n`);
  await mode(page, 'Read');
  await page.getByRole('main').getByRole('checkbox').first().click();
  await expect(page.getByRole('main').getByRole('checkbox')).toHaveCount(3);
  await mode(page, 'Source');
  expect(await sourceText(page)).toContain(
    `- [x] Bins 🔁 every day 📅 ${day(0)}\n- [ ] Bins 🔁 every day 📅 ${day(1)}\n- [ ] Other`,
  );
});

test('editor: @ writes dates, and leaves e-mail addresses alone', async ({ page }) => {
  await newDocInRoot(page, 'Dates');
  await setDoc(page, 'Write to ali@to');
  await expect(page.locator('.cm-tooltip-autocomplete')).toBeHidden();
  await setDoc(page, '- [ ] Call Ali ');
  await page.keyboard.type('@tomor');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('tomorrow');
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  expect(await sourceText(page)).toBe(`- [ ] Call Ali 📅 ${day(1)}`);
  await setDoc(page, 'Met on ');
  await page.keyboard.type('@today');
  await expect(page.locator('.cm-tooltip-autocomplete')).toBeVisible();
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  expect(await sourceText(page)).toBe(`Met on ${day(0)}`);
});

test('comments: add in source and while reading, edit, resolve', async ({ page }) => {
  await newDocInRoot(page, 'Plan');
  await setDoc(page, '# Plan\n\nWe launch in June and tell June about it.\n');
  await selectText(page, 'launch');
  await page.keyboard.press(`${mod}+Alt+m`);
  await prompt(page, 'Too early?');
  expect(await sourceText(page)).toContain('We ==launch==%%Too early?%% in June');

  // While reading, the second "June" is the one selected.
  await mode(page, 'Read');
  const reader = page.getByTestId('preview-pane');
  await expect(reader).not.toContainText('Too early?');
  await page.evaluate(() => {
    const p = document.querySelector('.prose p')!;
    const last = p.lastChild!;
    const at = last.textContent!.lastIndexOf('June');
    getSelection()!.setBaseAndExtent(last, at, last, at + 4);
  });
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Tools' }).click();
  await page.getByRole('menuitem', { name: /Comment on selection/ }).click();
  await prompt(page, 'Who?');
  await page.getByRole('tab', { name: 'Comments' }).click();
  const list = page.getByRole('list', { name: 'Comments' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await list.getByRole('button', { name: 'Edit' }).last().click();
  await prompt(page, 'Which June?');
  await list.getByRole('button', { name: 'Resolve' }).first().click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await mode(page, 'Source');
  expect(await sourceText(page)).toContain(
    'We launch in June and tell ==June==%%Which June?%% about it.',
  );
});

test('move a selection out, and reuse a saved block', async ({ page }) => {
  await newDocInRoot(page, 'Big');
  await setDoc(page, '# Big\n\nKeep this.\n\nCost is ${x} and #{y} \\{z\\}\n');
  await selectText(page, 'Cost is ${x} and #{y} \\{z\\}');
  await command(page, 'Save selection as a reusable block…');
  await prompt(page, 'Price');
  await selectText(page, 'Keep this.');
  await command(page, 'Move selection to a new document…');
  await prompt(page, 'Small');
  await expect(page.getByRole('treeitem', { name: 'Small.md' })).toBeVisible();
  expect(await sourceText(page)).toContain('# Big\n\n[[Small]]\n\nCost');
  await openDoc(page, 'Small.md');
  await expect(page.locator('.cm-content')).toContainText('Keep this.');
  await page.locator('.cm-content').click();
  await page.keyboard.press(`${mod}+End`);
  await page.keyboard.type('/price');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('Your template');
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  expect(await sourceText(page)).toContain('Cost is ${x} and #{y} \\{z\\}');
});

test('versions can be named, and two documents compared', async ({ page }) => {
  await importDocs(page, { 'A.md': 'same\nold line\n', 'B.md': 'same\nnew line\n' });
  await openDoc(page, 'A.md');
  await command(page, 'Version history');
  const history = page.getByRole('dialog', { name: 'Version history' });
  await expect(history).toContainText('No earlier versions yet');
  await history.getByRole('button', { name: 'Name this version…' }).click();
  await page.getByRole('dialog', { name: 'Name this version' }).getByRole('textbox').fill('Sent');
  await page.keyboard.press('Enter');
  await expect(history.getByRole('list', { name: 'Versions' })).toContainText('Sent');
  await history.getByRole('button', { name: 'Close' }).last().click();

  await command(page, 'Compare with another document…');
  await page.getByRole('searchbox', { name: 'Find a document' }).fill('B.md');
  await page.keyboard.press('Enter');
  const compare = page.getByRole('dialog', { name: 'Compare documents' });
  await expect(compare).toContainText('2 different lines');
  await expect(compare).toContainText('new line');
});

test('icon, slideshow and random document', async ({ page }) => {
  await newDocInRoot(page, 'Talk');
  await setDoc(page, '# One\n\n---\n\n# Two\n\n---\n\n# Three\n');
  await waitSaved(page);
  await command(page, 'Change document icon…');
  await page.getByRole('button', { name: 'Icon 🚀' }).click();
  await expect(page.getByRole('treeitem', { name: 'Talk.md' })).toContainText('🚀');
  await command(page, 'Start slideshow');
  const show = page.getByRole('dialog', { name: 'Slideshow' });
  await expect(show.getByRole('heading', { name: 'One' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(show.getByRole('heading', { name: 'Two' })).toBeVisible();
  await page.keyboard.press('End');
  await expect(show).toContainText('3 / 3');
  await show.getByRole('button', { name: 'End slideshow' }).click();
  await expect(show).toBeHidden();
  await command(page, 'Open a random document');
  await expect(page).not.toHaveURL(/table/);
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).not.toContainText('Talk.md');
});

test('read aloud says the text piece by piece, without comments, and stops', async ({ page }) => {
  await page.evaluate(() => {
    const said: string[] = [];
    (window as unknown as { said: string[] }).said = said;
    const voice = { lang: 'en-US', name: 'Test', default: true, localService: true };
    class Utterance {
      onend?: () => void;
      constructor(public text: string) {}
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance });
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        getVoices: () => [voice],
        cancel() {},
        speak(u: Utterance) {
          said.push(u.text);
          if (said.length < 3) setTimeout(() => u.onend?.(), 20);
        },
      },
    });
  });
  await newDocInRoot(page, 'Speech');
  await setDoc(page, '# Title\n\nOne. Two.%%secret%% Three.\n');
  await command(page, 'Read aloud');
  const pill = page.getByRole('group', { name: 'Reading Speech aloud' });
  await expect(pill).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said))
    .toEqual(['Title', 'One.', 'Two.']);
  await pill.getByRole('button', { name: 'Stop reading' }).click();
  await expect(pill).toBeHidden();
});

test('undoing a move that no longer fits keeps the new document', async ({ page }) => {
  await importDocs(page, { 'Big.md': '# Big\n\nKeep this.\n' });
  await openDoc(page, 'Big.md');
  await selectText(page, 'Keep this.');
  await command(page, 'Move selection to a new document…');
  await prompt(page, 'Small');
  await expect(page.getByText('Moved to Small')).toBeVisible();
  await page.locator('.cm-content').click();
  await page.keyboard.press(`${mod}+Home`);
  await page.keyboard.type('More ');
  await page.getByRole('button', { name: 'Undo', exact: true }).last().click();
  await expect(page.getByText(/^The document has changed since/)).toBeVisible();
  await expect(page.getByRole('treeitem', { name: 'Small.md' })).toBeVisible();
});

test('a comment made in Read view lands on the words that were picked', async ({ page }) => {
  await importDocs(page, { 'Plan.md': 'Go in ==June==%%is June right?%%. June ok.\n' });
  await openDoc(page, 'Plan.md');
  await mode(page, 'Read');
  const text = page.locator('.prose p').first();
  await expect(text).toHaveText('Go in June. June ok.');
  await text.evaluate((p) => {
    const last = p.lastChild!;
    const at = last.textContent!.indexOf('June');
    getSelection()!.setBaseAndExtent(last, at, last, at + 4);
  });
  await command(page, 'Comment on selection…');
  await prompt(page, 'second');
  await mode(page, 'Source');
  await expect.poll(() => sourceText(page)).toContain('%%is June right?%%. ==June==%%second%% ok.');
});

test('the board shows every column at any window size', async ({ page }) => {
  await importDocs(page, {
    'A.md': '---\nstatus: Idea\ntags: [a-rather-long-tag-name, another-long-tag]\n---\n',
    'B.md': '---\nstatus: On hold\n---\n',
  });
  await page.evaluate(() => (location.hash = '#/table/board'));
  for (const width of [1920, 1440, 1280, 1024, 820, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const board = page.getByRole('group', { name: 'Board' });
    await expect(board.getByRole('region', { name: 'No status' })).toBeVisible();
    const cut = () =>
      board.evaluate(
        (b) =>
          b.scrollWidth > b.clientWidth ||
          [...b.children].some((c) => c.getBoundingClientRect().right > innerWidth),
      );
    await expect.poll(cut, `at ${width}px`).toBe(false);
  }
});
