import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('Given the mock tutor, when the model returns 429, then the chat shows a rate-limit error', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('[[429]] please wait');
  await expect(page.getByTestId('message-error')).toContainText('busy');
});

test('Given the mock tutor, when the model hits the content filter, then the chat shows the filter message', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('[[content_filter]] blocked topic');
  await expect(page.getByTestId('message-error')).toContainText('content filter');
});

