import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('chat actions rename inline, persist, and fit on desktop and mobile', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Saved conversation');
  await expect(app.chat.stop).toHaveCount(0);
  const title = 'A very long conversation title about groups, homomorphisms, and their applications';
  await page.getByTestId('chat-actions').selectOption('rename');
  await page.getByTestId('rename-chat-input').fill(title);
  await page.getByTestId('rename-chat-input').press('Enter');
  await expect(page.getByTestId('chat-link')).toHaveText(title);
  await expect(page.getByTestId('chat-title')).toHaveText(title);
  await page.reload();
  await expect(page.getByTestId('chat-link')).toHaveText(title);
  await expect(page.getByTestId('chat-actions').locator('option:not([disabled])')).toHaveCount(3);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('sidebar-desktop.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByTestId('nav-toggle').click();
  await expect.poll(async () => (await page.getByTestId('chat-actions').boundingBox())?.x ?? -1).toBeGreaterThanOrEqual(0);
  const bounds = await page.getByTestId('chat-actions').boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(375);
  await page.screenshot({ path: testInfo.outputPath('sidebar-mobile.png') });
});

test('profile settings stay at the bottom and the conversation keeps its reading layout', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await expect(page.getByTestId('open-settings')).toHaveCount(0);
  const profile = page.getByTestId('profile-menu-trigger');
  const footer = await profile.boundingBox();
  expect(footer!.y + footer!.height).toBeGreaterThan(page.viewportSize()!.height - 12);
  await profile.click();
  await expect(page.getByTestId('open-settings')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('profile-menu-light.png') });
  await page.keyboard.press('Escape');
  await expect(profile).toBeFocused();
  await expect(page.getByTestId('open-settings')).toHaveCount(0);

  const text = 'Explain a homomorphism.\n\n**Structure:**\n- Preserve products.\n- Map identity to identity.';
  await app.chat.composer.fill(text);
  await expect.poll(async () => (await app.chat.composer.boundingBox())!.height).toBeGreaterThan(36);
  await app.chat.send.click();
  await expect(app.chat.assistants).toContainText('homomorphism');
  await expect(page.getByTestId('stop')).toHaveCount(0);
  const column = await page.locator('.transcript-inner').boundingBox();
  const user = await page.getByTestId('user-message').locator('.reading').boundingBox();
  const assistant = await app.chat.assistants.boundingBox();
  expect(column!.width).toBeLessThanOrEqual(768);
  expect(user!.x).toBeGreaterThan(assistant!.x);
  expect(Math.abs(user!.x + user!.width - column!.x - column!.width)).toBeLessThan(2);
  await page.screenshot({ path: testInfo.outputPath('conversation-light.png') });
  await app.settings.open();
  await page.getByTestId('tab-appearance').click();
  await app.settings.theme.selectOption('dark');
  await page.getByTestId('close-settings').click();
  await page.screenshot({ path: testInfo.outputPath('conversation-dark.png') });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(async () => {
    const bounds = await page.locator('.sidebar').boundingBox();
    return bounds!.x + bounds!.width;
  }).toBeLessThanOrEqual(0);
  await expect(app.chat.composer).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: testInfo.outputPath('conversation-mobile.png') });
  await page.getByTestId('nav-toggle').click();
  await app.settings.open();
  await expect(page.getByTestId('settings')).toBeVisible();
});

test('the sidebar releases the chat width and remembers the desktop preference', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const app = new AbrysApp(page);
  await app.startPractice();
  const toggle = page.getByTestId('nav-toggle');
  const sidebar = page.locator('#app-sidebar');
  const mainWidth = () => page.locator('.main').evaluate((node) => node.clientWidth);
  const expandedWidth = await mainWidth();
  const toggleEndGap = async () => {
    const panel = (await sidebar.boundingBox())!;
    const button = (await toggle.boundingBox())!;
    return panel.x + panel.width - (button.x + button.width);
  };
  await expect.poll(toggleEndGap).toBeCloseTo(8);

  await app.chat.composer.fill('Keep this draft');
  await toggle.press('Enter');
  await expect(toggle).toHaveAccessibleName('Open sidebar');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
  await expect(sidebar).toBeHidden();
  await expect.poll(async () => (await toggle.boundingBox())!.x).toBeCloseTo(8);
  await expect.poll(mainWidth).toBeGreaterThan(expandedWidth);
  await expect(app.chat.composer).toHaveValue('Keep this draft');

  await page.reload();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Control+Backslash');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(sidebar).toBeVisible();
  await expect.poll(mainWidth).toBe(expandedWidth);

  await page.setViewportSize({ width: 720, height: 560 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(sidebar).toHaveAttribute('inert', '');
  const compactWidth = await mainWidth();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(mainWidth).toBe(compactWidth);
  await expect.poll(toggleEndGap).toBeCloseTo(8);
  await page.getByTestId('new-chat').focus();
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');

  await toggle.click();
  await page.mouse.click(600, 200);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();

  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
});

test('the sidebar animates its width and leaves quick actions in the strip', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const app = new AbrysApp(page);
  await app.startPractice();

  const toggle = page.getByTestId('nav-toggle');
  const shell = page.locator('.shell');
  const main = page.locator('.shell > .main');
  const expandedWidth = await main.evaluate((node) => node.clientWidth);
  await toggle.click();
  const intermediateWidth = await shell.evaluate((node) => {
    const sidebarMotion = node.getAnimations().find((animation) =>
      animation instanceof CSSTransition && animation.transitionProperty === 'grid-template-columns');
    if (!sidebarMotion?.effect) throw new Error('Sidebar width is not animated');
    sidebarMotion.pause();
    sidebarMotion.currentTime = Number(sidebarMotion.effect.getTiming().duration) / 4;
    const width = node.querySelector('.main')!.clientWidth;
    sidebarMotion.finish();
    return width;
  });
  const strip = page.locator('.sidebar-rail');
  await expect(strip).toBeVisible();
  expect(intermediateWidth).toBeGreaterThan(expandedWidth);
  expect(intermediateWidth).toBeLessThan(await main.evaluate((node) => node.clientWidth));
  await strip.getByRole('button', { name: 'New conversation' }).click();
  await expect(page.getByTestId('chat-title')).toHaveText('New conversation');

  const profile = page.getByTestId('rail-profile');
  await expect(profile).toBeVisible();
  await profile.selectOption('settings');
  await expect(page.getByTestId('settings')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(profile).toBeFocused();
  await profile.selectOption('settings');
  await page.getByTestId('close-settings').click();
  await expect(profile).toBeFocused();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await main.evaluate((node) => node.clientWidth)).toBe(expandedWidth);
  expect(await shell.evaluate((node) => node.getAnimations().length)).toBe(0);
});
