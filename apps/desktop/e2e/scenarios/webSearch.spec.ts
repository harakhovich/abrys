import { expect, test, type Page } from '@playwright/test';
import { AbrysApp, openMessageSources } from '../pages/abrys';

async function setup(page: Page) {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.settings.open();
  await page.getByTestId('tab-search').click();
  await page.getByTestId('search-add-key').click();
  await page.getByTestId('search-key').fill('test-only-tavily-key');
  await page.getByTestId('search-save').click();
  await expect(page.getByTestId('search-enabled')).toBeChecked();
  await expect(page.getByTestId('search-key-preview')).toHaveText('test••••••••-key');
  await expect(page.getByTestId('search-key')).toHaveCount(0);
  await expect(page.getByTestId('search-add-key')).toHaveCount(0);
  await app.settings.backToChat();
  return app;
}

test('the model searches, answers with real links and restores sources after reload', async ({ page }, testInfo) => {
  const app = await setup(page);
  await page.context().route('https://example.com/**', (route) => route.fulfill({ body: 'Example docs', contentType: 'text/html' }));
  await app.chat.ask('[[search]] current documentation');
  await expect(page.getByTestId('response-pending')).toHaveText('Searching the web…');
  await expect(app.chat.send).toHaveCount(0);
  await expect(page.getByTestId('model-picker')).toHaveCount(0);
  await expect(app.chat.stop).toHaveCount(0);
  const results = page.getByTestId('web-sources');
  await expect(results).toContainText('Example documentation');
  await expect(app.chat.assistants.last().locator('.reading')).toContainText('Found');
  await expect(page.getByTestId('message-sources').last()).not.toHaveAttribute('open', '');
  await openMessageSources(page);
  await expect(results.getByRole('link')).toHaveAttribute('href', 'https://example.com/docs');
  await page.screenshot({ path: testInfo.outputPath('search-answer-desktop.png') });
  const popupPromise = page.waitForEvent('popup');
  await app.chat.assistants.last().locator('.reading a').click();
  const popup = await popupPromise;
  await popup.waitForLoadState();
  expect(popup.url()).toBe('https://example.com/docs');
  await popup.close();
  await page.reload();
  await openMessageSources(page);
  await expect(page.getByTestId('web-sources').getByRole('link')).toHaveAttribute('href', 'https://example.com/docs');
});

test('Stop during search cancels the entire turn and permits the next message', async ({ page }, testInfo) => {
  const app = await setup(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await app.chat.ask('[[search]] slow docs');
  await expect(page.getByTestId('response-pending')).toHaveText('Searching the web…');
  await page.screenshot({ path: testInfo.outputPath('search-pending-mobile.png') });
  await app.chat.composer.fill('Blocked duplicate');
  await app.chat.composer.press('Enter');
  await expect(page.getByTestId('user-message')).toHaveCount(1);
  await app.chat.stop.click();
  await expect(app.chat.stop).toHaveCount(0);
  await expect(page.getByTestId('stopped')).toBeVisible();
  await expect(page.getByTestId('web-sources')).toHaveCount(0);
  await expect(page.getByTestId('response-pending')).toHaveCount(0);
  await app.chat.ask('Next question');
  await expect(app.chat.assistants.last()).toContainText('Echo: Next question');
});

for (const [query, notice, answer] of [
  ['empty', 'No search results were found.', 'No search results'],
  ['error', 'Tavily’s search limit was reached. Try again later.', 'Online information was not verified'],
]) test(`search ${query} reaches the model honestly and releases busy`, async ({ page }) => {
  const app = await setup(page);
  await app.chat.ask(`[[search]] ${query}`);
  await expect(page.getByTestId('search-notice')).toHaveText(notice);
  await expect(app.chat.assistants.last().locator('.reading')).toContainText(answer);
  await expect(app.chat.stop).toHaveCount(0);
  await expect(page.getByTestId('response-pending')).toHaveCount(0);
  await expect(page.getByTestId('web-sources')).toHaveCount(0);
  await app.chat.ask('Next');
  await expect(app.chat.assistants.last()).toContainText('Echo: Next');
});

test('search in a side chat stays isolated from the main conversation', async ({ page }, testInfo) => {
  const app = await setup(page);
  await app.chat.ask('Anchor');
  await app.chat.openLastReply();
  await app.threads.composer.fill('[[search]] side documentation');
  await app.threads.send.click();
  await expect(app.threads.panel.getByTestId('response-pending')).toHaveText('Searching the web…');
  await expect(page.getByTestId('transcript').getByTestId('response-pending')).toHaveCount(0);
  await expect(page.getByTestId('thread-stop')).toHaveCount(0);
  await expect(app.threads.panel.getByTestId('message-sources').last()).toBeVisible();
  await openMessageSources(app.threads.panel);
  await expect(app.threads.panel.getByTestId('web-sources')).toContainText('Example documentation');
  await expect(page.getByTestId('transcript').getByTestId('web-sources')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('search-side-chat.png') });
  await app.threads.closePanel.click();
  await expect(page.getByTestId('web-sources')).toHaveCount(0);
  await expect(app.chat.assistants.last()).toContainText('Echo: Anchor');
});

test('removing the search key disables the tool and keeps ordinary chat working', async ({ page }) => {
  const app = await setup(page);
  await app.settings.open();
  await page.getByTestId('tab-search').click();
  await page.getByTestId('search-delete-key').click();
  await expect(page.getByTestId('search-enabled')).toHaveCount(0);
  await app.settings.backToChat();
  await app.chat.ask('[[search]] docs');
  await expect(app.chat.assistants.last()).toContainText('Echo: [[search]] docs');
  await expect(page.getByTestId('web-sources')).toHaveCount(0);
});

for (const width of [1280, 375]) test(`single-key settings support adding, switching and deleting at ${width}px`, async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.settings.open();
  await page.setViewportSize({ width, height: 820 });
  await page.getByTestId('tab-search').click();
  const panel = page.getByTestId('web-search-settings');
  const dialog = page.getByTestId('settings');
  const initialSize = await dialog.boundingBox();
  await expect(panel.getByRole('heading', { name: 'Web search' })).toBeVisible();
  await expect(panel.getByTestId('search-add-key')).toBeVisible();
  await expect(panel.getByTestId('search-key')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath(`search-settings-empty-${width}.png`) });

  await panel.getByTestId('search-add-key').click();
  await expect(panel.getByTestId('search-key')).toBeFocused();
  await expect(panel.getByTestId('search-save')).toBeDisabled();
  await panel.getByTestId('search-key').fill('test-only-unsaved');
  await panel.getByTestId('search-back').click();
  await expect(panel.getByTestId('search-add-key')).toBeFocused();
  await panel.getByTestId('search-add-key').click();
  await expect(panel.getByTestId('search-key')).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(panel.getByTestId('search-key')).toHaveCount(0);
  await expect(panel.getByTestId('search-add-key')).toBeFocused();

  await panel.getByTestId('search-add-key').click();
  await panel.getByTestId('search-key').fill('test-only-tavily-key');
  await page.screenshot({ path: testInfo.outputPath(`search-settings-add-${width}.png`) });
  await panel.getByTestId('search-save').click();
  await expect(panel.getByTestId('search-connection')).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Web search' })).toBeFocused();
  await expect(panel.getByText('Tavily', { exact: true })).toHaveCount(1);
  await expect(panel.getByTestId('search-key-preview')).toHaveText('test••••••••-key');
  const permissionBox = await panel.getByTestId('search-permission').boundingBox();
  const connectionBox = await panel.getByTestId('search-connection').boundingBox();
  expect(connectionBox!.y).toBeGreaterThan(permissionBox!.y + permissionBox!.height);
  await expect(panel).not.toContainText('test-only-tavily-key');
  await expect(panel.getByTestId('search-key')).toHaveCount(0);
  await expect(panel.getByTestId('search-add-key')).toHaveCount(0);
  await expect(panel.getByRole('link')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Remove key' })).toBeVisible();
  expect((await dialog.boundingBox())!.width).toBe(initialSize!.width);
  expect((await dialog.boundingBox())!.height).toBe(initialSize!.height);
  await page.screenshot({ path: testInfo.outputPath(`search-settings-connected-${width}.png`) });

  const toggle = panel.getByRole('switch', { name: 'Use in answers', exact: true });
  await expect(toggle).toBeChecked();
  await expect(panel.getByTestId('search-permission')).toHaveCSS('border-top-width', '0px');
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeEnabled();
  await page.reload();
  await page.getByTestId('tab-search').click();
  await expect(toggle).not.toBeChecked();
  await panel.getByText('Use in answers', { exact: true }).click();
  await expect(toggle).toBeChecked();
  await expect(toggle).toBeEnabled();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: testInfo.outputPath(`search-settings-dark-${width}.png`) });

  await panel.getByRole('button', { name: 'Remove key' }).click();
  await expect(panel.getByTestId('search-add-key')).toBeVisible();
  await expect(panel.getByTestId('search-connection')).toHaveCount(0);
  await panel.getByTestId('search-add-key').click();
  await expect(panel.getByTestId('search-key')).toHaveValue('');
  await panel.getByTestId('search-key').fill('next-only-new-token');
  await panel.getByTestId('search-save').click();
  await expect(toggle).toBeChecked();
  await expect(panel.getByTestId('search-key-preview')).toHaveText('next••••••••oken');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
