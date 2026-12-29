import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('fixture knowledge notes show outline, freshness, refresh failure, then success', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.goto('/knowledge-notes-fixture');
  await expect(page.getByTestId('knowledge-notes-fixture-page')).toBeVisible();
  await expect(page.getByTestId('knowledge-notes-freshness')).toHaveText('Needs refresh: 1 section');
  await expect(page.getByTestId('knowledge-notes-outline-sec-incident-primary')).toBeVisible();
  await expect(page.getByTestId('knowledge-notes-section-sec-intervention')).toContainText('The manager waited too long');
  await expect(page.getByTestId('knowledge-notes')).toContainText('Revision 1');

  await page.getByTestId('knowledge-notes-fixture-refresh-outcome').selectOption('failure');
  await page.getByTestId('knowledge-notes-refresh').click();
  await expect(page.getByRole('alert')).toContainText('Refresh failed. The previous notes are still shown.');
  await expect(page.getByTestId('knowledge-notes-freshness')).toHaveText('Needs refresh: 1 section');
  await expect(page.getByTestId('knowledge-notes')).toContainText('The tenure was corrected to about nine months.');
  await expect(page.getByTestId('knowledge-notes')).not.toContainText('Weekly check-ins were agreed');

  await page.getByTestId('knowledge-notes-fixture-refresh-outcome').selectOption('success');
  await page.getByTestId('knowledge-notes-refresh').click();
  await expect(page.getByTestId('knowledge-notes-freshness')).toHaveText('Up to date');
  await expect(page.getByTestId('knowledge-notes')).toContainText('Weekly check-ins were agreed after the incident.');
  await expect(page.getByTestId('knowledge-notes')).toContainText('Revision 2');
});

test('fixture card notes open a source and return to the same section and scroll position', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.goto('/knowledge-notes-fixture');
  await page.getByTestId('knowledge-notes-fixture-scope').selectOption('card:performance');
  await expect(page.getByRole('heading', { name: 'Notes: Performance review' })).toBeVisible();
  await expect(page.getByTestId('knowledge-notes-section-sec-performance-detail')).toContainText('const tenureMonths = 9;');
  await expect(page.getByTestId('knowledge-notes-section-sec-performance-detail').locator('[data-testid="katex"]')).toHaveCount(1);

  await page.getByTestId('knowledge-notes-outline-sec-performance-context').click();
  await expect(page.getByTestId('knowledge-notes-section-sec-performance-context')).toBeFocused();

  await page.getByTestId('knowledge-notes-reading').evaluate((element) => {
    element.scrollTop = 60;
  });
  // Click without scrolling into view, so the saved scroll offset stays 60.
  await page
    .getByTestId('knowledge-notes-section-sec-performance-context')
    .getByRole('link', { name: 'Intervention' })
    .evaluate((element) => element.click());
  await expect(page.getByTestId('knowledge-notes-fixture-source-page')).toBeVisible();
  await expect(page.getByTestId('knowledge-notes-fixture-source-text')).toContainText('I waited too long to intervene');
  await expect(page.getByTestId('knowledge-notes-fixture-source-location')).toContainText('/chats/$chatId chat-c thread-c message-c-1');
  await expect(page.getByTestId('knowledge-notes-fixture-return-state')).toContainText('sec-performance-context');
  await expect(page.getByTestId('knowledge-notes-fixture-return-state')).toContainText('60');

  await page.getByTestId('knowledge-notes-fixture-return').click();
  await expect(page.getByTestId('knowledge-notes-section-sec-performance-context')).toBeFocused();
  await expect(
    page.getByTestId('knowledge-notes-reading').evaluate((element) => element.scrollTop),
  ).resolves.toBe(60);
});
