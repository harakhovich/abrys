import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('chat token count excludes drafts and other threads, and survives reopening history', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  const count = page.getByTestId('chat-token-count');
  await expect(count).toHaveText('Chat tokens: ≈ 0');
  await app.chat.composer.fill('This has not been sent');
  await expect(count).toHaveAttribute('data-tokens', '0');
  await app.chat.ask('Explain a group and give an example');
  await expect(app.chat.stop).toHaveCount(0);
  const saved = Number(await count.getAttribute('data-tokens'));
  expect(saved).toBeGreaterThan(0);
  await expect(page.getByTestId('context-meter')).toHaveCount(0);
  await page.reload();
  await expect(count).toHaveAttribute('data-tokens', String(saved));
  await app.chat.newChat.click();
  await expect(count).toHaveAttribute('data-tokens', '0');
  await page.getByTestId('chat-link').click();
  await expect(count).toHaveAttribute('data-tokens', String(saved));
  await app.chat.openLastReply();
  await app.threads.ask('A separate side discussion');
  await expect(count).toHaveAttribute('data-tokens', String(saved));
  await app.threads.closePanel.click();
  await page.screenshot({ path: testInfo.outputPath('chat-tokens-desktop.png') });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(async () => { const box = await page.locator('.sidebar').boundingBox(); return box!.x + box!.width; }).toBeLessThanOrEqual(0);
  await expect(count).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('chat-tokens-mobile.png') });
});

test('token count grows with streamed text and matches the stopped history after reload', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('[[slow]] one two three four five six seven eight nine ten eleven twelve thirteen fourteen');
  const count = page.getByTestId('chat-token-count');
  await expect(app.chat.assistants.last().locator('.reading')).toContainText('Echo:');
  const first = Number(await count.getAttribute('data-tokens'));
  await expect.poll(async () => Number(await count.getAttribute('data-tokens'))).toBeGreaterThan(first + 2);
  await expect(app.chat.stop).toBeVisible();
  await app.chat.stop.click();
  await expect(app.chat.stop).toHaveCount(0);
  const stopped = await count.getAttribute('data-tokens');
  await page.reload();
  await expect(count).toHaveAttribute('data-tokens', stopped!);
});

test('editing and regenerating count the selected history instead of accumulating old versions', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('A longer question about groups and homomorphisms that will be replaced by a short question.');
  await expect(app.chat.stop).toHaveCount(0);
  const count = page.getByTestId('chat-token-count');
  const original = Number(await count.getAttribute('data-tokens'));
  await page.getByTestId('edit-message').click();
  await page.getByTestId('edit-composer').fill('Hi');
  await page.getByTestId('edit-save').click();
  await expect(page.getByTestId('user-message').locator('.reading')).toHaveText('Hi');
  await expect(app.chat.stop).toHaveCount(0);
  const edited = Number(await count.getAttribute('data-tokens'));
  expect(edited).toBeLessThan(original);
  await page.getByTestId('regenerate').click();
  await expect(page.getByTestId('version-label')).toContainText('2 / 2');
  await expect(app.chat.stop).toHaveCount(0);
  await expect(count).toHaveAttribute('data-tokens', String(edited));
  await page.reload();
  await expect(count).toHaveAttribute('data-tokens', String(edited));
});
