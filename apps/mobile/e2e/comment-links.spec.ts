/**
 * Links in comments (components/linkify.ts, LinkifiedText.tsx): http(s) and bare "www." addresses
 * are links that open in a new tab, with rel="noopener noreferrer nofollow ugc"; other schemes stay
 * text; a tap on a link does not also act on the card. On my place's card and on the public page.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, findMine, jump, openMap, test } from './helpers';

const NAME = 'Le Comptoir des Archives';
const REL = 'noopener noreferrer nofollow ugc';

test('my place’s card: the links of my comment open in a new tab; the edit field keeps plain text', async ({ page }) => {
  await page.context().route('https://www.example.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Menu</title>' }));
  await openMap(page);
  await jump(page, 48.8594, 2.3624, 16);
  await page.getByTestId('open-add').click();
  await page.getByTestId('add-place').click();
  await page.getByTestId(`candidate-${NAME}`).click();
  const form = page.getByTestId('add-form');
  const comment = 'Menu at www.example.com/menu. Not javascript:alert(1) nor data:text/html,x';
  await form.getByTestId('comment').fill(comment);
  await page.getByTestId('save-place').click();
  await page.getByTestId('card-close').click();

  const hit = await findMine(page, 'Menu at', NAME, null);
  await hit.click();
  const card = page.getByTestId('place-card').filter({ visible: true });
  const mine = card.getByTestId('card-my-comment');
  await expect(mine).toContainText('Menu at www.example.com/menu. Not javascript:alert(1)');
  const links = mine.locator('a');
  await expect(links).toHaveCount(1);
  await expect(links.first()).toHaveText('www.example.com/menu');
  await expect(links.first()).toHaveAttribute('href', 'https://www.example.com/menu');
  await expect(links.first()).toHaveAttribute('target', '_blank');
  await expect(links.first()).toHaveAttribute('rel', REL);
  // A new tab; the card stays as it was.
  const popup = page.context().waitForEvent('page');
  await links.first().click();
  await (await popup).waitForURL('https://www.example.com/menu', { waitUntil: 'commit' });
  await expect(card).toBeVisible();
  await expect(mine.locator('a')).toHaveCount(1);
});

const FILE = 'https://cloud.example.org/public.php/dav/files/AbCdEf123/public/lists.geojson';

test('the public page: a link in a place’s public comment opens in a new tab', async ({ page }) => {
  const body = readFileSync(join(__dirname, 'fixtures', 'public-lists.geojson'), 'utf8').replace(
    'Great pancakes, go early.',
    'Great pancakes (menu: https://cafe.example.net/menu). Go early.',
  );
  await page
    .context()
    .route('https://cloud.example.org/**', (r) => r.fulfill({ status: 200, contentType: 'application/geo+json', headers: { 'access-control-allow-origin': '*' }, body }));
  await page.goto(`/v#${Buffer.from(FILE, 'utf8').toString('base64url')}`);
  await expect(page.getByTestId('viewer-list-name')).toHaveText('Brunch', { timeout: 30_000 });
  await page.locator('[data-pin-id="osm:node/1001"]').click();
  const comment = page.getByTestId('viewer-card-comment');
  await expect(comment).toContainText('Great pancakes (menu: https://cafe.example.net/menu). Go early.');
  const link = comment.locator('a');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveText('https://cafe.example.net/menu');
  await expect(link).toHaveAttribute('href', 'https://cafe.example.net/menu');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', REL);
});
