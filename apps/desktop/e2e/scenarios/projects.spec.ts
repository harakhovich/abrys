import { expect, test, type Page } from '@playwright/test';
import { AbrysApp, openMessageSources } from '../pages/abrys';

async function createProject(page: Page, name: string) {
  await page.getByTestId('new-project').click();
  await page.getByTestId('project-name').fill(name);
  await expect(page.getByTestId('project-icon')).toHaveCount(0);
  await expect(page.getByTestId('new-project-instructions')).toHaveCount(0);
  await page.getByTestId('project-submit').click();
  await expect(page.getByTestId('project-page').getByRole('heading', { level: 1 })).toHaveText(name);
}

const notes = { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Groups\n\nA group is a set with an associative operation, identity, and inverses.') };

test('create a project, add documents, and start a chat with the first question', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await createProject(page, 'Algebra');
  await expect(page.getByTestId('project-chat-row')).toHaveCount(0);
  await expect(page.getByTestId('material-row')).toHaveCount(0);
  await page.getByTestId('project-tab-chats').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('project-tab-materials')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('material-url')).toHaveCount(0);
  await expect(page.getByTestId('save-note')).toHaveCount(0);
  await page.getByTestId('material-file').setInputFiles([notes, { name: 'summary.txt', mimeType: 'text/plain', buffer: Buffer.from('Groups preserve products under a homomorphism.') }]);
  await expect(page.getByTestId('material-status')).toHaveText(['Ready', 'Ready']);
  await page.getByTestId('material-row').getByRole('link', { name: 'Groups', exact: true }).click();
  await expect(page.locator('.book-prose').getByRole('heading', { name: 'Groups', exact: true })).toBeVisible();
  await page.getByTestId('project-link').click();
  await page.getByTestId('project-tab-materials').click();
  await page.getByTestId('material-file').setInputFiles(notes);
  await expect(page.getByTestId('material-row')).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('project-materials.png') });
  await page.getByTestId('project-tab-chats').click();
  await expect(page.getByTestId('material-row')).toHaveCount(0);
  const materialsUrl = new URL(page.url());
  materialsUrl.searchParams.set('materials', 'true');
  await page.goto(materialsUrl.href);
  await expect(page.getByTestId('project-tab-materials')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('material-row')).toHaveCount(2);
  await page.getByTestId('composer').fill('What is a group?');
  await page.getByTestId('project-chat').click();
  await expect(page.getByTestId('project-toggle').filter({ hasText: 'Algebra' })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('user-message').locator('.reading')).toHaveText('What is a group?');
  await expect(app.chat.assistants).toContainText('Echo:');
  await openMessageSources(page);
  await expect(page.getByTestId('citation').first()).toBeVisible();
  await page.getByTestId('project-link').click();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(1);
  await expect(page.getByTestId('project-chat-row')).toContainText('What is a group?');
  await page.screenshot({ path: testInfo.outputPath('project-chats.png') });
});

test('move a chat from its sidebar menu without losing its messages', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Existing conversation');
  await expect(app.chat.assistants).toContainText('Echo:');
  await createProject(page, 'Geometry');
  await expect(page.getByTestId('project-add-chat')).toHaveCount(0);
  await page.getByTestId('sidebar').getByTestId('chat-actions').selectOption('move');
  await page.getByTestId('move-chat-selection').selectOption({ label: 'Geometry' });
  await page.getByTestId('move-chat-submit').click();
  const list = page.getByTestId('project-chat-list');
  await expect(page.getByTestId('project-chat-row')).toHaveCount(1);
  await list.getByTestId('chat-link').click();
  await expect(page.getByTestId('user-message').locator('.reading')).toHaveText('Existing conversation');
  await expect(app.chat.assistants).toContainText('Echo: Existing conversation');
  await expect(page.locator('.sidebar-project').getByTestId('chat-link')).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('project-link').click();
  await list.getByTestId('chat-actions').selectOption('move');
  await page.getByTestId('move-chat-selection').selectOption('');
  await page.getByTestId('move-chat-submit').click();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(0);
  await page.getByTestId('sidebar').getByTestId('chat-link').click();
  await expect(page.locator('.sidebar-project').getByTestId('chat-link')).toHaveCount(0);
  await expect(page.getByTestId('user-message').locator('.reading')).toHaveText('Existing conversation');
  await page.reload();
  await expect(page.locator('.sidebar-project').getByTestId('chat-link')).toHaveCount(0);
  await expect(app.chat.assistants).toContainText('Existing conversation');
});

test('rename and delete a project with confirmation while keeping outside chats', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Keep this outside chat');
  await expect(app.chat.assistants).toContainText('Echo:');
  await createProject(page, 'Old project');
  const actions = page.getByTestId('project-actions');
  await actions.selectOption('rename');
  await expect(page.getByRole('dialog', { name: 'Rename project' })).toBeVisible();
  await expect(page.getByTestId('project-name')).toHaveValue('Old project');
  await page.getByTestId('project-name').fill('Renamed project');
  await page.getByTestId('project-submit').click();
  await expect(page.getByTestId('project-page').getByRole('heading', { level: 1 })).toHaveText('Renamed project');
  await expect(page.getByTestId('project-toggle')).toHaveText('Renamed project');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Renamed project' })).toBeVisible();
  await page.getByTestId('project-chat').click();
  await app.chat.ask('This belongs to the project');
  await expect(app.chat.assistants).toContainText('Echo:');
  await page.getByTestId('project-link').click();
  await page.getByTestId('project-tab-materials').click();
  await page.getByTestId('material-file').setInputFiles(notes);
  await expect(page.getByTestId('material-status')).toHaveText('Ready');
  await actions.selectOption('delete');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByTestId('project-link')).toHaveCount(1);
  await actions.selectOption('delete');
  await page.getByTestId('confirm-delete-project').click();
  await expect(page.getByTestId('project-link')).toHaveCount(0);
  await expect(page.getByTestId('sidebar').getByTestId('chat-link')).toHaveCount(1);
  await expect(page.getByTestId('user-message').locator('.reading')).toHaveText('Keep this outside chat');
});

test('document errors are recoverable and images show their text recognition status', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await createProject(page, 'Documents');
  await page.getByTestId('project-tab-materials').click();
  await page.getByTestId('material-file').setInputFiles({ name: 'unsupported.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('unsupported') });
  await expect(page.getByRole('alert')).toContainText('unsupported.docx');
  await expect(page.getByTestId('material-row')).toHaveCount(0);
  await page.getByTestId('material-file').setInputFiles({ name: 'scan.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71]) });
  await expect(page.getByTestId('material-status')).toHaveText('Text recognition needed');
  await expect(page.getByRole('alert')).toHaveCount(0);
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['A note added by dropping a file.'], 'dropped.txt', { type: 'text/plain' }));
    return data;
  });
  await page.locator('.material-dropzone').dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
  await expect(page.getByTestId('material-status')).toHaveText(['Text recognition needed', 'Ready']);
});

test('a first message started from a project can be stopped in its new chat', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await createProject(page, 'Practice');
  await page.getByTestId('composer').fill('[[slow]] one two three four five six seven eight nine ten');
  await page.getByTestId('project-chat').click();
  await expect(app.chat.stop).toBeVisible();
  await app.chat.stop.click();
  await expect(page.getByTestId('stopped')).toBeVisible();
});
