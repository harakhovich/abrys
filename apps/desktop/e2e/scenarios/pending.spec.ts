import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('waiting is visible before the first token and becomes the answer without following its text', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('[[wait]] ' + Array.from({ length: 16 }, (_, i) => `Paragraph ${i + 1}: explain the next step.`).join('\n\n'));
  const pending = page.getByTestId('response-pending');
  await expect(pending).toHaveCount(1);
  await expect(pending).toHaveText('Preparing a response…');
  await expect(pending).toHaveAttribute('role', 'status');
  const transcript = page.getByTestId('transcript');
  await expect.poll(async () => {
    const indicator = await pending.boundingBox();
    const viewport = await transcript.boundingBox();
    return indicator!.y + indicator!.height - viewport!.y - viewport!.height;
  }).toBeLessThan(0);
  await page.screenshot({ path: testInfo.outputPath('waiting-desktop.png') });
  expect(await pending.locator('i').first().evaluate((element) => getComputedStyle(element).animationName)).toBe('none');
  await expect(app.chat.assistants.last().locator('.reading')).toContainText('Echo:');
  await expect(pending).toHaveCount(0);
  await app.chat.stop.click();
  await expect(app.chat.stop).toHaveCount(0);
});

test('stop removes the waiting state before any response text and allows the next question', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('[[wait]] First response');
  await expect(page.getByTestId('response-pending')).toHaveText('Preparing a response…');
  await page.screenshot({ path: testInfo.outputPath('waiting-mobile.png') });
  await app.chat.stop.click();
  await expect(page.getByTestId('response-pending')).toHaveCount(0);
  await expect(page.getByTestId('stopped')).toBeVisible();
  await app.chat.ask('Next question');
  await expect(app.chat.assistants.last()).toContainText('Echo: Next question');
  await expect(app.chat.stop).toHaveCount(0);
  await expect(page.getByTestId('response-pending')).toHaveCount(0);
});

test('a provider error replaces waiting and does not leave a stuck indicator', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('[[wait]] [[429]]');
  await expect(page.getByTestId('response-pending')).toHaveText('Preparing a response…');
  await expect(page.getByTestId('message-error')).toContainText('busy');
  await expect(page.getByTestId('response-pending')).toHaveCount(0);
  await expect(app.chat.stop).toHaveCount(0);
});

test('waiting survives leaving the conversation and returning before the first token', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('[[wait]] Waiting in this chat');
  await expect(page.getByTestId('response-pending')).toBeVisible();
  await app.chat.newChat.click();
  await expect(page.getByTestId('response-pending')).toHaveCount(0);
  await page.getByTestId('chat-link').click();
  await expect(page.getByTestId('response-pending')).toHaveText('Preparing a response…');
  await app.chat.stop.click();
  await expect(page.getByTestId('response-pending')).toHaveCount(0);
});

test('a new side thread shows waiting and replaces it with its first reply', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Anchor');
  await app.chat.openLastReply();
  await app.threads.composer.fill('[[wait]] Side question');
  await app.threads.send.click();
  const pending = app.threads.panel.getByTestId('response-pending');
  await expect(pending).toHaveCount(1);
  await expect(pending).toHaveText('Preparing a response…');
  await page.screenshot({ path: testInfo.outputPath('waiting-thread.png') });
  await expect(app.threads.panel.locator('.msg.assistant .reading')).toContainText('Echo:');
  await expect(pending).toHaveCount(0);
  await expect(page.getByTestId('thread-stop')).toHaveCount(0);
});
