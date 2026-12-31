import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { freshApp, mod, mode, typeInEditor, waitSaved, withoutFileSystemAccess } from './helpers';

/**
 * Two people editing one document through the real Worker. Needs the Worker running with
 * DEV_AUTH=1 and the app built with VITE_API_URL pointing at it (docs/SHARING.md), so it
 * is skipped unless SHARING_API is set:
 *   SHARING_API=http://localhost:8787 VITE_API_URL=http://localhost:8787 \
 *   VITE_GOOGLE_CLIENT_ID=x npx playwright test sharing
 */
const API = process.env.SHARING_API;
test.skip(!API, 'needs the local Worker (see docs/SHARING.md)');
test.describe.configure({ mode: 'serial' });

const emails = new Map<Page, string>();
const tokens = new Map<Page, string>();

async function signedIn(browser: Browser, name: string | null) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  if (name) {
    const email = `${name}${Date.now()}@example.com`;
    emails.set(page, email);
    const r = await fetch(`${API}/api/auth/dev`, {
      method: 'POST',
      body: JSON.stringify({ email, name }),
    });
    const { token, user } = (await r.json()) as { token: string; user: unknown };
    tokens.set(page, token);
    await page.addInitScript((v) => localStorage.setItem('mydoc:account', JSON.stringify(v)), {
      token,
      user,
    });
  }
  return page;
}

test('two people edit the same document live, and a viewer cannot', async ({ browser }) => {
  const alice = await signedIn(browser, 'alice');
  await alice.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  let created = 0;
  alice.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/shares')) created++;
  });
  await freshApp(alice);
  await mode(alice, 'Source');
  await alice.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = alice.getByRole('dialog', { name: 'Share' });
  // Opening the window and choosing what the link allows puts nothing online.
  await expect(dialog.getByText(/goes online when you invite someone/)).toBeVisible();
  await dialog.getByLabel('Link access').selectOption('edit');
  await expect(dialog.getByLabel('Share link')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(alice.getByRole('button', { name: /^Live/ })).toHaveCount(0);
  await expect.poll(() => created).toBe(0);

  await alice.getByRole('button', { name: 'Share', exact: true }).click();
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  // While access is off the link carries no secret.
  await expect(dialog.getByLabel('Share link')).toHaveValue(/#\/s\/[^?]+$/);
  await expect(dialog.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
    'href',
    /text=.*%2Fs%2F/,
  );
  expect(created).toBe(1);
  await dialog.getByLabel('Link access').selectOption('edit');
  await expect(dialog.getByLabel('Share link')).toHaveValue(/\?k=/);
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  await expect
    .poll(() => alice.evaluate(() => navigator.clipboard.readText()))
    .toBe(await dialog.getByLabel('Share link').inputValue());
  const editLink = await dialog.getByLabel('Share link').inputValue();
  expect(editLink).toContain('#/s/');
  await dialog.getByLabel('Link access').selectOption('view');
  const viewLink = await dialog.getByLabel('Share link').inputValue();
  expect(viewLink).toBe(editLink); // the same key; the link's rights are set by the owner
  await dialog.getByLabel('Link access').selectOption('edit');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(alice.getByRole('button', { name: /^Live/ })).toBeVisible();

  // Bob opens the edit link.
  const bob = await signedIn(browser, 'bob');
  await bob.goto(editLink);
  await bob.getByRole('button', { name: 'Open in My Doc' }).click();
  await mode(bob, 'Source');
  await expect(bob.locator('.cm-content')).toContainText('Welcome to My Doc');
  await expect(bob.getByRole('button', { name: /^Live/ })).toBeVisible();

  // Alice types; Bob sees it. Bob types; Alice sees it.
  await alice.locator('.cm-content').click();
  await alice.keyboard.press(`${mod}+End`);
  await alice.keyboard.type('\nHello from Alice');
  await expect(bob.locator('.cm-content')).toContainText('Hello from Alice');
  await bob.locator('.cm-content').click();
  await bob.keyboard.press(`${mod}+End`);
  await bob.keyboard.type('\nHello from Bob');
  await expect(alice.locator('.cm-content')).toContainText('Hello from Bob');
  await expect(alice.getByRole('button', { name: 'Live · 2' })).toBeVisible();

  // Both copies were also saved on their own devices.
  await expect(alice.getByRole('status').filter({ hasText: 'Saved' }).first()).toBeVisible();

  // History shows who wrote what.
  await alice.getByRole('button', { name: /^Live/ }).click();
  await alice
    .getByRole('dialog', { name: 'Share' })
    .getByRole('button', { name: 'Who changed what' })
    .click();
  const history = alice.getByRole('dialog', { name: 'Shared history' });
  await expect(history.getByText('Hello from Bob')).toBeVisible();
  await history
    .getByRole('button', { name: /Show \d+ more lines/ })
    .first()
    .click();
  await expect(history.getByText('Hello from Alice')).toBeVisible();
  await expect(history.getByText('bob', { exact: false }).first()).toBeVisible();
  await history.getByRole('tab', { name: 'Line by line' }).click();
  const bobLine = history.locator('div', { hasText: /^bob.*Hello from Bob$/i }).last();
  await expect(bobLine).toBeVisible();
  await history.getByRole('button', { name: 'Close' }).click();
  await alice.getByRole('dialog', { name: 'Share' }).getByRole('button', { name: 'Close' }).click();

  // Carol is not signed in: the edit link only lets her read.
  const carol = await signedIn(browser, null);
  await carol.goto(editLink);
  await carol.getByRole('button', { name: 'Open in My Doc' }).click();
  await mode(carol, 'Source');
  await expect(carol.locator('.cm-content')).toContainText('Hello from Bob');
  await expect(carol.getByRole('button', { name: 'View only' })).toBeVisible();
  await carol.locator('.cm-content').click();
  await carol.keyboard.press(`${mod}+End`);
  await carol.keyboard.type('CAROL WAS HERE');
  await expect(carol.locator('.cm-content')).not.toContainText('CAROL WAS HERE');
  await expect(alice.locator('.cm-content')).not.toContainText('CAROL WAS HERE');

  // Turning the link off cuts Carol off.
  await alice.getByRole('button', { name: /^Live/ }).click();
  await alice.getByRole('dialog').getByLabel('Link access').selectOption('off');
  await expect(carol.getByRole('button', { name: 'No access' })).toBeVisible();
});

test('invites a pasted list, and the emailed link works only for them', async ({ browser }) => {
  const owner = await signedIn(browser, 'owner');
  await freshApp(owner);
  await owner.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = owner.getByRole('dialog', { name: 'Share' });

  const dan = await signedIn(browser, 'dan');
  const danEmail = emails.get(dan)!;
  await dialog.getByLabel('Email addresses').fill(`Dan <${danEmail}>, eve@example.com, oops`);
  await dialog.getByRole('button', { name: 'Invite' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Not invited: oops');
  await expect(dialog.getByLabel('Email addresses')).toHaveValue('oops');

  // Nothing answers for the mail service here, so the app offers Gmail.
  await expect(dialog.getByRole('alert')).toContainText('got no email');
  const href = await dialog
    .getByRole('link', { name: 'Email 2 people in Gmail' })
    .getAttribute('href');
  const mail = new URL(href!);
  expect(mail.searchParams.get('bcc')).toBe(`${danEmail},eve@example.com`);
  const link = /http\S+/.exec(mail.searchParams.get('body')!)![0];
  expect(link).not.toContain('k=');

  // An invited person lands in the document, once, without another button.
  await dan.goto(link);
  await expect(dan.getByRole('treeitem', { name: 'Shared', exact: true })).toBeVisible();
  await expect(dan.getByRole('treeitem', { name: 'owner', exact: true })).toBeVisible();
  await expect(dan.getByRole('treeitem', { name: /\(2\)/ })).toHaveCount(0);
  await mode(dan, 'Source');
  await expect(dan.locator('.cm-content')).toContainText('Welcome to My Doc');

  const stranger = await signedIn(browser, 'stranger');
  await stranger.goto(link);
  await expect(stranger.getByRole('alert')).toContainText('This link does not work');
});

test('MyDocs emails the invite itself', async ({ browser }) => {
  const got: { to: string[]; subject: string }[] = [];
  const resend = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      got.push(...(JSON.parse(body) as typeof got));
      res.end('{}');
    });
  }).listen(8799);
  try {
    const ivy = await signedIn(browser, 'ivy');
    await freshApp(ivy);
    await ivy.getByRole('button', { name: 'Share', exact: true }).click();
    const dialog = ivy.getByRole('dialog', { name: 'Share' });
    const jo = `jo${Date.now()}@example.com`;
    await dialog.getByLabel('Email addresses').fill(jo);
    await dialog.getByRole('button', { name: 'Invite' }).click();
    await expect(dialog.getByRole('status')).toHaveText(`Invite emailed to ${jo}.`);
    await expect(dialog.getByRole('link', { name: /in Gmail/ })).toHaveCount(0);
    expect(got.map((m) => m.to)).toEqual([[jo]]);
    // Opened again later, the same person can be emailed once more.
    await dialog.getByRole('button', { name: 'Close' }).click();
    await ivy.getByRole('button', { name: /^Live/ }).click();
    await dialog.getByRole('button', { name: `Email ${jo}` }).click();
    await expect(dialog.getByRole('status')).toHaveText(`Invite emailed to ${jo}.`);
    expect(got).toHaveLength(2);
  } finally {
    resend.close();
  }
});

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function pastePicture(page: Page, name: string) {
  await page.locator('.cm-content').click();
  await page.keyboard.press(`${mod}+End`);
  await page.locator('.cm-content').evaluate(
    (el, { name, png }) => {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], name, { type: 'image/png' }));
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    },
    { name, png: PNG },
  );
  await expect(page.locator('.cm-content')).toContainText(`assets/${name}`);
}

const shown = (page: Page, alt: string) =>
  expect
    .poll(() =>
      page
        .locator(`img[alt="${alt}"]`)
        .evaluate((i: HTMLImageElement) => i.naturalWidth)
        .catch(() => 0),
    )
    .toBe(1);

test('pictures travel with a shared document, but only ones their owner put in', async ({
  browser,
}) => {
  const ann = await signedIn(browser, 'ann');
  await freshApp(ann);
  await mode(ann, 'Source');
  // A picture Ann keeps for herself: in her workspace, but not in this document any more.
  await pastePicture(ann, 'private.png');
  await ann.keyboard.press(`${mod}+z`);
  await expect(ann.locator('.cm-content')).not.toContainText('private.png');
  await waitSaved(ann);
  await ann.reload();
  await expect(ann.locator('.cm-content')).toBeVisible();
  await pastePicture(ann, 'first.png');
  await ann.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = ann.getByRole('dialog', { name: 'Share' });
  await dialog.getByLabel('Link access').selectOption('edit');
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  await expect(dialog.getByLabel('Share link')).toHaveValue(/\?k=/);
  const link = await dialog.getByLabel('Share link').inputValue();
  await dialog.getByRole('button', { name: 'Close' }).click();

  const ben = await signedIn(browser, 'ben');
  await ben.goto(link);
  await ben.getByRole('button', { name: 'Open in My Doc' }).click();
  await mode(ben, 'Split');
  await shown(ben, 'first');

  // Added while both are in the document, in each direction.
  await pastePicture(ann, 'second.png');
  await shown(ben, 'second');
  await pastePicture(ben, 'third.png');
  await mode(ann, 'Split');
  await shown(ann, 'third');

  // Ben writes a path to a picture Ann has; her copy must not send it, even after she edits.
  await typeInEditor(ben, '\n\n![x](private.png)');
  await expect(ann.locator('.cm-content')).toContainText('![x]');
  await ann.locator('.cm-content').click();
  await ann.keyboard.press(`${mod}+a`);
  await ann.keyboard.press('Delete');
  await ann.keyboard.press(`${mod}+z`);
  await expect(ann.locator('.cm-content')).toContainText('![x]');
  await ann.waitForTimeout(1000);
  const id = /#\/s\/([^?]+)/.exec(link)![1]!;
  const info = (await (
    await fetch(`${API}/api/shares/${id}`, {
      headers: { authorization: `Bearer ${tokens.get(ann)!}` },
    })
  ).json()) as { files: Record<string, unknown> };
  expect(Object.keys(info.files).sort()).toEqual([
    './assets/first.png',
    './assets/second.png',
    './assets/third.png',
  ]);
});

test('an Excel file is shared as a copy, and a new version never overwrites', async ({
  browser,
}) => {
  const fay = await signedIn(browser, 'fay');
  await withoutFileSystemAccess(fay);
  await freshApp(fay);
  await fay.getByRole('button', { name: 'Import' }).first().click();
  const chooser = fay.waitForEvent('filechooser');
  await fay.getByRole('menuitem', { name: 'Files…' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'sales.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: readFileSync('fixtures/sales.xlsx'),
  });
  await fay.getByRole('treeitem', { name: 'sales.xlsx' }).click();
  await fay.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = fay.getByRole('dialog', { name: 'Share' });
  await dialog.getByLabel('Link access').selectOption('view');
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  await expect(dialog.getByLabel('Share link')).toHaveValue(/\?k=/);
  const link = await dialog.getByLabel('Share link').inputValue();

  const gus = await signedIn(browser, 'gus');
  await gus.goto(link);
  await gus.getByRole('button', { name: 'Open in My Doc' }).click();
  await expect(gus.getByRole('gridcell').first()).toBeVisible();

  await dialog.getByRole('button', { name: 'Update the shared copy' }).click();
  await expect(fay.getByText('The shared copy is up to date.')).toBeVisible();
  await gus.getByRole('button', { name: 'Shared copy' }).click();
  await gus.getByRole('button', { name: 'Get the latest version' }).click();
  await expect(gus.getByRole('treeitem', { name: /sales \(2\)/ })).toBeVisible();
  await expect(gus.getByRole('treeitem', { name: 'sales.xlsx' })).toBeVisible();
});

/** A folder "Launch" with a document and one more in a folder inside it. */
async function withFolder(page: Page) {
  await page.evaluate(async () => {
    const path = '/src/app/app-store.ts';
    const { ws } = (await import(path)) as {
      ws(): Record<
        'createFolder' | 'createFile',
        (parent: string | null, name: string, text?: string) => Promise<{ id: string }>
      >;
    };
    const launch = await ws().createFolder(null, 'Launch');
    await ws().createFile(launch.id, 'Plan.md', 'Plan text');
    const money = await ws().createFolder(launch.id, 'Money');
    await ws().createFile(money.id, 'Budget.md', 'Budget text');
  });
}

test('a folder is shared with a team, and leaving the team ends access', async ({ browser }) => {
  const lead = await signedIn(browser, 'lead');
  const mia = await signedIn(browser, 'mia');
  const noah = await signedIn(browser, 'noah');
  await freshApp(lead);
  await withFolder(lead);

  await lead.getByRole('treeitem', { name: 'Launch' }).click({ button: 'right' });
  await lead.getByRole('menuitem', { name: 'Share…' }).click();
  const dialog = lead.getByRole('dialog', { name: 'Share Launch' });
  await dialog.getByRole('button', { name: 'New team' }).click();
  const form = lead.getByRole('dialog', { name: 'New team' });
  await form.getByLabel('Name').fill('Marketing');
  await form.getByLabel('People').fill(`${emails.get(mia)}\n${emails.get(noah)}`);
  await form.getByRole('button', { name: 'Create team' }).click();
  const field = dialog.getByRole('combobox', { name: 'Team', exact: true });
  await expect(field).toHaveValue('Marketing · 2 people');
  // More teams, to find one by typing.
  for (const name of ['Design', 'Finance', 'Sales', 'Support', 'Legal', 'Board'])
    await fetch(`${API}/api/teams`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokens.get(lead)!}` },
      body: JSON.stringify({ id: crypto.randomUUID(), isNew: true, name, members: ['a@x.com'] }),
    });
  await dialog.getByRole('button', { name: 'Edit teams' }).click();
  await lead.getByRole('dialog', { name: 'Teams' }).getByRole('button', { name: 'Close' }).click();
  // The team made here stays chosen. Opened afresh with several teams, none is picked for you.
  await expect(field).toHaveValue('Marketing · 2 people');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await lead.getByRole('treeitem', { name: 'Launch' }).click({ button: 'right' });
  await lead.getByRole('menuitem', { name: 'Share…' }).click();
  await expect(field).toHaveValue('');
  await expect(dialog.getByRole('button', { name: 'Share', exact: true })).toBeDisabled();
  const choices = dialog.getByRole('listbox', { name: 'Teams' }).getByRole('option');
  await field.click();
  await expect(choices).toHaveCount(7);
  await field.press('Escape');
  await expect(choices).toHaveCount(0);
  await field.pressSequentially('zzz');
  await expect(dialog.getByText('No team matches')).toBeVisible();
  await field.fill('mark');
  await expect(choices).toHaveCount(1);
  await field.press('Enter');
  await expect(field).toHaveValue('Marketing · 2 people');
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(dialog.getByText('Shared 2 documents with Marketing.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Email 2 people' }).click();
  const mail = new URL(
    (await dialog.getByRole('link', { name: 'Email 2 people in Gmail' }).getAttribute('href'))!,
  );
  expect(mail.searchParams.get('bcc')).toBe(`${emails.get(mia)},${emails.get(noah)}`);

  await mia.goto('/#/shared');
  await expect(mia.getByRole('heading', { name: /^Launch/ })).toBeVisible();
  await mia.getByLabel('Search shared documents').fill('money');
  await expect(mia.getByText('1 of 2')).toBeVisible();
  await expect(mia.getByRole('button', { name: 'Open Plan.md' })).toHaveCount(0);
  await mia.getByLabel('Access').selectOption('view');
  await expect(mia.getByText('Nothing here matches your search or filters.')).toBeVisible();
  await mia.getByRole('button', { name: 'Clear' }).click();
  await mia.getByRole('button', { name: 'Open Plan.md' }).click();
  await mode(mia, 'Source');
  await expect(mia.locator('.cm-content')).toContainText('Plan text');
  await expect(mia.getByRole('button', { name: /^Live/ })).toBeVisible();
  await expect(mia.getByRole('treeitem', { name: 'Launch' })).toBeVisible();

  // One change to the team applies to everything shared with it.
  await dialog.getByRole('button', { name: 'Edit teams' }).click();
  await lead.getByRole('button', { name: 'Edit Marketing' }).click();
  const edit = lead.getByRole('dialog', { name: 'Edit team' });
  await edit.getByLabel('People').fill(emails.get(noah)!);
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(mia.getByRole('button', { name: 'No access' })).toBeVisible();
  const teams = lead.getByRole('dialog', { name: 'Teams' });
  await expect(teams.getByText('1 person · 2 documents')).toBeVisible();
  await teams.getByRole('button', { name: 'Close' }).click();
  await dialog.getByRole('button', { name: 'Close' }).click();

  // The document's own Share window shows the team.
  await lead.getByRole('treeitem', { name: 'Launch' }).click();
  await lead.getByRole('treeitem', { name: 'Plan.md' }).click();
  await lead.getByRole('button', { name: /^Live/ }).click();
  const one = lead.getByRole('dialog', { name: 'Share', exact: true });
  await expect(one.getByRole('listitem').filter({ hasText: 'Marketing' })).toBeVisible();
  await one.getByRole('button', { name: 'Remove Marketing' }).click();
  await expect(one.getByRole('listitem').filter({ hasText: 'Marketing' })).toBeHidden();
  await noah.goto('/#/shared');
  await expect(noah.getByRole('button', { name: 'Open Budget.md' })).toBeVisible();
  await expect(noah.getByRole('button', { name: 'Open Plan.md' })).toHaveCount(0);
});

test('a folder is shared with people by email, with one email each', async ({ browser }) => {
  const got: { to: string[]; subject: string }[] = [];
  const resend = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      got.push(...(JSON.parse(body) as typeof got));
      res.end('{}');
    });
  }).listen(8799);
  try {
    const owen = await signedIn(browser, 'owen');
    const pia = await signedIn(browser, 'pia');
    await freshApp(owen);
    await withFolder(owen);
    await owen.getByRole('treeitem', { name: 'Launch' }).click({ button: 'right' });
    await owen.getByRole('menuitem', { name: 'Share…' }).click();
    const dialog = owen.getByRole('dialog', { name: 'Share Launch' });
    const field = dialog.getByLabel('Email addresses');
    const invite = dialog.getByRole('button', { name: 'Invite' });
    await field.fill(`${emails.get(pia)}, oops`);
    await invite.click();
    await expect(dialog.getByRole('alert')).toHaveText('Not an email address: oops.');
    // Escape closes the open list, not the window around it.
    await dialog.getByLabel('Role', { exact: true }).click();
    await owen.keyboard.press('Escape');
    await expect(field).toBeVisible();
    await field.fill(`${emails.get(pia)}, quin@example.com`);
    await invite.click();
    await expect(dialog.getByRole('status')).toContainText('Shared 2 documents with');
    await expect(dialog.getByRole('status')).toContainText('Invite emailed.');
    expect(got.map((m) => m.to[0])).toEqual([emails.get(pia), 'quin@example.com']);
    expect(got[0]!.subject).toBe('owen shared "Launch" with you');

    await pia.goto('/#/shared');
    await expect(pia.getByRole('heading', { name: /^Launch/ })).toBeVisible();
    await pia.getByRole('button', { name: 'Open Plan.md' }).click();
    await expect(pia.getByRole('button', { name: /^Live/ })).toBeVisible();
    await expect(pia.getByRole('treeitem', { name: 'Launch' })).toBeVisible();

    // Without the mail service, people are still added and the email is one click away.
    resend.close();
    resend.closeAllConnections();
    await field.fill('rae@example.com');
    await invite.click();
    await expect(dialog.getByRole('alert')).toContainText('got no email');
    await expect(
      dialog.getByRole('link', { name: 'Email rae@example.com in Gmail' }),
    ).toBeVisible();
  } finally {
    resend.close();
  }
});

test('people stay listed through a slow background tab and a dropped connection', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const uma = await signedIn(browser, 'uma');
  let drop = () => {};
  await uma.routeWebSocket(/\/ws\//, (ws) => {
    ws.connectToServer();
    drop = () => void ws.close();
  });
  await freshApp(uma);
  await uma.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = uma.getByRole('dialog', { name: 'Share' });
  await dialog.getByLabel('Link access').selectOption('edit');
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  await expect(dialog.getByLabel('Share link')).toHaveValue(/k=/);
  const link = await dialog.getByLabel('Share link').inputValue();
  await dialog.getByRole('button', { name: 'Close' }).click();

  const vic = await signedIn(browser, 'vic');
  await vic.addInitScript(() => {
    const real = window.setInterval.bind(window);
    window.setInterval = ((fn: () => void, ms: number) =>
      real(() => document.title !== 'slow' && fn(), ms)) as typeof window.setInterval;
  });
  await vic.goto(link);
  await vic.getByRole('button', { name: 'Open in My Doc' }).click();
  const both = uma.getByRole('button', { name: 'Live · 2' });
  await expect(both).toBeVisible();
  const vicSees = vic.getByRole('button', { name: 'Live · 2' });

  // Back within moments of reconnecting, for both of them.
  for (let i = 0; i < 3; i++) {
    drop();
    await expect(both).toBeHidden();
    await expect(both).toBeVisible({ timeout: 2000 });
    await expect(vicSees).toBeVisible({ timeout: 2000 });
  }

  // A browser nearly stops the timers of a tab in the background. Others are dropped after 30
  // seconds of silence.
  await vic.evaluate(() =>
    Object.defineProperty(document, 'title', { get: () => 'slow', set: () => {} }),
  );
  const seen = await uma.evaluate(async () => {
    const labels = new Set<string>();
    const look = () => {
      for (const pill of document.querySelectorAll('.status-pill'))
        if (pill.textContent?.includes('Live')) labels.add(pill.textContent.trim());
    };
    new MutationObserver(look).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    look();
    await new Promise((r) => setTimeout(r, 45_000));
    return [...labels];
  });
  expect(seen).toEqual(['Live · 2']);
});
