import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('Given the app shell, when the learner opens settings, then the theme applies from Appearance', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await expect(page.getByTestId('open-settings')).toHaveCount(0);
  await page.getByTestId('profile-menu-trigger').click();
  await expect(page.getByTestId('theme-toggle')).toHaveCount(0);
  await page.getByTestId('open-settings').click();
  await expect(page.getByTestId('settings')).toBeVisible();
  await page.getByTestId('tab-appearance').click();
  await app.settings.theme.selectOption('dark');
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
});
