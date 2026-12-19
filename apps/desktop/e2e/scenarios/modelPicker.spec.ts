import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('chat picker shows short model names and preserves model selection', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  const picker = page.getByTestId('model-picker');
  const options = picker.locator('option');
  await expect(picker).toHaveCount(0);

  await app.settings.open();
  for (const model of ['zai-org/glm-5.3', 'beta']) {
    await page.getByTestId('add-model').click();
    await app.settings.endpoint.fill('https://example.org/v1');
    await app.settings.deployment.fill(model);
    await app.settings.save.click();
    await expect(app.settings.endpoint).toHaveCount(0);
  }
  await app.settings.backToChat();
  await expect(options).toHaveText(['beta', 'glm-5.3']);
  await expect(picker.locator('option:checked')).toHaveText('glm-5.3');
  await expect(picker).toHaveValue(/::zai-org\/glm-5\.3$/);
  await expect(picker).toHaveAttribute('title', 'glm-5.3');
  await expect(page.getByTestId('model-source')).toHaveText('Default model');

  await picker.selectOption({ label: 'beta' });
  await expect(page.getByTestId('model-source')).toHaveText('Chat override');
  await app.chat.ask('Remember the selected model');
  await expect(app.chat.stop).toHaveCount(0);
  await page.reload();
  await expect(options).toHaveText(['beta', 'glm-5.3']);
  await expect(picker.locator('option:checked')).toHaveText('beta');

  await app.settings.open();
  await page.getByTestId('provider-row').filter({ hasText: 'beta' }).getByTestId('model-default-radio').check();
  await expect(app.settings.savedRole).toHaveText('beta');
  await app.settings.backToChat();
  await expect(options).toHaveText(['beta', 'glm-5.3']);
  await expect(picker.locator('option:checked')).toHaveText('beta');
  await picker.selectOption({ label: 'glm-5.3' });
  await expect(picker.locator('option:checked')).toHaveText('glm-5.3');
  await picker.selectOption({ label: 'beta' });
  await expect(picker.locator('option:checked')).toHaveText('beta');
  await page.reload();
  await expect(options).toHaveText(['beta', 'glm-5.3']);
  await expect(picker.locator('option:checked')).toHaveText('beta');
  await picker.selectOption({ label: 'glm-5.3' });
  await app.chat.openLastReply();
  const threadPicker = page.getByTestId('thread-model-picker');
  await expect(threadPicker.locator('option:checked')).toHaveText('glm-5.3');
  await expect(threadPicker).toHaveValue(/::zai-org\/glm-5\.3$/);
});
