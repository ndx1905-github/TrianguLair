/**
 * Photos from a phone, in the web app (no storage needed: a photo waits on the device).
 *
 * - An iPhone photo above iOS Safari's 16.7 MP canvas limit (8,000 × 6,000 here), read even when
 *   `createImageBitmap` refuses it (as Safari does): the `<img>` element decodes it, and it is drawn
 *   down in steps.
 * - A photo with an empty MIME type and a `.heic` name (what iOS may hand over): JPEG bytes are read
 *   (sniffed); real HEIC bytes are read where the browser can, else refused with the precise HEIC
 *   message, never the generic "cannot be read".
 * - Position: a photo taken at the place keeps its position ("Taken here · Mar 12, 2025" in the
 *   viewer); one taken about 800 m away loses it, and the card says why.
 *
 * The fixtures are invented: photo-here.jpg / .heic (made with Pillow and libheif: "Apple iPhone 15
 * Pro", an invented serial, GPS about 10 m from the café), photo-gps.jpg (GPS about 800 m away).
 * Runs on Chromium (`phone`), and on WebKit too when `E2E_WEBKIT=1` (`webkit` project).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';

import { autostart, expect, jump, manageCard, test } from './helpers';

const PLACE = 'Le Comptoir des Archives';
const FIX = (name: string) => path.join(__dirname, 'fixtures', name);

async function addPlace(page: Page): Promise<void> {
  await page.goto(autostart('/'));
  await expect(page.locator('[data-pin-id]').first()).toBeAttached({ timeout: 30_000 });
  await jump(page, 48.8594, 2.3624, 16);
  await page.getByTestId('open-add').click();
  await page.getByTestId('add-place').click();
  await page.getByTestId(`candidate-${PLACE}`).click();
  await expect(page.getByTestId('add-form')).toBeVisible();
  await page.getByTestId('save-place').click();
  const card = page.getByTestId('place-card').filter({ visible: true });
  await expect(card).toBeVisible();
  await manageCard(card);
  await expect(card.getByTestId('personal-photos')).toBeVisible();
}

type Upload = string | { name: string; mimeType: string; buffer: Buffer };

/** Adds a photo through the card's file input; returns the card. */
async function addPhoto(page: Page, file: Upload) {
  const card = page.getByTestId('place-card').filter({ visible: true });
  const chooser = page.waitForEvent('filechooser');
  await card.getByTestId('photo-add').click();
  await (await chooser).setFiles(file);
  await expect(card.getByTestId('photo-busy')).toHaveCount(0, { timeout: 60_000 });
  return card;
}

const thumbs = (page: Page) => page.getByTestId('place-card').filter({ visible: true }).getByTestId('photos-mine').getByTestId('photo-thumb-image');

/** A big JPEG made by the browser itself (no 10 MB fixture in the repository). */
async function bigJpeg(page: Page, width: number, height: number): Promise<Buffer> {
  const b64 = await page.evaluate(
    async ([w, h]) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d')!;
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#2a6f97');
      g.addColorStop(1, '#f4a261');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(w / 3, h / 3, w / 3, h / 3);
      const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.5));
      c.width = 0;
      c.height = 0;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    },
    [width, height] as const,
  );
  return Buffer.from(b64, 'base64');
}

test('a 48 MP-class JPEG is read even when createImageBitmap refuses it (iOS Safari), then a .heic name with an empty type', async ({ page }) => {
  test.setTimeout(180_000);
  // As iOS Safari does above its canvas limit: ImageBitmap fails, the <img> element must be used.
  await page.addInitScript(() => {
    const real = window.createImageBitmap.bind(window);
    (window as unknown as { __bitmapCalls: number }).__bitmapCalls = 0;
    window.createImageBitmap = ((src: ImageBitmapSource, ...rest: unknown[]) => {
      (window as unknown as { __bitmapCalls: number }).__bitmapCalls++;
      if (src instanceof Blob && src.size > 200_000) return Promise.reject(new DOMException('Cannot create an image buffer', 'InvalidStateError'));
      return (real as (...a: unknown[]) => Promise<ImageBitmap>)(src, ...rest);
    }) as typeof window.createImageBitmap;
  });
  await addPlace(page);
  const big = await bigJpeg(page, 8000, 6000);
  expect(big.length).toBeGreaterThan(200_000);
  let card = await addPhoto(page, { name: 'IMG_0001.JPG', mimeType: 'image/jpeg', buffer: big });
  await expect(card.getByTestId('photo-error')).toHaveCount(0);
  await expect(thumbs(page)).toHaveCount(1, { timeout: 15_000 });

  // iOS may give a converted JPEG an empty type and keep the .heic name: read from its bytes.
  card = await addPhoto(page, { name: 'IMG_0002.heic', mimeType: '', buffer: readFileSync(FIX('photo-2.jpg')) });
  await expect(card.getByTestId('photo-error')).toHaveCount(0);
  await expect(thumbs(page)).toHaveCount(2, { timeout: 15_000 });
});

test('real HEIC bytes, empty type: read where the browser can, else the precise HEIC message', async ({ page, browserName }) => {
  await addPlace(page);
  const card = await addPhoto(page, { name: 'IMG_0003.HEIC', mimeType: '', buffer: readFileSync(FIX('photo-here.heic')) });
  const decoded = await thumbs(page).count();
  if (browserName === 'chromium' || decoded === 0) {
    await expect(card.getByTestId('photo-error')).toHaveText(/HEIC photos can’t be read by this browser: in Settings › Camera › Formats choose Most Compatible/);
    await expect(card.getByTestId('photo-error')).not.toContainText('This image cannot be read');
  } else {
    // WebKit with a HEIC decoder: added, with its position (taken at the place).
    await expect(card.getByTestId('photo-error')).toHaveCount(0);
    await expect(thumbs(page)).toHaveCount(1);
  }
});

test('position: kept when the photo was taken at the place ("Taken here"), dropped with a note when taken elsewhere', async ({ page }) => {
  await addPlace(page);
  let card = await addPhoto(page, FIX('photo-here.jpg'));
  await expect(card.getByTestId('photo-error')).toHaveCount(0);
  await expect(card.getByTestId('photo-note')).toHaveCount(0);
  await expect(thumbs(page)).toHaveCount(1, { timeout: 15_000 });
  await expect(card.getByTestId('personal-photos')).toContainText('Device details are removed; the photo’s position is kept when it was taken at this place.');
  await card.getByTestId('photos-mine').locator('[data-testid^="photo-thumb-"]').first().click();
  const viewer = page.getByTestId('photo-viewer');
  await expect(viewer.getByTestId('photo-taken-here')).toHaveText('Taken here · Mar 12, 2025');
  await viewer.getByTestId('photo-viewer-close').click();

  // Taken about 800 m away (the fixture's GPS): the photo is added, its position is not kept.
  card = await addPhoto(page, FIX('photo-gps.jpg'));
  await expect(card.getByTestId('photo-error')).toHaveCount(0);
  await expect(card.getByTestId('photo-note')).toHaveText(/^This photo was taken [6-9]\d0 m from this place: its position was not kept\.$/);
  await expect(thumbs(page)).toHaveCount(2, { timeout: 15_000 });
  // Newest first: the one without a position.
  await card.getByTestId('photos-mine').locator('[data-testid^="photo-thumb-"]').first().click();
  await expect(viewer.getByTestId('photo-full')).toBeVisible();
  await expect(viewer.getByTestId('photo-taken-here')).toHaveCount(0);
  await viewer.getByTestId('photo-viewer-close').click();
});

test('a file no decoder reads: "cannot be read" with a copyable Details line (type, extension, size, magic, step)', async ({ page }) => {
  await addPlace(page);
  const junk = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF but then nothing that decodes')]);
  const card = await addPhoto(page, { name: 'IMG_0004.JPG', mimeType: 'image/jpeg', buffer: junk });
  await expect(card.getByTestId('photo-error')).toHaveText('This image cannot be read.');
  const details = card.getByTestId('photo-error-details');
  await expect(details).toContainText(`Details: type=image/jpeg ext=jpg size=${junk.length} magic=ffd8ffe000104a464946206275742074 sniffed=jpeg step=`);
  await expect(details).toContainText('error=');
  await expect(details).not.toContainText('IMG_0004');
  await expect(card.getByTestId('photo-error-copy')).toBeVisible();
  await expect(thumbs(page)).toHaveCount(0);
});

test('"Only me": a new photo can be private (lock badge), and made shared again from the viewer', async ({ page }) => {
  await addPlace(page);
  const card = page.getByTestId('place-card').filter({ visible: true });
  const vis = card.getByTestId('photo-visibility');
  // Default (Settings: off): shared with the place.
  await expect(vis.getByRole('radio', { name: 'Shared with the place' })).toHaveAttribute('aria-checked', 'true');
  await vis.getByRole('radio', { name: /Only me/ }).click();
  await addPhoto(page, FIX('photo-2.jpg'));
  await expect(thumbs(page)).toHaveCount(1, { timeout: 15_000 });
  await expect(card.getByTestId('photos-mine').getByTestId('photo-private-badge')).toHaveCount(1);
  await card.getByTestId('photos-mine').locator('[data-testid^="photo-thumb-"]').first().click();
  const viewer = page.getByTestId('photo-viewer');
  await expect(viewer.getByTestId('photo-viewer-private')).toHaveText('🔒 Only me');
  await viewer.getByTestId('photo-toggle-private').click();
  await expect(viewer.getByTestId('photo-viewer-private')).toHaveCount(0);
  await expect(viewer.getByTestId('photo-visibility-note')).toHaveText('Now shared with the place at the next sync.');
  await viewer.getByTestId('photo-toggle-private').click();
  await expect(viewer.getByTestId('photo-viewer-private')).toBeVisible();
  await expect(viewer.getByTestId('photo-visibility-note')).toContainText('Now only for you.');
  await viewer.getByTestId('photo-viewer-close').click();
  await expect(card.getByTestId('photos-mine').getByTestId('photo-private-badge')).toHaveCount(1);
});
