import { autostart, expect, test } from './helpers';

test('read-only HTTPS setup does not consume the first-writable sharing disclosure', async ({ page }) => {
  await page.route('https://readonly.example/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto(autostart('/storage/setup'));
  await page.getByTestId('choice-https').click();
  await page.getByTestId('field-readUrl').fill('https://readonly.example/places/');
  await page.getByTestId('setup-test').click();
  await expect(page.getByTestId('test-summary')).toBeVisible();
  await expect(page.getByTestId('first-sharing-disclosure')).toHaveCount(0);
  await page.getByTestId('master-go').click();
  await expect(page.getByTestId('storage-connected')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('triangulair:sharing-enabled-notice'))).toBeNull();
});
