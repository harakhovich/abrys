import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('Vega-Lite draws real inline data, switches to source and rejects remote datasets', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  const source = JSON.stringify({
    data: { values: [{ day: 'Mon', count: 2 }, { day: 'Tue', count: 5 }, { day: 'Wed', count: 3 }] },
    mark: 'bar', encoding: { x: { field: 'day', type: 'nominal' }, y: { field: 'count', type: 'quantitative' } },
    usermeta: { embedOptions: { ast: false, actions: true } },
  }, null, 2);
  await app.chat.ask('Chart:\n\n```vega-lite\n' + source + '\n```\n\n**After chart**');
  await expect(app.chat.stop).toHaveCount(0);
  const block = app.chat.assistants.last().getByTestId('code-block');
  await block.scrollIntoViewIfNeeded();
  await expect(block.locator('svg')).toBeVisible();
  expect((await block.locator('svg').boundingBox())!.width).toBeGreaterThan(500);
  await expect(block.locator('svg .mark-rect.role-mark path')).toHaveCount(3);
  await expect(block.locator('svg')).toContainText('Tue');
  const heights = await block.locator('svg .mark-rect.role-mark path').evaluateAll((paths) => paths.map((path) => path.getBoundingClientRect().height));
  expect(heights[1]).toBeGreaterThan(heights[0]!);
  await block.getByRole('button', { name: 'Source', exact: true }).click();
  await expect(block.locator('pre')).toHaveText(source);
  await block.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(block.locator('svg')).toBeVisible();
  for (const theme of ['light', 'dark']) {
    await page.locator('html').evaluate((element, value) => { element.dataset.theme = value; }, theme);
    await expect.poll(() => block.locator('svg').getAttribute('data-theme')).toBe(theme);
    await block.screenshot({ path: testInfo.outputPath(`vega-${theme}.png`) });
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(async () => { const box = await page.locator('.sidebar').boundingBox(); return box!.x + box!.width; }).toBeLessThanOrEqual(0);
  await block.screenshot({ path: testInfo.outputPath('vega-mobile.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const external: string[] = [];
  page.on('request', (request) => { if (new URL(request.url()).origin !== new URL(page.url()).origin) external.push(request.url()); });
  await app.chat.ask('Remote:\n\n```vega-lite\n{"data":{"url":"https://example.com/data.json"},"mark":"bar"}\n```\n\n**Readable**');
  await expect(app.chat.stop).toHaveCount(0);
  const reply = app.chat.assistants.last();
  await reply.scrollIntoViewIfNeeded();
  await expect(reply.getByTestId('render-error')).toBeVisible();
  await expect(reply.locator('pre')).toContainText('https://example.com/data.json');
  await expect(reply.locator('strong')).toHaveText('Readable');
  expect(external).toEqual([]);
});

test('function-plot computes distinct curves from expressions and keeps invalid source readable', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  const source = JSON.stringify({ data: [{ fn: 'x^2' }, { fn: 'sin(x)' }], xAxis: { domain: [-3, 3] }, yAxis: { domain: [-2, 9] } }, null, 2);
  await app.chat.ask('Functions:\n\n```function-plot\n' + source + '\n```\n\n**After plot**');
  await expect(app.chat.stop).toHaveCount(0);
  const block = app.chat.assistants.last().getByTestId('code-block');
  await block.scrollIntoViewIfNeeded();
  await expect(block.locator('svg')).toBeVisible();
  const curves = block.locator('svg .graph path');
  await expect(curves).toHaveCount(2);
  const paths = await curves.evaluateAll((elements) => elements.map((element) => element.getAttribute('d')));
  expect(paths[0]).not.toBe(paths[1]);
  expect(paths[0]!.length).toBeGreaterThan(100);
  await block.getByRole('button', { name: 'Source', exact: true }).click();
  await expect(block.locator('pre')).toHaveText(source);
  await block.getByRole('button', { name: 'Preview', exact: true }).click();
  for (const theme of ['light', 'dark']) {
    await page.locator('html').evaluate((element, value) => { element.dataset.theme = value; }, theme);
    await expect.poll(() => block.locator('svg').getAttribute('data-theme')).toBe(theme);
    await block.screenshot({ path: testInfo.outputPath(`function-${theme}.png`) });
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(async () => { const box = await page.locator('.sidebar').boundingBox(); return box!.x + box!.width; }).toBeLessThanOrEqual(0);
  await block.screenshot({ path: testInfo.outputPath('function-mobile.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await app.chat.ask('Invalid:\n\n```function-plot\n{"data":[{"fn":"x.constructor"}]}\n```\n\n**Readable**');
  await expect(app.chat.stop).toHaveCount(0);
  const reply = app.chat.assistants.last();
  await reply.scrollIntoViewIfNeeded();
  await expect(reply.getByTestId('render-error')).toBeVisible();
  await expect(reply.locator('pre')).toContainText('x.constructor');
  await expect(reply.locator('strong')).toHaveText('Readable');
});
