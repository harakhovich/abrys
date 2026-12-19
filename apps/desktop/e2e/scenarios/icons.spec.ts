import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { AbrysApp } from '../pages/abrys';

const catalog = JSON.parse(readFileSync(new URL('../../src/platform/iconCatalog.json', import.meta.url), 'utf8')) as Record<string, unknown>;

test('Windows uses system Segoe glyphs and never requests Apple icons', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'Win32' }));
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('A platform icon check');
  await expect(app.chat.stop).toHaveCount(0);
  const copy = app.chat.assistants.last().getByTestId('copy-message');
  await expect(copy).toHaveAccessibleName('Copy');
  await expect(copy.locator('[data-icon-source="segoe"]')).toHaveText('\ue8c8');
  await expect(page.locator('[data-icon-source="sf-symbol"]')).toHaveCount(0);
  expect(await copy.locator('.app-icon').evaluate((element) => getComputedStyle(element).fontFamily)).toContain('Segoe Fluent Icons');
  await app.chat.openLastReply();
  await expect(app.threads.composer).toBeFocused();
});

test('the macOS bridge uses supplied symbol masks and keeps icon buttons accessible', async ({ page }) => {
  // The real AppKit catalog is covered by the Rust test. This bridge fixture
  // verifies platform switching and image transport without a native webview.
  await page.addInitScript((names) => {
    Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' });
    Object.defineProperty(globalThis, 'isTauri', { value: true });
    const symbols = Object.fromEntries(names.map((name) => [name, [137, 80, 78, 71]]));
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {
      invoke: async (command: string) => {
        if (command === 'native_interface_icons') return symbols;
        throw new Error(`Unexpected native command: ${command}`);
      },
    } });
  }, Object.keys(catalog));
  const app = new AbrysApp(page);
  await app.startPractice();
  await expect(page.getByTestId('new-chat').locator('[data-icon-source="sf-symbol"]')).toBeVisible();
  const send = app.chat.send.locator('[data-icon="send"]');
  expect(await send.evaluate((element) => getComputedStyle(element).maskImage)).toContain('data:image/png;base64,');
  await expect(app.chat.send).toHaveAccessibleName('Send');
  await expect(page.locator('[data-icon-source="segoe"]')).toHaveCount(0);
});
