import { expect, test } from '@playwright/test';
import { AbrysApp, openMessageSources } from '../pages/abrys';

test('Given a saved model, when the learner picks it for this chat, then the choice survives a reload', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.settings.open();
  await page.getByTestId('add-model').click();
  await app.settings.endpoint.fill('https://demo.openai.azure.com');
  await app.settings.deployment.fill('gpt-chat');
  await app.settings.save.click();
  await expect(app.settings.savedRole).toContainText('gpt-chat');
  await app.settings.backToChat();
  await page.getByTestId('model-picker').selectOption({ label: 'gpt-chat' });
  await expect(page.getByTestId('model-source')).toContainText('Chat override');
  await expect(page.getByTestId('chat-link')).toHaveCount(0);
  await app.chat.ask('Keep the chosen model');
  await expect(app.chat.stop).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('model-picker').locator('option:checked')).toHaveText('gpt-chat');
});

test('Given no models, when Settings opens with the models tab, then Models is selected', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.goto('/settings?tab=models');
  await expect(page.getByTestId('tab-models')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('models-empty')).toBeVisible();
});

test('Given settings, when the learner opens each tab, then that section is shown', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.settings.open();
  await expect(page.getByTestId('models-empty')).toBeVisible();
  await page.getByTestId('tab-profile').click();
  await expect(page.getByTestId('profile-settings')).toBeVisible();
  await page.getByTestId('tab-search').click();
  await expect(page.getByTestId('web-search-settings')).toBeVisible();
  await page.getByTestId('tab-appearance').click();
  await expect(app.settings.theme).toBeVisible();
  await expect(app.settings.endpoint).toHaveCount(0);
  await page.getByTestId('tab-models').click();
  await expect(page.getByTestId('models-empty')).toBeVisible();
});

test('Given a user message, when the learner edits it, then the tutor answers the new wording', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('first wording');
  await expect(page.getByTestId('user-message')).toContainText('first wording');
  await page.getByTestId('edit-message').click();
  await page.getByTestId('edit-composer').fill('second wording');
  await page.getByTestId('edit-save').click();
  await expect(page.getByTestId('user-message')).toContainText('second wording');
  await expect(app.chat.assistants.last()).toContainText('second wording');
});

test('Given two chats, when the learner deletes one, then it leaves the sidebar', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('First conversation');
  await expect(app.chat.stop).toHaveCount(0);
  await app.chat.newChat.click();
  await app.chat.ask('Second conversation');
  await expect(app.chat.stop).toHaveCount(0);
  await expect(page.getByTestId('chat-link')).toHaveCount(2);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('chat-actions').first().selectOption('delete');
  await expect(page.getByTestId('chat-link')).toHaveCount(1);
});

test('Given the shell, when the learner presses question mark, then shortcuts are listed', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('?');
  await expect(page.getByTestId('shortcuts')).toContainText('Ctrl+N');
});

test('Given a project, when the learner uploads notes and asks, then the reply cites a source', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.createProject('Algebra');
  await page.getByTestId('project-tab-materials').click();
  await page.getByTestId('material-file').setInputFiles({
    name: 'notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Groups\n\nA group is a set with an associative operation.\n'),
  });
  await expect(page.getByTestId('material-status')).toHaveText('Ready');
  await page.getByTestId('project-chat').click();
  await app.chat.ask('What is a group?');
  await openMessageSources(page);
  await expect(page.getByTestId('citation').first()).toBeVisible();
});

test('Given a project model, when a new chat opens, then the picker shows the project override', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.createProject('Algebra');
  await app.settings.open();
  await page.getByTestId('add-model').click();
  await app.settings.endpoint.fill('https://demo.openai.azure.com');
  await app.settings.deployment.fill('gpt-chat');
  await app.settings.save.click();
  await expect(app.settings.endpoint).toHaveCount(0);
  await page.getByTestId('close-settings').click();
  await page.getByTestId('model-picker').selectOption({ label: 'gpt-chat' });
  await page.getByTestId('project-chat').click();
  await expect(page.getByTestId('model-source')).toContainText('Project override');
});

test('Given suggested memory, when the learner confirms it, then the next chat shows it', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.createProject('Algebra');
  await page.getByTestId('project-tab-memory').click();
  await expect(page.getByLabel('Find things to remember')).toHaveAttribute('data-testid', 'memory-source');
  await expect(page.getByTestId('extract-memory')).toBeDisabled();
  await page.getByTestId('memory-source').fill('Remember that I prefer examples.');
  await expect(page.getByTestId('extract-memory')).toBeEnabled();
  await page.getByTestId('extract-memory').click();
  await expect(page.getByTestId('memory-suggested')).toContainText('prefer examples');
  await page.getByTestId('confirm-memory').click();
  await expect(page.getByTestId('memory-active')).toContainText('prefer examples');
  await page.getByTestId('project-chat').click();
  await expect(page.getByTestId('active-memory')).toContainText('prefer examples');
});

test('Given a removed file, when the learner undoes, then the material comes back', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.createProject('Algebra');
  await page.getByTestId('project-tab-materials').click();
  await page.getByTestId('material-file').setInputFiles({
    name: 'notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('A short note about fields.'),
  });
  await expect(page.getByTestId('material-status')).toHaveText('Ready');
  await page.getByTestId('actions-menu').selectOption('delete');
  await expect(page.getByTestId('material-row')).toHaveCount(0);
  await page.getByTestId('undo-delete').click();
  await expect(page.getByTestId('material-status')).toHaveText('Ready');
});

test('Given the knowledge map, when concepts are extracted, then an unverified concept can be confirmed', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.getByTestId('open-map').click();
  await expect(page.getByTestId('concept-node').filter({ hasText: 'Group' })).toBeVisible();
  await page.getByTestId('extract-concepts').click();
  const node = page.getByTestId('concept-node').filter({ hasText: 'Homomorphism' });
  await expect(node).toHaveAttribute('data-verification', 'unverified');
  await node.getByTestId('confirm-concept').click();
  await expect(node).toHaveAttribute('data-verification', 'verified');
  await page.getByTestId('extract-bad').click();
  await expect(page.getByTestId('map-skipped')).toBeVisible();
});
