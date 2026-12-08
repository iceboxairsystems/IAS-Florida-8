/** Small UI steps used by several journeys. */
import { expect, type Locator, type Page } from '@playwright/test';
import { escapeRegExp } from './catalog';

/** Draws a squiggle on the signature canvas with the mouse, like a finger on the phone. */
export async function drawSignature(page: Page): Promise<void> {
  const canvas = page.locator('canvas').first();
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 30, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 30 + i * 18, y + (i % 2 ? -25 : 25), { steps: 3 });
  await page.mouse.up();
}

/** Clicks a "Download PDF" button and returns the PDF the browser received. */
export async function openPdf(page: Page, button: Locator = page.getByRole('button', { name: /Download PDF|Descargar PDF/ })): Promise<Buffer> {
  const pdf = page.context().waitForEvent('response', {
    predicate: (r) => (r.headers()['content-type'] ?? '').includes('application/pdf'),
    timeout: 20_000,
  });
  await button.click();
  const response = await pdf;
  expect(response.status()).toBe(200);
  // The new tab turns into a download, so its body is gone: fetch the same (short-lived) link again.
  const again = await page.context().request.get(response.url());
  expect(again.status()).toBe(200);
  const body = await again.body();
  expect(body.subarray(0, 5).toString()).toBe('%PDF-');
  for (const other of page.context().pages()) if (other !== page) await other.close();
  return body;
}

/** In the estimate builder: fills each option (one list of price-book item names per option). */
export async function fillEstimateOptions(page: Page, options: string[][], addOptions = false): Promise<void> {
  const tabs = page.getByRole('tablist', { name: 'Options' }).getByRole('tab');
  for (const [index, items] of options.entries()) {
    if (addOptions && index > 0) {
      await page.getByRole('button', { name: 'Add option' }).click();
      await expect(tabs).toHaveCount(index + 1);
    }
    await tabs.nth(index).click();
    await page.getByRole('button', { name: 'Add from price list' }).click();
    const book = page.getByRole('dialog');
    for (const item of items) {
      // Each row ends with a screen-reader-only "Add <item>", which makes the name exact.
      await book.getByRole('button', { name: new RegExp(`Add ${escapeRegExp(item)}$`) }).click();
      await expect(book.getByRole('status')).toContainText(`Added to`);
      await expect(book.getByRole('status')).toContainText(item);
    }
    await book.getByRole('button', { name: /Close|Done/ }).first().click();
    await expect(tabs.nth(index)).toContainText(items.length === 1 ? '1 item' : `${items.length} items`);
  }
}

/** Collects the JSON bodies of API responses while `action` runs (to check what the browser was given, not only what it shows). */
export async function apiBodies(page: Page, action: () => Promise<void>): Promise<string> {
  const bodies: string[] = [];
  const onResponse = async (response: { url(): string; text(): Promise<string> }) => {
    if (!response.url().includes('/api/v1/')) return;
    try {
      bodies.push(await response.text());
    } catch {
      /* body gone (navigation) */
    }
  };
  page.on('response', onResponse);
  await action();
  await page.waitForLoadState('networkidle');
  page.off('response', onResponse);
  return bodies.join('\n');
}

/** Sends the estimate open in the builder. */
export async function sendEstimate(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send estimate' }).click();
  await expect(page.getByText('Estimate sent')).toBeVisible();
}
