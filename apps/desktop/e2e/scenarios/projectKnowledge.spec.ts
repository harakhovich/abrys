import { expect, test, type Page } from '@playwright/test';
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

async function projectGeometry(page: Page) {
  return Promise.all([
    page.getByTestId('project-heading').getByRole('heading', { level: 1 }).boundingBox(),
    page.getByTestId('project-tab-row').boundingBox(),
    page.getByTestId('project-divider').boundingBox(),
    page.getByRole('button', { name: 'Project options' }).boundingBox(),
    page.getByTestId('knowledge-palette-toggle').boundingBox(),
  ]);
}

async function expectTabsAligned(page: Page) {
  const heading = page.getByTestId('project-heading').getByRole('heading', { level: 1 });
  const firstText = page.getByRole('tablist').getByRole('tab').first().locator('.project-tab-label');
  const active = page.getByRole('tab', { selected: true });
  const [title, first, pill, label] = await Promise.all([
    heading.boundingBox(), firstText.boundingBox(), active.boundingBox(), active.locator('.project-tab-label').boundingBox(),
  ]);
  if (!title || !first || !pill || !label) throw new Error('Expected the title and tabs.');
  expect(Math.abs(title.x - first.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(pill.x + pill.width / 2 - label.x - label.width / 2)).toBeLessThanOrEqual(1);
}

async function expectStateCentered(page: Page) {
  const block = page.getByTestId('knowledge-state');
  await expect(block).toBeVisible();
  const [state, panel] = await Promise.all([block.boundingBox(), page.getByRole('tabpanel').boundingBox()]);
  if (!state || !panel) throw new Error('Expected the state block and its panel.');
  expect(state.width).toBeLessThanOrEqual(480);
  expect(Math.abs(state.x + state.width / 2 - panel.x - panel.width / 2)).toBeLessThanOrEqual(2);
  const verticalCenter = (state.y + state.height / 2 - panel.y) / panel.height;
  expect(verticalCenter).toBeGreaterThan(0.25);
  expect(verticalCenter).toBeLessThan(0.44);
}

test('build a project map and publish notes from a saved conversation', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await enableKnowledge(app);
  await page.getByTestId('new-project').click();
  await page.getByTestId('project-name').fill('Interview');
  await page.getByTestId('project-submit').click();
  await expect(page.getByRole('heading', { name: 'Interview', exact: true })).toBeVisible();
  const projectId = new URL(page.url()).pathname.split('/').at(-1);
  if (!projectId) throw new Error('Expected the project route.');
  const options = page.getByRole('button', { name: 'Project options' });
  const update = page.getByTestId('project-knowledge-update');
  const menuBox = await options.boundingBox();
  const geometry = await projectGeometry(page);
  const search = page.getByTestId('knowledge-palette-toggle');
  await expectTabsAligned(page);
  await expect(page.getByRole('heading', { name: 'Interview', exact: true })).not.toHaveAttribute('title');
  await expect(update).toHaveCount(0);
  await page.getByRole('tab', { name: 'Materials', exact: true }).click();
  expect(await projectGeometry(page)).toEqual(geometry);
  await expect(update).toHaveCount(0);
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await expect(page.getByTestId(/^knowledge-node-/)).toHaveCount(0);
  await expect(page.getByTestId('knowledge-state').getByRole('status')).toHaveText('Add a chat or allow excerpts from a material to generate a map.');
  await expect(update).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Generate map' })).toBeDisabled();
  await expect(page.getByTestId('knowledge-state')).toContainText('The map builds itself');
  await expectStateCentered(page);
  expect(await projectGeometry(page)).toEqual(geometry);
  const searchX = (await search.boundingBox())?.x;
  const searchButtonBox = await search.boundingBox();
  if (!searchButtonBox) throw new Error('Expected the search button.');
  await expect(search).toHaveAttribute('title', 'Search (⌘K)');
  expect(await options.boundingBox()).toEqual(menuBox);
  await expect(page.getByRole('menu', { name: 'Project options' })).toHaveCount(0);
  await page.keyboard.press('Meta+k');
  const mapSearch = page.getByRole('combobox', { name: 'Search cards…' });
  const dropdown = page.locator('.project-search-results');
  const shortcutHint = page.locator('.project-search > kbd');
  await expect(mapSearch).toBeFocused();
  await expect.poll(async () => (await mapSearch.boundingBox())?.width).toBeGreaterThan(250);
  const inputBox = await mapSearch.boundingBox();
  if (!inputBox) throw new Error('Expected the search input.');
  expect(Math.abs(inputBox.x + inputBox.width - searchButtonBox.x - searchButtonBox.width)).toBeLessThanOrEqual(2);
  expect(inputBox.y).toBe(searchButtonBox.y);
  expect(inputBox.height).toBe(32);
  await expect(mapSearch).toHaveCSS('font-size', '14px');
  await expect(page.locator('.project-search-icon[data-icon="search"]')).toBeVisible();
  await expect(search).toHaveCount(0);
  expect(await options.boundingBox()).toEqual(menuBox);
  await expect(dropdown).toHaveCount(0);
  await expect(shortcutHint).toBeVisible();
  await mapSearch.fill('   ');
  await expect(dropdown).toHaveCount(0);
  await mapSearch.fill('x');
  await expect(dropdown).toContainText('No cards match “x”.');
  await expect(shortcutHint).toHaveCount(0);
  await expect.poll(async () => {
    const [input, results] = await Promise.all([mapSearch.boundingBox(), dropdown.boundingBox()]);
    return input && results && input.x === results.x && input.width === results.width && results.y > input.y + input.height;
  }).toBe(true);
  const heading = page.getByRole('heading', { name: 'Interview', exact: true });
  await heading.focus();
  await expect(mapSearch).toHaveValue('x');
  await expect(dropdown).toHaveCount(0);
  await page.keyboard.press('Meta+k');
  await expect(dropdown).toBeVisible();
  await mapSearch.press('Escape');
  await expect(mapSearch).toHaveValue('');
  await expect(mapSearch).toBeFocused();
  await expect(dropdown).toHaveCount(0);
  await mapSearch.press('Escape');
  await expect(mapSearch).toHaveCount(0);
  await expect(search).toBeFocused();
  expect(await options.boundingBox()).toEqual(menuBox);
  expect(await projectGeometry(page)).toEqual(geometry);
  await search.click();
  await expect(mapSearch).toBeFocused();
  await heading.focus();
  await expect(mapSearch).toHaveCount(0);
  await expect(search).toBeFocused();
  await page.getByRole('tab', { name: 'Notes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Generate notes' })).toBeDisabled();
  await expectStateCentered(page);
  await expect(update).toHaveCount(0);
  expect(await projectGeometry(page)).toEqual(geometry);
  expect((await search.boundingBox())?.x).toBe(searchX);
  await page.getByRole('tab', { name: 'Chats', exact: true }).click();
  await page.getByTestId('composer').fill('I asked a colleague to take over the release.');
  await page.getByTestId('project-chat').click();
  await expect(app.chat.assistants).toContainText('Echo:');
  await page.getByTestId('project-link').click();
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  const node = page.getByTestId(/^knowledge-node-/);
  await expect(node).toHaveCount(1);
  await expect(update).toHaveCount(0);
  await page.getByTestId('project-tab-materials').click();
  await page.evaluate(async (id) => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    await ctx.db.execute('DELETE FROM knowledge_cards WHERE project_id = $1', [id]);
  }, projectId);
  await page.getByTestId('project-tab-map').click();
  await expect(page.getByTestId('knowledge-state').getByRole('status')).toHaveText('Up to date');
  await expect(page.getByRole('button', { name: 'Generate map' })).toBeEnabled();
  await page.getByRole('button', { name: 'Generate map' }).click();
  await expect(node).toHaveCount(1);
  await node.click();
  await expect(node).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('knowledge-selected')).toHaveCount(0);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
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
  await expect(note.getByRole('heading', { level: 1 })).toHaveCount(0);
  expect(await projectGeometry(page)).toEqual(geometry);
  await expect(update).toHaveCount(0);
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
  await page.getByTestId('project-tab-chats').click();
  await search.click();
  await page.getByRole('combobox', { name: 'Search chats…' }).fill('colleague');
  await page.getByRole('option', { name: /I asked a colleague/ }).click();
  await expect(page.getByTestId('user-message').locator('.reading')).toHaveText('I asked a colleague to take over the release.');
});


test('Map and Notes keep running when the user changes project tabs', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await enableKnowledge(app);
  await app.createProject('Interview practice');
  const projectId = new URL(page.url()).pathname.split('/').at(-1);
  if (!projectId) throw new Error('Expected the project route.');
  const geometry = await projectGeometry(page);
  await page.getByTestId('project-tab-map').click();
  await expect(page.getByTestId('knowledge-state').getByRole('status')).toHaveText('Add a chat or allow excerpts from a material to generate a map.');
  await page.getByTestId('project-tab-chats').click();
  await page.evaluate(async () => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    delete ctx.onKnowledgeActivity;
  });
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
  const search = page.getByTestId('knowledge-palette-toggle');
  const searchX = (await search.boundingBox())?.x;
  await update.click();
  await expect(update).toHaveText('Updating…');
  await expectTabsAligned(page);
  const [updateBox, searchBox] = await Promise.all([update.boundingBox(), search.boundingBox()]);
  if (!updateBox || !searchBox) throw new Error('Expected both header actions.');
  expect(searchBox.x - updateBox.x - updateBox.width).toBeCloseTo(4);
  expect(await projectGeometry(page)).toEqual(geometry);
  expect((await search.boundingBox())?.x).toBe(searchX);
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
  await expect(page.getByTestId('knowledge-state')).toContainText('Reading');
  await expect(update).toHaveText('Updating…');
  await expectTabsAligned(page);
  expect(await projectGeometry(page)).toEqual(geometry);
  expect((await search.boundingBox())?.x).toBe(searchX);
  await materials.click();
  gate.resolve();
  await expect(notes).not.toHaveAttribute('aria-busy', 'true');
  await notes.click();
  const note = page.getByTestId('knowledge-notes');
  await expect(note).toContainText('Review the incident response checklist.');
  await expect(update).toHaveCount(0);

  await page.evaluate(async (id) => {
    const { ctx } = await import('/src/app.ts') as typeof import('../../src/app');
    await ctx.db.execute(
      `INSERT INTO messages (id, thread_id, parent_id, role, content, created_at)
       SELECT 'new-source', m.thread_id, m.id, 'user', 'Add a rollback example.', $2
       FROM messages m JOIN threads t ON t.id = m.thread_id JOIN chats c ON c.id = t.chat_id
       WHERE c.project_id = $1 ORDER BY m.history_seq DESC LIMIT 1`,
      [id, ctx.now().toISOString()],
    );
  }, projectId);
  await materials.click();
  await notes.click();
  await expect(update).toHaveAttribute('title', 'Update available');

  gate = Promise.withResolvers<void>();
  await update.click();
  await map.click();
  await notes.click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await materials.click();
  gate.resolve();
  await expect(notes).not.toHaveAttribute('aria-busy', 'true');
  await notes.click();
  await expect(page.getByTestId('knowledge-state')).toContainText('Generation was cancelled.');
  expect(await projectGeometry(page)).toEqual(geometry);
  expect((await search.boundingBox())?.x).toBe(searchX);
  await expect(note).toContainText('Review the incident response checklist.');

  await map.click();
  await page.evaluate(async (id) => {
    const { ctx, knowledgeFor } = await import('/src/app.ts') as typeof import('../../src/app');
    ctx.providers.resolve = async () => { throw new Error('Fixture model failure'); };
    await knowledgeFor(id).generate('map');
  }, projectId);
  await expect(page.getByTestId('knowledge-state').getByRole('alert')).toHaveText('Could not finish generation');
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(page.getByText('Details', { exact: true })).toBeVisible();
  await page.getByText('Details', { exact: true }).click();
  await expect(page.getByText('Fixture model failure', { exact: true })).toBeVisible();
  await expect(page.getByTestId(/^knowledge-node-/)).toHaveCount(1);
  expect(await projectGeometry(page)).toEqual(geometry);
  expect((await search.boundingBox())?.x).toBe(searchX);
});

test('the project header keeps its insets and actions at a narrow width in dark mode', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await enableKnowledge(app);
  const projectTitle = 'Incident response interview and production troubleshooting';
  await app.createProject(projectTitle);
  const projectHeading = page.getByRole('heading', { name: projectTitle, exact: true });
  await expect(projectHeading).not.toHaveAttribute('title');
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator('html').evaluate((element) => { element.dataset.theme = 'dark'; });
  await expect(page.getByTestId('nav-toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(projectHeading).toHaveText(projectTitle);
  await expect(projectHeading).toHaveAttribute('title', projectTitle);
  await expect(projectHeading).toHaveCSS('text-overflow', 'ellipsis');
  const geometry = await projectGeometry(page);
  const [title, tabs, divider, options, search] = geometry;
  expect(title?.x).toBe(24);
  expect(tabs?.x).toBe(24);
  expect(divider?.width).toBe(375);
  expect(options && options.x + options.width).toBe(359);
  if (!options || !search) throw new Error('Expected both header actions.');
  expect(options.x - search.x - search.width).toBeCloseTo(4);
  for (const tab of ['materials', 'map', 'notes'] as const) {
    await page.getByTestId(`project-tab-${tab}`).click();
    expect(await projectGeometry(page)).toEqual(geometry);
    await expectTabsAligned(page);
    if (tab === 'materials') continue;
    await expectStateCentered(page);
  }
  await expect(page.getByRole('button', { name: 'Generate notes' })).toBeVisible();
  await page.getByTestId('knowledge-palette-toggle').click();
  const narrowSearch = page.getByRole('combobox', { name: 'Search notes…' });
  await expect.poll(async () => (await narrowSearch.boundingBox())?.width).toBeGreaterThan(250);
  const narrowInput = await narrowSearch.boundingBox();
  if (!narrowInput) throw new Error('Expected the search input.');
  expect(narrowInput.x).toBeGreaterThanOrEqual(24);
  expect(options.x - narrowInput.x - narrowInput.width).toBeCloseTo(4);
  expect(await page.getByRole('button', { name: 'Project options' }).boundingBox()).toEqual(options);
  await narrowSearch.press('Escape');
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(projectHeading).not.toHaveAttribute('title');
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
  await expect(notes).toHaveCount(0);
  await page.getByRole('button', { name: 'Generate notes' }).click();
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
