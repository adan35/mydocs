import { expect, test } from '@playwright/test';
import { freshApp, setDoc, waitSaved } from '../e2e/helpers';

test('the production app reloads and saves documents offline with its real service worker', async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await freshApp(page);
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  await setDoc(page, '# Offline document\n\nSaved before going offline.');
  await waitSaved(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);

  // Reading the privacy page must not replace the cached app.
  await page.goto('/privacy.html');
  await expect(page.getByRole('heading', { name: 'MyDocs privacy policy' })).toBeVisible();
  const cached = await page.evaluate(async () => {
    await new Promise((r) => setTimeout(r, 500));
    const all = [];
    for (const name of await caches.keys())
      for (const res of await (
        await caches.open(name)
      ).matchAll('/index.html', { ignoreVary: true }))
        all.push(await res.text());
    return all;
  });
  expect(cached.length).toBeGreaterThan(0);
  expect(cached.filter((html) => html.includes('privacy policy'))).toEqual([]);

  await context.setOffline(true);
  await page.goBack();
  await page.reload();
  await expect(page.locator('.cm-content')).toContainText('Saved before going offline.');
  await setDoc(page, '# Offline document\n\nEdits made offline also survive a reload.');
  await waitSaved(page);
  await page.reload();
  await expect(page.locator('.cm-content')).toContainText(
    'Edits made offline also survive a reload.',
  );
  expect(errors).toEqual([]);
});
