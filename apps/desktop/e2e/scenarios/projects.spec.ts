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
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(0);
  await expect(page.getByTestId('material-row')).toHaveCount(0);
  await page.getByTestId('project-tab-chats').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('project-tab-materials')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('composer')).toHaveCount(0);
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
  await expect(page.getByTestId('composer')).toHaveCount(0);
  await page.getByTestId('project-tab-chats').click();
  await page.getByTestId('composer').fill('What is a group?');
  await page.getByTestId('project-tab-materials').click();
  await expect(page.getByTestId('composer')).toHaveCount(0);
  await page.getByTestId('project-tab-chats').click();
  await expect(page.getByTestId('composer')).toHaveValue('What is a group?');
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
  await actions.click();
  await page.getByRole('menuitem', { name: 'Rename project' }).click();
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
  await actions.click();
  await page.getByRole('menuitem', { name: 'Delete project' }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByTestId('project-link')).toHaveCount(1);
  await actions.click();
  await page.getByRole('menuitem', { name: 'Delete project' }).click();
  await page.getByTestId('confirm-delete-project').click();
  await expect(page.getByTestId('project-link')).toHaveCount(0);
  await expect(page.getByTestId('sidebar').getByTestId('chat-link')).toHaveCount(1);
  await expect(page.getByTestId('user-message').locator('.reading')).toHaveText('Keep this outside chat');
});

test('empty state uses a nav item and sidebar row actions rename and delete a project', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  const navIds = async () => page.locator('.sidebar-nav > button').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
  await expect.poll(async () => await navIds()).toEqual(['new-chat', 'new-project']);
  await expect(page.getByText('Projects', { exact: true })).toHaveCount(0);
  await createProject(page, 'Old project');
  await expect.poll(async () => await navIds()).toEqual(['new-chat']);
  await expect(page.getByText('Projects', { exact: true })).toHaveCount(1);
  const actions = page.getByTestId('project-row-actions');
  const opacity = () => actions.evaluate((el) => getComputedStyle(el).opacity);
  await expect.poll(async () => await opacity()).toBe('0');
  await page.getByTestId('project-toggle').hover();
  await expect.poll(async () => await opacity()).toBe('1');
  await expect.poll(async () => await page.locator('.sidebar-project-row').first().evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  await expect.poll(async () => await page.getByTestId('project-toggle').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  await actions.selectOption('rename');
  await expect(page.getByRole('dialog', { name: 'Rename project' })).toBeVisible();
  await page.getByTestId('project-name').fill('Renamed project');
  await page.getByTestId('project-submit').click();
  await expect(page.getByTestId('project-page').getByRole('heading', { level: 1 })).toHaveText('Renamed project');
  await expect(page.getByTestId('project-toggle')).toHaveText('Renamed project');
  await actions.selectOption('delete');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByTestId('project-toggle')).toHaveCount(1);
  await actions.selectOption('delete');
  await page.getByTestId('confirm-delete-project').click();
  await expect(page.getByTestId('project-toggle')).toHaveCount(0);
  await expect.poll(async () => await navIds()).toEqual(['new-chat', 'new-project']);
  await expect(page).not.toHaveURL(/\/projects\//);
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

test('create dialog restores focus to its trigger on Escape and Cancel', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  // Empty project list: the create action is a text button without an aria-label.
  const trigger = page.getByTestId('new-project');
  await expect(trigger).toBeVisible();
  await expect(trigger).not.toHaveAttribute('aria-label');
  // Keyboard activation, then Escape, returns focus to the empty-state trigger.
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  // Cancel returns focus to the empty-state trigger.
  await trigger.click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(trigger).toBeFocused();
  // Create a project so the list is populated. Focus lands on the heading.
  await trigger.click();
  await page.getByTestId('project-name').fill('Geometry');
  await page.getByTestId('project-submit').click();
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Geometry');
  await expect(heading).toBeFocused();
  // Populated list: the create action is an icon button with an accessible name.
  const icon = page.getByTestId('new-project');
  await expect(icon).toHaveAttribute('aria-label', 'New project');
  // Keyboard activation, then Escape, returns focus to the populated-state trigger.
  await icon.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(icon).toBeFocused();
  // Cancel returns focus to the populated-state trigger.
  await icon.click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(icon).toBeFocused();
});

test('project context starts empty and only saved changes survive reopening', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await createProject(page, 'Context project');
  const action = page.getByRole('button', { name: 'Project options' });
  const context = page.getByRole('menuitem', { name: 'Context…' });
  await action.focus();
  await page.keyboard.press('ArrowDown');
  await expect(context).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Memory…' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(action).toBeFocused();
  await action.click();
  await page.getByRole('heading', { name: 'Context project' }).click();
  await expect(context).toBeHidden();
  await expect(action).toBeFocused();
  const dialog = page.getByRole('dialog', { name: 'Project context' });
  const text = page.getByTestId('project-context-text');
  const enabled = page.getByTestId('project-context-enabled');

  await action.click();
  await context.click();
  await expect(dialog).toBeVisible();
  await expect(text).toHaveValue('');
  await expect(enabled).not.toBeChecked();
  await text.fill('Draft only');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(action).toBeFocused();

  await action.click();
  await context.click();
  await expect(text).toHaveValue('');
  await enabled.focus();
  await page.keyboard.press('Space');
  await expect(enabled).toBeChecked();
  await text.fill('E2E PROJECT GOAL');
  await page.getByTestId('project-context-save').click();
  await expect(dialog).toHaveCount(0);

  await action.click();
  await context.click();
  await expect(text).toHaveValue('E2E PROJECT GOAL');
  await expect(enabled).toBeChecked();
  await text.fill('Changed draft');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(action).toBeFocused();

  await action.click();
  await context.click();
  await expect(text).toHaveValue('E2E PROJECT GOAL');
  await expect(enabled).toBeChecked();
  await enabled.focus();
  await page.keyboard.press('Space');
  await expect(enabled).not.toBeChecked();
  await page.getByTestId('project-context-save').click();
  await expect(dialog).toHaveCount(0);

  await action.click();
  await context.click();
  await expect(text).toHaveValue('E2E PROJECT GOAL');
  await expect(enabled).not.toBeChecked();
  await text.clear();
  await page.getByTestId('project-context-save').click();
  await expect(dialog).toHaveCount(0);
  await action.click();
  await context.click();
  await expect(text).toHaveValue('');
  await expect(enabled).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(action).toBeFocused();
});

test('first create at narrow width focuses the project heading, not the sidebar', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.setViewportSize({ width: 375, height: 812 });
  // The sidebar is a closed overlay at narrow width. Open it.
  await expect(page.getByTestId('nav-toggle')).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('nav-toggle').click();
  await page.getByTestId('new-project').click();
  await page.getByTestId('project-name').fill('Geometry');
  await page.getByTestId('project-submit').click();
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Geometry');
  // Focus lands in the workspace heading. The sidebar overlay closed after create.
  await expect(heading).toBeFocused();
  await expect(page.getByTestId('nav-toggle')).toHaveAttribute('aria-expanded', 'false');
});

test('create action and focus handoff work in the dark theme', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.locator('html').evaluate((element) => { element.dataset.theme = 'dark'; });
  await page.getByTestId('new-project').click();
  await page.getByTestId('project-name').fill('Geometry');
  await page.getByTestId('project-submit').click();
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Geometry');
  await expect(heading).toBeFocused();
});

test('keyboard entry from the sidebar keeps focus on the project link', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await createProject(page, 'Algebra');
  await page.getByTestId('new-chat').click();
  await expect(page.getByTestId('composer')).toBeVisible();
  const link = page.getByTestId('project-link');
  await link.focus();
  await page.keyboard.press('Enter');
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Algebra');
  await expect(link).toBeFocused();
  await expect(heading).not.toBeFocused();
});

test('reload and history navigation do not focus the project heading', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await createProject(page, 'Algebra');
  const heading = page.getByRole('heading', { level: 1 });
  await page.reload();
  await expect(heading).toHaveText('Algebra');
  await expect(heading).not.toBeFocused();
  await page.getByTestId('new-chat').click();
  await expect(page.getByTestId('composer')).toBeVisible();
  await page.goBack();
  await expect(heading).toHaveText('Algebra');
  await expect(heading).not.toBeFocused();
  await page.goForward();
  await expect(page.getByTestId('composer')).toBeVisible();
  await page.goBack();
  await expect(heading).toHaveText('Algebra');
  await expect(heading).not.toBeFocused();
});

test('a second create from the populated list focuses the heading', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await createProject(page, 'First');
  await createProject(page, 'Second');
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Second');
  await expect(heading).toBeFocused();
});

function sidebarChatLink(page: Page, title: string) {
  return page.getByTestId('sidebar').getByTestId('chat-link').filter({ hasText: title });
}

function projectToggle(page: Page, title: string) {
  return page.getByTestId('project-toggle').filter({ hasText: title });
}

test('a successful sidebar move focuses the moved chat in the destination project', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Existing conversation');
  await expect(app.chat.assistants).toContainText('Echo:');
  await createProject(page, 'Geometry');
  const sidebarActions = page.getByTestId('sidebar').getByTestId('chat-actions');
  await sidebarActions.focus();
  await sidebarActions.selectOption('move');
  await page.getByTestId('move-chat-selection').selectOption({ label: 'Geometry' });
  await page.getByTestId('move-chat-submit').click();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(1);
  await expect(sidebarChatLink(page, 'Existing conversation')).toBeFocused();
});

test('a successful move from the project list focuses the moved chat outside projects', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Existing conversation');
  await expect(app.chat.assistants).toContainText('Echo:');
  await createProject(page, 'Geometry');
  const sidebarActions = page.getByTestId('sidebar').getByTestId('chat-actions');
  await sidebarActions.focus();
  await sidebarActions.selectOption('move');
  await page.getByTestId('move-chat-selection').selectOption({ label: 'Geometry' });
  await page.getByTestId('move-chat-submit').click();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(1);
  const listActions = page.getByTestId('project-chat-list').getByTestId('chat-actions');
  await listActions.focus();
  await listActions.selectOption('move');
  await page.getByTestId('move-chat-selection').selectOption('');
  await page.getByTestId('move-chat-submit').click();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(0);
  await expect(sidebarChatLink(page, 'Existing conversation')).toBeFocused();
});

test('a successful move to a collapsed project focuses the project row', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Existing conversation');
  await expect(app.chat.assistants).toContainText('Echo:');
  await createProject(page, 'Geometry');
  await page.getByTestId('new-chat').click();
  await expect(app.chat.composer).toBeVisible();
  await projectToggle(page, 'Geometry').click();
  await expect(projectToggle(page, 'Geometry')).toHaveAttribute('aria-expanded', 'false');
  const sidebarActions = page.getByTestId('sidebar').getByTestId('chat-actions');
  await sidebarActions.focus();
  await sidebarActions.selectOption('move');
  await page.getByTestId('move-chat-selection').selectOption({ label: 'Geometry' });
  await page.getByTestId('move-chat-submit').click();
  await expect(projectToggle(page, 'Geometry')).toHaveAttribute('aria-expanded', 'false');
  await expect(sidebarChatLink(page, 'Existing conversation')).toHaveCount(0);
  await expect(projectToggle(page, 'Geometry')).toBeFocused();
});

test('a successful move out of a project focuses the moved chat outside projects', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await createProject(page, 'Geometry');
  await page.getByTestId('composer').fill('Project conversation');
  await page.getByTestId('project-chat').click();
  await expect(app.chat.assistants).toContainText('Echo: Project conversation');
  await page.goBack();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(1);
  await expect(projectToggle(page, 'Geometry')).toHaveAttribute('aria-expanded', 'true');
  const sidebarActions = page.getByTestId('sidebar').getByTestId('chat-actions');
  await sidebarActions.focus();
  await sidebarActions.selectOption('move');
  await page.getByTestId('move-chat-selection').selectOption('');
  await page.getByTestId('move-chat-submit').click();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(0);
  await expect(sidebarChatLink(page, 'Project conversation')).toBeFocused();
});

test('a no-op move focuses the moved chat control', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Existing conversation');
  await expect(app.chat.assistants).toContainText('Echo:');
  await createProject(page, 'Geometry');
  const sidebarActions = page.getByTestId('sidebar').getByTestId('chat-actions');
  await sidebarActions.focus();
  await sidebarActions.selectOption('move');
  await page.getByTestId('move-chat-selection').selectOption({ label: 'Geometry' });
  await page.getByTestId('move-chat-submit').click();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(1);
  const listActions = page.getByTestId('project-chat-list').getByTestId('chat-actions');
  await listActions.focus();
  await listActions.selectOption('move');
  await page.getByTestId('move-chat-selection').selectOption({ label: 'Geometry' });
  await page.getByTestId('move-chat-submit').click();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(1);
  await expect(sidebarChatLink(page, 'Existing conversation')).toBeFocused();
});

test('move dialog Escape and Cancel restore focus to the opener', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Existing conversation');
  await expect(app.chat.assistants).toContainText('Echo:');
  const actions = page.getByTestId('sidebar').getByTestId('chat-actions');
  await actions.focus();
  await actions.selectOption('move');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(actions).toBeFocused();
  await actions.focus();
  await actions.selectOption('move');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(actions).toBeFocused();
});

test('a successful move with a collapsed sidebar focuses the sidebar toggle', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await createProject(page, 'Geometry');
  await page.getByTestId('composer').fill('Project conversation');
  await page.getByTestId('project-chat').click();
  await expect(app.chat.assistants).toContainText('Echo: Project conversation');
  await page.goBack();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(1);
  await page.getByTestId('nav-toggle').click();
  await expect(page.getByTestId('nav-toggle')).toHaveAttribute('aria-expanded', 'false');
  const listActions = page.getByTestId('project-chat-list').getByTestId('chat-actions');
  await listActions.focus();
  await listActions.selectOption('move');
  await page.getByTestId('move-chat-selection').selectOption('');
  await page.getByTestId('move-chat-submit').click();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(0);
  await expect(page.getByTestId('nav-toggle')).toBeFocused();
});

test('a successful move at narrow width focuses the moved chat in the sidebar overlay', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByTestId('nav-toggle')).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('nav-toggle').click();
  await page.getByTestId('new-project').click();
  await page.getByTestId('project-name').fill('Geometry');
  await page.getByTestId('project-submit').click();
  await expect(page.getByTestId('nav-toggle')).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('nav-toggle').click();
  await page.getByTestId('new-chat').click();
  await expect(app.chat.composer).toBeVisible();
  await app.chat.ask('Narrow conversation');
  await expect(app.chat.assistants).toContainText('Echo:');
  await page.getByTestId('nav-toggle').click();
  await expect(page.getByTestId('nav-toggle')).toHaveAttribute('aria-expanded', 'true');
  const sidebarActions = page.getByTestId('sidebar').getByTestId('chat-actions');
  await sidebarActions.focus();
  await sidebarActions.selectOption('move');
  await page.getByTestId('move-chat-selection').selectOption({ label: 'Geometry' });
  await page.getByTestId('move-chat-submit').click();
  await expect(sidebarChatLink(page, 'Narrow conversation')).toBeFocused();
});
