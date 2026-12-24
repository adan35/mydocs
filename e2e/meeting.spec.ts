import { expect, test, type Page } from '@playwright/test';
import { mockProvider } from './aon-mock';
import { freshApp } from './helpers';

const NOTES = `## Summary
The launch moves to the 14th.
## For Adan
- Send the budget to Priya by Friday
## Key moments
- **00:04** Launch date moved
## Decisions
- Launch on the 14th
## Action items
- [ ] Send the budget — Adan — due 2026-12-25
## Open questions
None`;

const keys = (page: Page) =>
  page.addInitScript(() =>
    localStorage.setItem(
      'mydoc:meeting-settings',
      JSON.stringify({ vexaKey: 'vexa-test', speechKey: 'gsk_test', name: 'Adan' }),
    ),
  );

async function openDialog(page: Page) {
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('notes on a call');
  await page.keyboard.press('Enter');
  return page.getByRole('dialog', { name: 'Take notes on a call' });
}

/** Stands in for Vexa: the call goes from the lobby to live, and ends when the bot is removed. */
async function mockVexa(page: Page) {
  const log: { method: string; path: string; key?: string; body?: unknown }[] = [];
  const state = { status: 'awaiting_admission' };
  await page.route('**/api/vexa/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/vexa/', '');
    log.push({
      method: req.method(),
      path,
      key: req.headers()['x-api-key'],
      body: req.postDataJSON() as unknown,
    });
    if (req.method() === 'POST')
      return route.fulfill({ status: 201, json: { id: 7, native_meeting_id: 'abc-defg-hij' } });
    if (req.method() === 'DELETE') {
      state.status = 'completed';
      return route.fulfill({ json: { status: 'stopping' } });
    }
    const segments =
      state.status === 'awaiting_admission'
        ? []
        : [
            {
              speaker: 'Priya',
              text: 'We move the launch to the 14th.',
              start: 4,
              completed: true,
            },
            {
              speaker: 'Adan',
              text: 'I will send the budget by Friday.',
              start: 9,
              completed: true,
            },
          ];
    return route.fulfill({ json: { id: 7, status: state.status, segments } });
  });
  return { log, state };
}

test('the agent joins by link, follows the call and saves the notes', async ({ page }) => {
  const calls = await mockProvider(page, () => NOTES);
  await keys(page);
  const vexa = await mockVexa(page);
  await freshApp(page);
  let dialog = await openDialog(page);
  const send = dialog.getByRole('button', { name: 'Send the agent' });
  const link = dialog.getByLabel('Call link, or the whole invitation');
  await link.fill('https://example.com/call');
  await expect(dialog.getByRole('alert')).toContainText('not a Teams, Google Meet or Zoom link');
  await link.fill('Join us: https://meet.google.com/abc-defg-hij');
  await dialog.getByLabel('Name of the call').fill('Launch sync');
  // Nobody is recorded before the user says that everyone agreed.
  await expect(send).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /Everyone on the call knows/ }).check();
  await send.click();

  dialog = page.getByRole('dialog', { name: 'Launch sync' });
  await expect(dialog.getByRole('status')).toContainText("Admit “Adan's MyDocs notetaker”");
  expect(vexa.log[0]).toEqual({
    method: 'POST',
    path: 'bots',
    key: 'vexa-test',
    body: {
      meeting_url: 'https://meet.google.com/abc-defg-hij',
      bot_name: "Adan's MyDocs notetaker",
      recording_enabled: false,
    },
  });
  vexa.state.status = 'active';
  await expect(dialog.getByRole('region', { name: 'Live transcript' })).toContainText(
    'We move the launch to the 14th.',
    { timeout: 10_000 },
  );

  // A reload in the middle of the call picks it up again.
  await page.reload();
  const pill = page.getByRole('group', { name: 'Call notes' });
  await expect(pill).toContainText('Listening and taking notes');
  await pill.getByRole('button', { name: 'End and write notes' }).click();
  await expect(page.getByRole('button', { name: 'Add reminders for action items' })).toBeVisible();
  await expect(pill).toBeHidden();
  expect(vexa.log.find((c) => c.method === 'DELETE')?.path).toBe('bots/google_meet/abc-defg-hij');
  expect(calls[0]!.system).toContain('## For Adan');
  expect(calls[0]!.messages[0]!.content).toContain('[00:04] Priya: We move the launch');

  const text = page.locator('.cm-content');
  await expect(text).toContainText('Launch sync');
  await expect(text).toContainText('Send the budget to Priya by Friday');
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Meetings');
  expect(await page.evaluate(() => localStorage.getItem('mydoc:meeting'))).toBeNull();
});

/** A tone instead of the real microphone and the shared tab. */
const fakeSound = (page: Page, withTabSound = true) =>
  page.addInitScript((tabSound) => {
    const tone = () => {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const out = ctx.createMediaStreamDestination();
      osc.connect(out);
      osc.start();
      return out.stream;
    };
    navigator.mediaDevices.getUserMedia = async () => tone();
    navigator.mediaDevices.getDisplayMedia = async () => (tabSound ? tone() : new MediaStream());
  }, withTabSound);

async function listen(page: Page) {
  const dialog = await openDialog(page);
  await dialog.getByRole('radio', { name: /Listen on this computer/ }).check();
  await dialog.getByRole('checkbox', { name: /Everyone on the call knows/ }).check();
  await dialog.getByRole('button', { name: 'Start listening' }).click();
  return dialog;
}

test('listening here writes down both sides, and sound that fails to send is kept', async ({
  page,
}) => {
  await mockProvider(page, () => NOTES);
  await keys(page);
  await fakeSound(page);
  let down = true;
  const sizes: number[] = [];
  await page.route('https://api.groq.com/openai/v1/audio/transcriptions', (route) => {
    if (down) return route.fulfill({ status: 503, json: { error: { message: 'Overloaded' } } });
    sizes.push(route.request().postDataBuffer()?.length ?? 0);
    return route.fulfill({ json: { text: `Clip number ${sizes.length}` } });
  });
  await freshApp(page);
  await listen(page);
  const dialog = page.getByRole('dialog', { name: 'Meeting' });
  await expect(dialog.getByRole('status')).toContainText('Listening and taking notes');
  await page.waitForTimeout(1500);
  await dialog.getByRole('button', { name: 'End and write notes' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Overloaded');
  // The warning can show before the last try ends; the button only comes after it.
  const again = dialog.getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  down = false;
  await again.click();
  await expect(page.getByRole('button', { name: 'Add reminders for action items' })).toBeVisible();
  expect(sizes).toHaveLength(2);
  expect(Math.min(...sizes)).toBeGreaterThan(1000);
  const text = page.locator('.cm-content');
  await expect(text).toContainText('Clip number 1');
  await expect(text).toContainText('Others:');
  await expect(text).toContainText('Clip number 2');
});

test('one clip the provider refuses does not hold up the others', async ({ page }) => {
  await mockProvider(page, () => NOTES);
  await keys(page);
  await fakeSound(page);
  let n = 0;
  await page.route('https://api.groq.com/openai/v1/audio/transcriptions', (route) =>
    // Two clips: the first is refused both times, the second is fine.
    ++n === 1 || n > 2
      ? route.fulfill({ status: 400, json: { error: { message: 'Bad audio' } } })
      : route.fulfill({ json: { text: 'The good clip' } }),
  );
  await freshApp(page);
  await listen(page);
  const dialog = page.getByRole('dialog', { name: 'Meeting' });
  await page.waitForTimeout(1200);
  await dialog.getByRole('button', { name: 'End and write notes' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Bad audio');
  await expect(dialog.getByRole('region', { name: 'Live transcript' })).toContainText(
    'The good clip',
  );
  await dialog.getByRole('button', { name: 'Write notes without the missing sound' }).click();
  await expect(page.locator('.cm-content')).toContainText('The good clip');
});

test('sharing without sound says what to do', async ({ page }) => {
  await mockProvider(page, () => NOTES);
  await keys(page);
  await fakeSound(page, false);
  await freshApp(page);
  const dialog = await listen(page);
  await expect(dialog.getByRole('alert')).toContainText('Also share tab audio');
  await expect(dialog.getByRole('button', { name: 'Start listening' })).toBeEnabled();
});

test('when the AI fails the whole transcript is still saved', async ({ page }) => {
  await mockProvider(page, () => '');
  await keys(page);
  await page.addInitScript(() =>
    localStorage.setItem(
      'mydoc:meeting',
      JSON.stringify({
        kind: 'listen',
        title: 'Cut off',
        me: 'Adan',
        startedAt: Date.now(),
        lines: [{ at: 3, speaker: 'Others', text: 'Every word counts.' }],
      }),
    ),
  );
  await freshApp(page);
  await page.getByRole('button', { name: 'Your call needs a look' }).click();
  await page
    .getByRole('dialog', { name: 'Cut off' })
    .getByRole('button', { name: 'Write the notes' })
    .click();
  await expect(
    page.getByText('The transcript is saved, but the notes could not be written.'),
  ).toBeVisible();
  await expect(page.locator('.cm-content')).toContainText('Every word counts.');
});
