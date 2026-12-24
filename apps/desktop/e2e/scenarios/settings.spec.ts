import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('Given the Azure form, when the endpoint is not a URL, then validation fails and nothing is saved', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.settings.open();
  await page.getByTestId('add-model').click();
  await app.settings.endpoint.fill('not a url');
  await app.settings.deployment.fill('gpt-chat');
  await app.settings.save.click();
  await expect(app.settings.endpoint).toHaveAttribute('aria-invalid', 'true');
  await expect(app.settings.endpoint).toBeFocused();
  await expect(app.settings.endpoint).toHaveAccessibleDescription('Check the API endpoint and model name');
  await expect(app.settings.savedRole).toHaveText('—');
});

test('Given a valid Azure endpoint in practice mode, when the learner saves the model, then the check succeeds', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.settings.open();
  await page.getByTestId('add-model').click();
  await app.settings.endpoint.fill('https://demo.openai.azure.com');
  await app.settings.deployment.fill('gpt-chat');
  await page.getByTestId('provider-key').fill('test-only-key');
  await page.getByTestId('provider-vision').click();
  await expect(page.getByTestId('provider-vision')).toBeChecked();
  await app.settings.save.click();
  await expect(app.settings.message).toHaveText('Connection looks good');
});

test('Given an endpoint marked as failing, when the learner saves the model, then the check fails without leaving the form', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.settings.open();
  await page.getByTestId('add-model').click();
  await app.settings.endpoint.fill('https://fail.openai.azure.com');
  await app.settings.deployment.fill('gpt-chat');
  await page.getByTestId('provider-key').fill('test-only-key');
  await app.settings.save.click();
  // The failing endpoint returns an authentication error, so the message
  // identifies the key field and focus returns to it.
  const key = page.getByTestId('provider-key');
  await expect(key).toHaveAttribute('aria-invalid', 'true');
  await expect(key).toBeFocused();
  await key.press('Enter');
  await expect(key).toBeEnabled();
  await expect(key).toBeFocused();
  await expect(page.locator('.ui-field-error')).toContainText('The API key was not accepted');
  await expect(app.settings.endpoint).toBeVisible();
  await expect(app.settings.providers).toHaveCount(0);
});

test('Given an API URL, when the first compatible model is saved, then it becomes the chat default', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.settings.open();
  await page.getByTestId('add-model').click();
  await app.settings.endpoint.fill('http://127.0.0.1:11434/v1');
  await app.settings.deployment.fill('llama');
  await app.settings.save.click();
  await expect(page.getByTestId('provider-row')).toContainText('llama');
  await expect(page.getByTestId('models-empty')).toHaveCount(0);
  await expect(page.getByTestId('add-model')).toBeFocused();
  await expect(app.settings.message).toHaveText('Connection looks good');
  await expect(app.settings.providers).toHaveAttribute('data-kind', 'openai_compatible');
  await expect(app.settings.savedRole).toContainText('llama');
});

test('Given a saved chat role, when the page is reloaded, then the role is still there', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.settings.open();
  await page.getByTestId('add-model').click();
  await app.settings.endpoint.fill('https://demo.openai.azure.com');
  await app.settings.deployment.fill('gpt-chat');
  await app.settings.save.click();
  await expect(app.settings.savedRole).toContainText('gpt-chat');
  await page.reload();
  await app.settings.open();
  await expect(app.settings.savedRole).toContainText('gpt-chat');
});
