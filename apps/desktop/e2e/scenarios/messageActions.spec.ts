import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

for (const width of [1280, 375]) {
  test(`message deletion lives in the action menu in both chats at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const app = new AbrysApp(page);
    await app.startPractice();
    await app.chat.ask('Keep this main question');
    await expect(app.chat.stop).toHaveCount(0);
    const mainUser = page.getByTestId('user-message');
    const mainReply = app.chat.assistants.last();
    await expect(mainReply.getByTestId('copy-message')).toBeVisible();
    for (const message of [mainUser, mainReply]) {
      await expect(message.getByRole('button', { name: 'Pin in context' })).toHaveCount(0);
      await expect(message.getByTestId('toggle-context')).toHaveCount(0);
      await expect(message.getByRole('button', { name: 'Delete message' })).toHaveCount(0);
      await expect(message.getByRole('combobox', { name: 'Message actions' }).locator('option[value="delete"]')).toHaveText('Delete message');
    }
    await app.chat.openLastReply();
    await app.threads.ask('Only this side question will be deleted');
    const sideUser = app.threads.panel.locator('.msg.user');
    const sideReplies = app.threads.panel.locator('.msg.assistant');
    const sideReplyCount = await sideReplies.count();
    for (const message of [sideUser, sideReplies.last()]) {
      await expect(message.getByRole('button', { name: 'Pin in context' })).toHaveCount(0);
      await expect(message.getByTestId('toggle-context')).toHaveCount(0);
      await expect(message.getByRole('button', { name: 'Delete message' })).toHaveCount(0);
      const menu = message.getByRole('combobox', { name: 'Message actions' });
      await expect(menu.locator('option[value="delete"]')).toHaveText('Delete message');
      await expect(menu.locator('option[value="branch"]')).toHaveCount(0);
    }
    await sideUser.getByRole('combobox', { name: 'Message actions' }).selectOption('delete');
    await expect(sideUser).toHaveCount(0);
    await expect(sideReplies).toHaveCount(sideReplyCount);
    await expect(mainUser).toContainText('Keep this main question');
    await expect(app.chat.assistants).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath(`message-actions-${width}.png`) });
    await app.threads.closePanel.click();
    await mainReply.getByRole('combobox', { name: 'Message actions' }).selectOption('delete');
    await expect(app.chat.assistants).toHaveCount(0);
    await expect(mainUser).toContainText('Keep this main question');
    await page.reload();
    await expect(app.chat.assistants).toHaveCount(0);
    await expect(page.getByTestId('user-message')).toContainText('Keep this main question');
  });
}

test('the delete menu item is disabled until generation stops', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Existing reply');
  await expect(app.chat.stop).toHaveCount(0);
  const id = await app.chat.assistants.first().getAttribute('data-message-id');
  const reply = page.locator(`[data-message-id="${id}"]`);
  await app.chat.ask('[[wait]] Second request');
  await expect(app.chat.stop).toBeVisible();
  await expect(reply.getByRole('combobox', { name: 'Message actions' }).locator('option[value="delete"]')).toBeDisabled();
  await app.chat.stop.click();
  await expect(app.chat.stop).toHaveCount(0);
  await expect(reply.getByRole('combobox', { name: 'Message actions' }).locator('option[value="delete"]')).toBeEnabled();
  await reply.getByRole('combobox', { name: 'Message actions' }).selectOption('delete');
  await expect(reply).toHaveCount(0);
  await expect(page.getByTestId('user-message')).toHaveCount(2);
});
