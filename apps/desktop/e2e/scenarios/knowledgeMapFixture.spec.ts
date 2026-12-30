import { expect, test, type Page } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

async function openPalette(page: Page) {
  const toggle = page.getByTestId('knowledge-palette-toggle');
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
}

test('fixture knowledge map shows overview, focus, search and add-node states', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.goto('/knowledge-map-fixture');
  await expect(page.getByTestId('knowledge-map-fixture-page')).toBeVisible();
  await expect(page.getByTestId('knowledge-map-status')).toHaveText('Overview');
  await expect(page.getByTestId('knowledge-node-people')).toBeVisible();
  await expect(page.getByTestId('knowledge-node-performance')).toBeVisible();
  await expect(page.getByTestId('knowledge-node-tenure')).toHaveCount(0);
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);

  const canvas = page.getByTestId('knowledge-map-canvas');
  const bounds = await canvas.boundingBox();
  const zoom = await page.locator('.knowledge-map-canvas-controls output').innerText();

  await openPalette(page);
  await page.getByTestId('knowledge-list-item-performance').click();
  await expect(page.getByTestId('knowledge-map-status')).toHaveText('Overview');
  const inspector = page.getByTestId('knowledge-selected');
  await expect(inspector).toBeInViewport();
  expect(await canvas.boundingBox()).toEqual(bounds);
  await expect(page.locator('.knowledge-map-canvas-controls output')).toHaveText(zoom);
  await expect(inspector).toContainText('Connections (3)');
  await expect(page.getByTestId('knowledge-node-scheduling')).toBeVisible();
  await page.getByTestId('knowledge-inspector-close').click();
  await page.getByTestId('knowledge-show-neighborhood').click();
  await expect(page.getByTestId('knowledge-map-status')).toHaveText('Focused: Performance review');
  await expect(page.getByTestId('knowledge-node-performance')).toHaveAttribute('data-selected', 'true');
  await expect(page.getByTestId('knowledge-node-tenure')).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);

  await page.getByTestId('knowledge-fit-view').click();
  await page.getByTestId('knowledge-zoom-in').click();
  await page.getByTestId('knowledge-zoom-out').click();
  await expect(page.getByTestId('knowledge-map-canvas')).toBeVisible();

  await page.getByTestId('knowledge-show-overview').click();
  await page.getByTestId('knowledge-search').fill('calendar');
  await expect(page.getByTestId('knowledge-list-item-scheduling')).toBeVisible();
  await expect(page.getByTestId('knowledge-list-item-performance')).toHaveCount(0);
  await page.getByTestId('knowledge-search-clear').click();
  await page.getByTestId('knowledge-search').press('Escape');

  await page.getByTestId('knowledge-map-fixture-add-node').click();
  await openPalette(page);
  await expect(page.getByTestId('knowledge-list-item-fixture-added-1')).toBeVisible();
  await openPalette(page);
  await page.getByTestId('knowledge-list-item-fixture-added-1').click();
  await expect(inspector).toBeInViewport();
  await page.getByTestId('knowledge-inspector-close').click();
  await page.getByTestId('knowledge-show-neighborhood').click();
  await expect(page.getByTestId('knowledge-node-fixture-added-1')).toBeVisible();

  await page.getByTestId('knowledge-map-fixture-project').selectOption('fixture-empty');
  await expect(page.getByTestId('knowledge-map-empty')).toBeVisible();
  await expect(page.getByTestId('knowledge-map-canvas')).toHaveCount(0);
});

test('fixture inspectors open both connection sources and return to selection and focus', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.goto('/knowledge-map-fixture');
  await expect(page.getByTestId('knowledge-map-fixture-page')).toBeVisible();

  await openPalette(page);
  await page.getByTestId('knowledge-connection-item-connection-incident').click();
  const inspector = page.getByTestId('knowledge-connection-inspector');
  await expect(inspector).toContainText('Inferred by the model');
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

  await openPalette(page);
  await page.getByTestId('knowledge-list-item-release').click();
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
