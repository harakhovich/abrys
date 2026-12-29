import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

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

  await page.getByTestId('knowledge-list-item-performance').click();
  await expect(page.getByTestId('knowledge-map-status')).toHaveText('Focused: Performance review');
  await expect(page.getByTestId('knowledge-selected')).toContainText('Connections: 3');
  await expect(page.getByTestId('knowledge-node-performance')).toHaveAttribute('data-selected', 'true');
  await expect(page.getByTestId('knowledge-node-tenure')).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);

  await page.getByTestId('knowledge-fit-view').click();
  await page.getByTestId('knowledge-zoom-in').click();
  await page.getByTestId('knowledge-zoom-out').click();
  await expect(page.getByTestId('knowledge-map-canvas')).toBeVisible();

  await page.getByTestId('knowledge-search').fill('calendar');
  await expect(page.getByTestId('knowledge-list-item-scheduling')).toBeVisible();
  await expect(page.getByTestId('knowledge-list-item-performance')).toHaveCount(0);
  await page.getByTestId('knowledge-search-clear').click();

  await page.getByTestId('knowledge-map-fixture-add-node').click();
  await expect(page.getByTestId('knowledge-list-item-fixture-added-1')).toBeVisible();
  await page.getByTestId('knowledge-list-item-fixture-added-1').click();
  await expect(page.getByTestId('knowledge-node-fixture-added-1')).toBeVisible();

  await page.getByTestId('knowledge-map-fixture-project').selectOption('fixture-empty');
  await expect(page.getByTestId('knowledge-map-empty')).toBeVisible();
  await expect(page.getByTestId('knowledge-map-canvas')).toHaveCount(0);
});
