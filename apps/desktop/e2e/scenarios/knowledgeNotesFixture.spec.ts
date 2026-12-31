import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('fixture knowledge notes show outline, freshness, refresh failure, then success', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.goto('/knowledge-notes-fixture');
  await expect(page.getByTestId('knowledge-notes-fixture-page')).toBeVisible();
  await expect(page.getByTestId('knowledge-notes-freshness')).toHaveText('New material available');
  await expect(page.getByTestId('knowledge-notes-outline')).toBeVisible();
  await expect(page.getByTestId('knowledge-notes-section-sec-intervention')).toContainText('The manager waited too long');
  await expect(page.getByTestId('knowledge-notes')).not.toContainText('Revision 1');

  await page.getByTestId('knowledge-notes-fixture-refresh-outcome').selectOption('failure');
  await page.getByTestId('knowledge-notes-refresh').click();
  await expect(page.getByRole('alert')).toContainText('Refresh failed. The previous notes are still shown.');
  await expect(page.getByTestId('knowledge-notes-refresh')).toBeEnabled();
  await expect(page.getByTestId('knowledge-notes')).toContainText('The tenure was corrected to about nine months.');
  await expect(page.getByTestId('knowledge-notes')).not.toContainText('Weekly check-ins were agreed');

  await page.getByTestId('knowledge-notes-fixture-refresh-outcome').selectOption('success');
  await page.getByTestId('knowledge-notes-refresh').click();
  await expect(page.getByTestId('knowledge-notes-freshness')).toHaveCount(0);
  await expect(page.getByTestId('knowledge-notes')).toContainText('Weekly check-ins were agreed after the incident.');
  await expect(page.getByTestId('knowledge-notes')).not.toContainText('Revision 2');
});

test('fixture card notes open a source and return to the same section and scroll position', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.goto('/knowledge-notes-fixture');
  await page.getByTestId('knowledge-notes-fixture-scope').selectOption('card:performance');
  await expect(page.getByRole('heading', { name: 'Performance review', level: 1 })).toBeVisible();
  await expect(page.getByTestId('knowledge-notes-section-sec-performance-detail')).toContainText('const tenureMonths = 9;');
  await expect(page.getByTestId('knowledge-notes-section-sec-performance-detail').locator('[data-testid="katex"]')).toHaveCount(1);

  await page.setViewportSize({ width: 1000, height: 480 });
  await expect(page.getByTestId('knowledge-notes-outline')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Contents', exact: true })).toBeVisible();

  await page.getByTestId('knowledge-notes-reading').evaluate((element) => {
    element.scrollTop = 60;
  });
  const savedOffset = await page.getByTestId('knowledge-notes-reading').evaluate((element) => element.scrollTop);
  await page
    .getByTestId('knowledge-notes-section-sec-performance-context')
    .getByRole('button', { name: /Source/ })
    .evaluate((element) => element.click());
  await expect(page.getByTestId('knowledge-notes-fixture-source-page')).toBeVisible();
  await expect(page.getByTestId('knowledge-notes-fixture-source-text')).toContainText('I waited too long to intervene');
  await expect(page.getByTestId('knowledge-notes-fixture-source-location')).toContainText('/chats/$chatId chat-c thread-c message-c-1');
  await expect(page.getByTestId('knowledge-notes-fixture-return-state')).toContainText('sec-performance-context');
  await expect(page.getByTestId('knowledge-notes-fixture-return-state')).toContainText(String(savedOffset));

  await page.getByTestId('knowledge-notes-fixture-return').click();
  await expect(page.getByTestId('knowledge-notes-section-sec-performance-context')).toBeFocused();
  await expect(
    page.getByTestId('knowledge-notes-reading').evaluate((element) => element.scrollTop),
  ).resolves.toBe(savedOffset);
});

test('long Notes navigate to a Markdown subsection and keep repeated citations compact', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.goto('/knowledge-notes-fixture?document=interview');
  await expect(page.getByRole('heading', { level: 1, name: 'Engineering Manager Interview Preparation' })).toBeVisible();
  const reading = page.getByTestId('knowledge-notes-reading');
  const outline = page.getByTestId('knowledge-notes-outline');
  const item = outline.getByRole('link', { name: '2.1 Managing underperformance' });
  await item.click();
  await expect(page.getByRole('heading', { name: '2.1 Managing underperformance' })).toBeFocused();
  await expect(item).toHaveAttribute('aria-current', 'location');
  await expect(page.getByRole('button', { name: 'Source 2', exact: true })).toHaveCount(2);
  await expect.poll(() => reading.evaluate((element) => element.scrollTop)).toBeGreaterThan(300);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page).toHaveURL(/#section-.*-heading-1$/);
  await reading.evaluate((element) => { element.scrollTop = 0; });
  await expect(outline.getByRole('link', { name: '1. Professional introduction', exact: true })).toHaveAttribute('aria-current', 'location');
  const readingBox = await page.locator('.knowledge-notes-document').boundingBox();
  const railBox = await outline.boundingBox();
  expect(railBox && readingBox && railBox.x >= readingBox.x + readingBox.width).toBe(true);

});

test('narrow Notes opens Contents on the metadata line and closes it after navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.goto('/knowledge-notes-fixture?clean=1&document=interview');
  await expect(page.getByTestId('knowledge-notes-outline')).toBeHidden();
  const contents = page.getByRole('button', { name: 'Contents', exact: true });
  const document = page.locator('.knowledge-notes-document');
  const before = await document.boundingBox();
  await contents.click();
  const popover = page.getByRole('navigation', { name: 'Contents', exact: true });
  await expect(popover).toBeVisible();
  expect(await document.boundingBox()).toEqual(before);
  await popover.getByRole('link', { name: '2.1 Managing underperformance' }).click();
  await expect(popover).toHaveCount(0);
  await expect(contents).toHaveAttribute('aria-expanded', 'false');
  await expect(page).toHaveURL(/#section-.*-heading-1$/);
  await expect.poll(() => page.getByTestId('knowledge-notes-reading').evaluate((element) => element.scrollTop)).toBeGreaterThan(300);
});

test('short Notes centers a single section and shows one update action', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.goto('/knowledge-notes-fixture?clean=1&short=1');
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Contents', exact: true })).toHaveCount(0);
  await expect(page.getByText('New material available', { exact: true })).toHaveCount(1);
  await expect(page.getByTestId('knowledge-notes-refresh')).toHaveText('Update notes');
  await expect(page.locator('.knowledge-notes-layout')).toHaveAttribute('data-has-outline', 'false');
  const frame = await page.getByTestId('knowledge-notes-reading').boundingBox();
  const document = await page.locator('.knowledge-notes-document').boundingBox();
  expect(frame && document && Math.abs(frame.x + frame.width / 2 - document.x - document.width / 2)).toBeLessThan(3);
  expect(document?.width).toBeLessThanOrEqual(780);
});
