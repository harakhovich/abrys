import { expect, test, type Page } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

async function storedConversations(page: Page) {
  return page.evaluate(async () => {
    const modulePath = '/src/app.ts';
    const { ctx } = await import(modulePath) as typeof import('../../src/app');
    const [row] = await ctx.db.select<{ chats: number; threads: number }>(
      "SELECT (SELECT COUNT(*) FROM chats) AS chats, (SELECT COUNT(*) FROM threads WHERE kind = 'main') AS threads",
    );
    return row;
  });
}

test('empty and abandoned drafts never allocate chats or main threads, including after reload', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  expect(await storedConversations(page)).toEqual({ chats: 0, threads: 0 });
  await app.chat.composer.fill('Unsent text');
  await app.chat.newChat.click();
  await expect(app.chat.composer).toHaveValue('');
  await app.chat.send.click();
  await app.chat.newChat.click();
  await page.reload();
  await expect(app.chat.composer).toBeVisible();
  await expect(page.getByTestId('chat-link')).toHaveCount(0);
  expect(await storedConversations(page)).toEqual({ chats: 0, threads: 0 });
  await page.goto('/');
  await expect(app.chat.composer).toBeVisible();
  expect(await storedConversations(page)).toEqual({ chats: 0, threads: 0 });
  await app.chat.ask('First saved message');
  await expect(page.getByTestId('user-message').locator('.reading')).toHaveText('First saved message');
  await expect(app.chat.stop).toHaveCount(0);
  expect(await storedConversations(page)).toEqual({ chats: 1, threads: 1 });
  await page.reload();
  await expect(page.getByTestId('user-message').locator('.reading')).toHaveText('First saved message');
  expect(await storedConversations(page)).toEqual({ chats: 1, threads: 1 });
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('chat-actions').selectOption('delete');
  await expect(app.chat.composer).toBeVisible();
  await expect(page.getByTestId('chat-link')).toHaveCount(0);
  expect(await storedConversations(page)).toEqual({ chats: 0, threads: 0 });
});

test('empty project conversations stay temporary and the first send preserves project context', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.createProject('Algebra');
  await expect(page.getByTestId('project-toggle').filter({ hasText: 'Algebra' })).toHaveAttribute('aria-expanded', 'true');
  expect(await storedConversations(page)).toEqual({ chats: 0, threads: 0 });
  await page.getByTestId('project-chat').click();
  await expect(page.getByTestId('project-toggle').filter({ hasText: 'Algebra' })).toHaveAttribute('aria-expanded', 'true');
  await page.reload();
  await expect(page.getByTestId('project-toggle').filter({ hasText: 'Algebra' })).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('project-link').click();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(0);
  expect(await storedConversations(page)).toEqual({ chats: 0, threads: 0 });
  await page.getByTestId('project-chat').click();
  await app.chat.ask('Saved in Algebra');
  await expect(page.getByTestId('user-message').locator('.reading')).toHaveText('Saved in Algebra');
  await expect(app.chat.stop).toHaveCount(0);
  await expect(page.getByTestId('project-toggle').filter({ hasText: 'Algebra' })).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('project-link').click();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(1);
  expect(await storedConversations(page)).toEqual({ chats: 1, threads: 1 });
});

test('rapid submit and repeated Enter during a slow answer do not send a second message', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.composer.fill('[[slow]] first answer one two three four five six seven eight nine ten');
  await app.chat.composer.evaluate((input) => {
    const form = input.closest('form')!;
    form.requestSubmit();
    form.requestSubmit();
  });
  await expect(app.chat.stop).toBeVisible();
  await expect(page.getByTestId('user-message')).toHaveCount(1);
  await app.chat.composer.fill('Wait until the first answer finishes');
  await app.chat.composer.press('Enter');
  await app.chat.composer.press('Enter');
  await expect(page.getByTestId('user-message')).toHaveCount(1);
  await expect(app.chat.composer).toHaveValue('Wait until the first answer finishes');
  await app.chat.newChat.click();
  await page.getByTestId('chat-link').click();
  await expect(app.chat.stop).toBeVisible();
  await app.chat.composer.fill('After stopping');
  await app.chat.composer.press('Enter');
  await expect(page.getByTestId('user-message')).toHaveCount(1);
  await app.chat.stop.click();
  await expect(app.chat.stop).toHaveCount(0);
  await app.chat.composer.press('Enter');
  await expect(page.getByTestId('user-message')).toHaveCount(2);
  await expect(app.chat.assistants.last()).toContainText('After stopping');
  expect(await storedConversations(page)).toEqual({ chats: 1, threads: 1 });
});
