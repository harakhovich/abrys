import { expect, test, type Page } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

async function openPalette(page: Page) {
  await page.getByRole('button', { name: 'Search (⌘K)' }).click();
}

test('fixture knowledge map shows all cards, search and add-node states', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.goto('/knowledge-map-fixture');
  await expect(page.getByTestId('knowledge-map-fixture-page')).toBeVisible();
  await expect(page.getByTestId('knowledge-map').locator('input[type=search]')).toHaveCount(0);
  await expect(page.getByTestId('knowledge-node-people')).toBeVisible();
  await expect(page.getByTestId('knowledge-node-performance')).toBeVisible();
  await expect(page.getByTestId('knowledge-node-tenure')).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);

  const canvas = page.getByTestId('knowledge-map-canvas');
  const bounds = await canvas.boundingBox();
  const zoom = await page.locator('.knowledge-map-canvas-controls output').innerText();

  await page.keyboard.press('Meta+k');
  const search = page.getByRole('combobox', { name: 'Search cards…' });
  await expect(search).toBeFocused();
  await search.fill('performance review');
  await search.press('Enter');
  const selected = page.getByTestId('knowledge-node-performance');
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('knowledge-selected')).toHaveCount(0);
  await expect.poll(async () => {
    const card = await selected.boundingBox();
    if (!card || !bounds) return Infinity;
    return Math.hypot(card.x + card.width / 2 - bounds.x - bounds.width / 2, card.y + card.height / 2 - bounds.y - bounds.height / 2);
  }).toBeLessThan(8);
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await search.press('Escape');
  await expect(search).toHaveCount(0);
  await expect(page.getByTestId('knowledge-map').locator('input[type=search]')).toHaveCount(0);
  const inspector = page.getByTestId('knowledge-selected');
  expect(await canvas.boundingBox()).toEqual(bounds);
  await expect(page.locator('.knowledge-map-canvas-controls output')).toHaveText(zoom);
  await expect(page.getByTestId('knowledge-node-performance')).toHaveAttribute('data-selected', 'true');
  await expect(page.getByTestId('knowledge-node-tenure')).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);

  await page.getByTestId('knowledge-fit-view').click();
  await page.getByTestId('knowledge-zoom-in').click();
  await page.getByTestId('knowledge-zoom-out').click();
  await expect(page.getByTestId('knowledge-map-canvas')).toBeVisible();

  await openPalette(page);
  await search.fill('calendar');
  await expect(page.getByTestId('knowledge-list-item-scheduling')).toBeVisible();
  await expect(page.getByTestId('knowledge-list-item-performance')).toHaveCount(0);
  await expect(page.locator('.knowledge-map-node-dimmed').filter({ has: page.getByTestId('knowledge-node-tenure') })).toHaveCount(1);
  const addCard = page.getByTestId('knowledge-map-fixture-add-node');
  await addCard.focus();
  await expect(search).toHaveValue('calendar');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await search.fill('');
  await addCard.focus();
  await expect(search).toHaveCount(0);

  await page.getByTestId('knowledge-map-fixture-add-node').click();
  await openPalette(page);
  await search.fill('Fixture follow-up');
  await expect(page.getByTestId('knowledge-list-item-fixture-added-1')).toBeVisible();
  await page.getByTestId('knowledge-list-item-fixture-added-1').click();
  await expect(page.getByTestId('knowledge-node-fixture-added-1')).toHaveAttribute('aria-pressed', 'true');
  await expect(inspector).toHaveCount(0);
  await expect(page.getByTestId('knowledge-node-fixture-added-1')).toBeVisible();

  await page.getByTestId('knowledge-map-fixture-project').selectOption('fixture-empty');
  await expect(page.getByTestId('knowledge-map-empty')).toBeVisible();
  await expect(page.getByTestId('knowledge-map-canvas')).toHaveCount(0);
});

test('fixture inspectors open both connection sources and return to selection and focus', async ({ page }) => {
  page.setDefaultTimeout(6000);
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.goto('/knowledge-map-fixture');
  await expect(page.getByTestId('knowledge-map-fixture-page')).toBeVisible();

  await openPalette(page);
  await page.getByTestId('knowledge-search').fill('One incident, two interview questions');
  const edgeResult = page.getByTestId('knowledge-connection-item-connection-incident');
  await expect(edgeResult).toContainText('Performance review ↔ Timing of managerial intervention');
  await page.getByTestId('knowledge-search').press('Enter');
  await expect(page.getByTestId('knowledge-connection-inspector')).toHaveCount(0);
  const edge = page.locator('.react-flow__edge[data-id="connection-incident"]');
  await expect(edge).toHaveClass(/selected/);
  await page.getByTestId('knowledge-search').press('Escape');
  await edge.dispatchEvent('click');
  const inspector = page.getByTestId('knowledge-connection-inspector');
  await expect(inspector).toContainText('AI-discovered');
  await expect(inspector).toContainText('Undirected');
  await expect(inspector).toContainText('The junior engineer had twelve months of tenure and missed the feature flag.');
  await expect(inspector).toContainText('I waited too long to intervene in that same feature flag incident.');

  await page.getByTestId('knowledge-fit-view').click();
  await page.getByTestId('knowledge-zoom-in').click();
  await page.getByTestId('knowledge-source-open-from-0').click();
  await expect(page.getByTestId('knowledge-map-fixture-source-page')).toBeVisible();
  await expect(page.getByTestId('knowledge-map-fixture-source-text')).toContainText('twelve months of tenure');
  await expect(page.getByTestId('knowledge-map-fixture-source-location')).toContainText('/chats/$chatId chat-a thread-a message-a-1');
  await expect(page.getByTestId('knowledge-map-fixture-return-state')).toContainText('connection-incident');

  await page.getByTestId('knowledge-map-fixture-return').click();
  await expect(page.getByTestId('knowledge-connection-inspector')).toBeVisible();
  await expect(page.getByTestId('knowledge-palette-toggle')).toHaveAttribute('aria-expanded', 'false');

  await page.getByTestId('knowledge-source-open-to-0').click();
  await expect(page.getByTestId('knowledge-map-fixture-source-text')).toContainText('I waited too long to intervene');
  await expect(page.getByTestId('knowledge-map-fixture-source-location')).toContainText('/chats/$chatId chat-c thread-c message-c-1');
  await page.getByTestId('knowledge-map-fixture-return').click();
  await expect(page.getByTestId('knowledge-palette-toggle')).toHaveAttribute('aria-expanded', 'false');

  await page.getByTestId('knowledge-node-release').dispatchEvent('dblclick');
  await expect(page.getByTestId('knowledge-selected')).toContainText('When releases are planned. The same incident touched this calendar.');
  await page.getByRole('tab', { name: /Sources/ }).click();
  await page.getByTestId('knowledge-source-open-discussion-0-0').click();
  await expect(page.getByTestId('knowledge-map-fixture-source-location')).toContainText('/projects/$projectId/read/$materialId fixture-interview fixture-material-release');
  await page.getByTestId('knowledge-map-fixture-return').click();
  await expect(page.getByRole('tab', { name: /Sources/ })).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('knowledge-inspector-close').click();
  await expect(page.getByTestId('knowledge-node-release')).toBeFocused();
  await expect(page.getByTestId('knowledge-node-release')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('knowledge-palette-toggle')).toHaveAttribute('aria-expanded', 'false');
});
