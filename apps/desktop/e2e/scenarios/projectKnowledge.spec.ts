import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

async function enableKnowledge(app: AbrysApp) {
  await app.settings.open('profile');
  const map = app.page.getByTestId('profile-knowledge-map');
  await map.click();
  await expect(map).toBeChecked();
  const notes = app.page.getByTestId('profile-knowledge-notes');
  await notes.click();
  await expect(notes).toBeChecked();
  await expect(notes).toBeEnabled();
  await app.settings.backToChat();
}

test('build a project map and publish notes from a saved conversation', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await enableKnowledge(app);
  await page.getByTestId('new-project').click();
  await page.getByTestId('project-name').fill('Interview');
  await page.getByTestId('project-submit').click();
  const options = page.getByRole('button', { name: 'Project options' });
  const update = page.getByTestId('project-knowledge-update');
  const menuBox = await options.boundingBox();
  await expect(update).toHaveCount(0);
  await page.getByRole('tab', { name: 'Materials', exact: true }).click();
  expect(await options.boundingBox()).toEqual(menuBox);
  await expect(update).toHaveCount(0);
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await expect(page.getByTestId(/^knowledge-node-/)).toHaveCount(0);
  await expect(update).toHaveAttribute('title', 'Up to date');
  await update.click();
  await expect(page.getByRole('status').filter({ hasText: 'The update found no cards to show.' })).toBeVisible();
  expect(await options.boundingBox()).toEqual(menuBox);
  const updateBox = await update.boundingBox();
  expect(updateBox?.height).toBe(32);
  expect(updateBox?.y).toBe(menuBox?.y);
  await expect(page.getByRole('menu', { name: 'Project options' })).toHaveCount(0);
  await page.keyboard.press('Meta+k');
  const mapSearch = page.getByRole('combobox', { name: 'Search cards…' });
  await expect(mapSearch).toBeFocused();
  await expect.poll(async () => (await mapSearch.boundingBox())?.width).toBeGreaterThan(250);
  expect(await options.boundingBox()).toEqual(menuBox);
  expect(await update.boundingBox()).toEqual(updateBox);
  await mapSearch.press('Escape');
  await expect(mapSearch).toHaveCount(0);
  expect(await options.boundingBox()).toEqual(menuBox);
  expect(await update.boundingBox()).toEqual(updateBox);
  await page.getByRole('tab', { name: 'Notes', exact: true }).click();
  await page.getByRole('button', { name: 'Generate notes' }).click();
  await expect(page.getByTestId('knowledge-notes-refresh-error')).toHaveText('A source is unavailable.');
  await page.getByRole('tab', { name: 'Chats', exact: true }).click();
  await page.getByTestId('composer').fill('I asked a colleague to take over the release.');
  await page.getByTestId('project-chat').click();
  await expect(app.chat.assistants).toContainText('Echo:');
  await page.getByTestId('project-link').click();
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  const node = page.getByTestId(/^knowledge-node-/);
  await expect(node).toHaveCount(1);
  await node.click();
  await expect(node).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('knowledge-selected')).toHaveCount(0);
  await node.dblclick();
  await page.getByRole('tab', { name: /Sources/ }).click();
  const source = page.getByTestId('knowledge-source-open-discussion-0-0');
  await expect(source).toBeEnabled();
  await source.click();
  await expect(page.getByTestId('user-message').locator('.reading')).toHaveText('I asked a colleague to take over the release.');
  await expect(page.getByTestId('knowledge-chat-source')).toHaveText('I asked a colleague to take over the release.');
  await page.goBack();
  await expect(source).toBeVisible();
  await expect(page.getByRole('link', { name: 'Read notes' })).toHaveCount(0);
  const tabs = page.getByRole('tablist', { name: 'Interview' });
  await expect(tabs.getByRole('tab')).toHaveText(['Chats', 'Materials', 'Map', 'Notes']);
  await tabs.getByRole('tab', { name: 'Notes', exact: true }).click();
  await expect(tabs.getByRole('tab', { name: 'Notes', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.getByRole('tab', { name: 'Map', exact: true })).toHaveAttribute('aria-selected', 'false');
  await page.getByTestId('knowledge-notes-refresh').click();
  const note = page.getByRole('region', { name: 'Knowledge notes' });
  await expect(note.locator('.knowledge-notes-section > header > :not(h2)')).toHaveCount(0);
  await expect(note).toContainText('I asked a colleague to take over the release.');
  await expect(note.getByRole('heading', { level: 1 })).toHaveText('Notes');
  await expect(update).toHaveAttribute('title', 'Up to date');
  expect(await options.boundingBox()).toEqual(menuBox);
  await page.getByRole('button', { name: 'Search (⌘K)' }).click();
  const notesSearch = page.getByRole('combobox', { name: 'Search notes…' });
  await notesSearch.fill('colleague');
  await expect(page.getByRole('listbox').getByRole('option')).toContainText('colleague');
  await notesSearch.press('Enter');
  await expect(page).toHaveURL(/#section-/);
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await note.getByRole('button', { name: 'Source 1', exact: true }).click();
  await expect(page.getByTestId('knowledge-chat-source')).toHaveText('I asked a colleague to take over the release.');
  await page.goBack();
  await expect(note.getByRole('button', { name: 'Source 1', exact: true })).toBeVisible();
});


test('Map and Notes keep running when the user changes project tabs', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await enableKnowledge(app);
  await app.createProject('Interview practice');
  await page.getByTestId('composer').fill('Review the incident response checklist.');
  await page.getByTestId('project-chat').click();
  await expect(app.chat.assistants).toContainText('Echo:');
  await page.getByTestId('project-link').click();

  let gate = Promise.withResolvers<void>();
  await page.exposeFunction('waitForKnowledge', () => gate.promise);
  await page.evaluate(async () => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    const { waitForKnowledge } = window as Window & { waitForKnowledge: () => Promise<void> };
    const resolve = ctx.providers.resolve;
    ctx.providers.resolve = async (...args) => {
      await waitForKnowledge();
      return resolve(...args);
    };
  });

  const map = page.getByTestId('project-tab-map');
  const notes = page.getByTestId('project-tab-notes');
  const materials = page.getByTestId('project-tab-materials');
  const update = page.getByTestId('project-knowledge-update');
  await map.click();
  await update.click();
  await materials.click();
  await expect(map).toHaveAttribute('aria-busy', 'true');
  await map.click();
  await expect(update).toBeDisabled();
  await expect(page.getByTestId('project-knowledge-cancel')).toBeVisible();
  await materials.click();
  gate.resolve();
  await expect(map).not.toHaveAttribute('aria-busy', 'true');
  await map.click();
  await expect(page.getByTestId(/^knowledge-node-/)).toHaveCount(1);

  gate = Promise.withResolvers<void>();
  await notes.click();
  await page.getByTestId('knowledge-notes-refresh').click();
  await map.click();
  await expect(notes).toHaveAttribute('aria-busy', 'true');
  await notes.click();
  await expect(page.getByTestId('knowledge-notes-refreshing')).toBeVisible();
  await materials.click();
  gate.resolve();
  await expect(notes).not.toHaveAttribute('aria-busy', 'true');
  await notes.click();
  const note = page.getByTestId('knowledge-notes');
  await expect(note).toContainText('Review the incident response checklist.');

  gate = Promise.withResolvers<void>();
  await update.click();
  await map.click();
  await notes.click();
  await note.getByRole('button', { name: 'Cancel', exact: true }).click();
  await materials.click();
  gate.resolve();
  await expect(notes).not.toHaveAttribute('aria-busy', 'true');
  await notes.click();
  await expect(page.getByTestId('knowledge-notes-refresh-error')).toContainText('Refresh was cancelled.');
  await expect(note).toContainText('Review the incident response checklist.');
});

test('Project Notes generate from sources even when the map cannot load', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await enableKnowledge(app);
  await app.createProject('Independent Notes');
  const projectId = new URL(page.url()).pathname.split('/').at(-1);
  if (!projectId) throw new Error('Expected the project route.');
  await page.getByTestId('composer').fill('The exact approved answer is to check the release checklist.');
  await page.getByTestId('project-chat').click();
  await expect(app.chat.assistants).toContainText('Echo:');
  await page.getByTestId('project-link').click();
  await page.evaluate(async (id) => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    await ctx.db.execute(
      "INSERT INTO knowledge_cards (project_id, id, revision, payload_json) VALUES ($1, 'bad-map-row', 1, '{}')",
      [id],
    );
  }, projectId);
  await page.getByRole('tab', { name: 'Notes', exact: true }).click();
  const notes = page.getByTestId('knowledge-notes');
  await expect(notes.getByRole('button', { name: 'Generate notes' })).toBeVisible();
  await expect(notes).not.toContainText('release checklist');
  await notes.getByRole('button', { name: 'Generate notes' }).click();
  await expect(notes).toContainText('The exact approved answer is to check the release checklist.');
  await expect(page.getByTestId('knowledge-notes-refresh')).toHaveCount(0);
});

test('profile switches independently enable Map and Notes', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.createProject('Knowledge preferences');
  const projectUrl = page.url();
  const mapTab = page.getByTestId('project-tab-map');
  const notesTab = page.getByTestId('project-tab-notes');
  await expect(mapTab).toHaveCount(0);
  await expect(notesTab).toHaveCount(0);
  await page.goto(`${projectUrl}/map`);
  await expect(page).toHaveURL(projectUrl);

  await app.settings.open('profile');
  const map = page.getByTestId('profile-knowledge-map');
  const notes = page.getByTestId('profile-knowledge-notes');
  await expect(map).not.toBeChecked();
  await expect(notes).not.toBeChecked();
  await notes.click();
  await expect(notes).toBeChecked();
  await expect(notes).toBeEnabled();
  await page.goto(projectUrl);
  await expect(notesTab).toBeVisible();
  await expect(mapTab).toHaveCount(0);
  await page.reload();
  await expect(notesTab).toBeVisible();

  await app.settings.open('profile');
  await notes.click();
  await expect(notes).not.toBeChecked();
  await map.click();
  await expect(map).toBeChecked();
  await expect(map).toBeEnabled();
  await page.goto(projectUrl);
  await expect(mapTab).toBeVisible();
  await expect(notesTab).toHaveCount(0);
  await page.goto(`${projectUrl}/notes`);
  await expect(page).toHaveURL(projectUrl);
});
