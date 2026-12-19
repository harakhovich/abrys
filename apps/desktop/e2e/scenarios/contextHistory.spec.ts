import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('merge expands in place and message controls work in both conversations', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Explain the double angle formula');
  await expect(app.chat.stop).toHaveCount(0);
  await app.chat.openLastReply();
  await app.threads.ask('A short example with sine');
  await expect(page.getByTestId('thread-stop')).toHaveCount(0);
  await page.getByTestId('merge-thread').click();
  const merge = page.getByTestId('branch-merge');
  await expect(merge).toHaveCount(1);
  await expect(merge).not.toHaveAttribute('open', '');
  await merge.locator('summary').click();
  await expect(merge.locator('.reading')).toBeVisible();
  await expect(app.threads.panel.locator(':scope > .topbar').getByRole('button')).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('merge-desktop.png') });
  await app.threads.closePanel.click();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(() => page.locator('.sidebar').evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(0);
  await expect.poll(() => page.locator('.main').evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(376);
  await expect.poll(() => merge.locator('.branch-merge-body').evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(376);
  await merge.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('merge-mobile.png') });
  await page.setViewportSize({ width: 1280, height: 820 });
  await merge.getByRole('button', { name: 'Open side chat' }).click();
  await merge.getByTestId('remove-merge').click();
  await expect(merge).toHaveCount(0);
  const sideUser = app.threads.panel.locator('.msg.user').first();
  await sideUser.getByRole('combobox', { name: 'Message actions' }).selectOption('delete');
  await expect(app.threads.panel.locator('.msg.user')).toHaveCount(0);
});

test('generate from all side chats, open Markdown and PDF, and continue only after new messages', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Definitions for a study note');
  await app.chat.openLastReply();
  await app.threads.ask('An example to include');
  await app.threads.closePanel.click();

  const action = page.getByTestId('create-document');
  await expect(page.locator('.topbar')).toContainText('Create document');
  await app.chat.composer.fill('Keep this unsent draft');
  await action.click();
  const setup = page.getByRole('dialog');
  await setup.getByRole('textbox', { name: 'Note title' }).fill('Interview review');
  await setup.getByRole('textbox', { name: 'Note title' }).press('Enter');
  await expect(app.chat.composer).toHaveValue('Keep this unsent draft');
  await expect(page.getByRole('status')).toContainText('Document is ready.');

  const artifacts = page.getByTestId('document-artifacts');
  await expect(artifacts.getByRole('option')).toHaveCount(3);
  const markdownWindow = page.waitForEvent('popup');
  await artifacts.selectOption({ label: 'Interview review · 1 · Discussion · Markdown' });
  const markdown = await markdownWindow;
  const viewer = markdown.getByTestId('document-viewer');
  await expect(viewer).toContainText('An example to include');
  const source = viewer.locator('a[href*="threadId="]').filter({ hasText: /^M/ }).nth(2);
  await source.click();
  await expect(app.threads.panel).toContainText('An example to include');
  await app.threads.closePanel.click();
  await markdown.close();

  await action.click();
  await expect(page.getByRole('status')).toContainText('No new messages since the last part.');
  await expect(artifacts.getByRole('option')).toHaveCount(3);
  await app.chat.ask('A new question about the final result');
  await action.click();
  await expect(page.getByRole('status')).toContainText('Document is ready.');
  await expect(artifacts.getByRole('option')).toHaveCount(5);

  await page.reload();
  const pdfWindow = page.waitForEvent('popup');
  await artifacts.selectOption({ label: 'Interview review · 2 · Discussion · PDF' });
  const pdf = await pdfWindow;
  const frame = pdf.getByTestId('document-pdf');
  await expect(frame).toBeVisible();
  expect(await frame.evaluate(async (iframe: HTMLIFrameElement) => {
    const bytes = await (await fetch(iframe.src)).arrayBuffer();
    return new TextDecoder().decode(bytes.slice(0, 5));
  })).toBe('%PDF-');
});
