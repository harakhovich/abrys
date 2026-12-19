import { expect, test, type Locator } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

async function markup(locator: Locator) {
  return locator.evaluate((element) => {
    const copy = element.cloneNode(true) as Element;
    // Only main-chat menus offer branching; both menus offer deletion.
    copy.querySelector('[data-testid="message-actions"]')?.remove();
    for (const node of [copy, ...copy.querySelectorAll('*')]) {
      node.removeAttribute('data-testid');
      node.removeAttribute('data-message-id');
      node.removeAttribute('data-src-start');
      node.removeAttribute('data-src-end');
      // Textarea height depends on the available column width and placeholder
      // wrapping. Compare structure and CSS; exercise growth separately below.
      if (node instanceof HTMLTextAreaElement) {
        node.style.removeProperty('height');
        if (!node.getAttribute('style')) node.removeAttribute('style');
      }
    }
    return copy.outerHTML;
  });
}
async function messageStyles(locator: Locator) {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return { display: style.display, alignSelf: style.alignSelf, fontSize: style.fontSize, lineHeight: style.lineHeight,
      color: style.color, background: style.backgroundColor, padding: style.padding, radius: style.borderRadius, family: style.fontFamily };
  });
}
const richMessage = String.raw`**A group** with \(GL_n(F)\).

| Term | Value |
| --- | --- |
| Order | \(n^2\) |

\`\`\`ts
const order = 4;
\`\`\``.replaceAll('\\`', '`');

for (const width of [1440, 375]) {
  test(`main and side chats share message markup, typography and the composer at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const app = new AbrysApp(page);
    await app.startPractice();
    await app.chat.ask(richMessage);
    await app.chat.openLastReply();
    await expect(page.getByTestId('all-threads')).toHaveCount(0);
    await expect(app.threads.panel.getByTestId('new-thread')).toHaveCount(0);
    await app.threads.ask(richMessage);
    const header = await app.threads.panel.locator(':scope > .topbar').boundingBox();
    const crumbs = await app.threads.breadcrumbs.boundingBox();
    expect(crumbs!.y + crumbs!.height).toBeLessThanOrEqual(header!.y + header!.height);
    // Math previews keep natural formula height; large content scrolls within
    // the viewport cap instead of being cut off by the text-only line clamp.
    await expect(app.threads.anchor.locator('.katex').first()).toBeVisible();
    await expect(app.threads.anchor).toHaveCSS('-webkit-line-clamp', 'none');
    await expect(app.threads.anchor).toHaveCSS('overflow-y', 'auto');
    expect((await app.threads.anchor.boundingBox())!.height).toBeLessThanOrEqual(240);
    const mainUser = page.getByTestId('user-message').last();
    const sideUser = app.threads.panel.locator('.msg.user').last();
    await expect(mainUser.getByTestId('message-actions')).toHaveCount(1);
    await expect(sideUser.getByTestId('message-actions')).toHaveCount(1);
    await expect(sideUser.getByTestId('message-actions').locator('option[value="branch"]')).toHaveCount(0);
    expect(await markup(sideUser)).toBe(await markup(mainUser));
    expect(await messageStyles(sideUser.locator('.reading'))).toEqual(await messageStyles(mainUser.locator('.reading')));
    const mainReply = app.chat.assistants.last();
    const sideReply = app.threads.panel.locator('.msg.assistant').last();
    expect(await markup(sideReply.locator('.reading table').last())).toBe(await markup(mainReply.locator('.reading table').last()));
    expect(await markup(sideReply.locator('[data-testid="code-block"]').last())).toBe(await markup(mainReply.locator('[data-testid="code-block"]').last()));
    expect(await messageStyles(sideReply.locator('.reading'))).toEqual(await messageStyles(mainReply.locator('.reading')));
    expect(await markup(app.threads.composer.locator('..'))).toBe(await markup(app.chat.composer.locator('..')));
    const sideTranscript = app.threads.panel.getByTestId('thread-transcript');
    const mainTranscript = page.getByTestId('transcript');
    expect(await sideTranscript.evaluate((node) => getComputedStyle(node).padding)).toBe(await mainTranscript.evaluate((node) => getComputedStyle(node).padding));
    expect(await sideTranscript.locator('.transcript-inner').evaluate((node) => getComputedStyle(node).gap)).toBe(await mainTranscript.locator('.transcript-inner').evaluate((node) => getComputedStyle(node).gap));
    await page.screenshot({ path: testInfo.outputPath(`shared-chat-${width}.png`) });
    if (width === 1440) {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.screenshot({ path: testInfo.outputPath('shared-chat-dark.png') });
    }
  });
}

test('side composer shares multiline growth, IME, Enter and Shift+Enter behavior', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Anchor');
  await app.chat.openLastReply();
  await app.threads.composer.fill('First line');
  const initial = await app.threads.composer.evaluate((input) => input.clientHeight);
  await app.threads.composer.press('Shift+Enter');
  await app.threads.composer.press('End');
  await app.threads.composer.type('Second line');
  await expect(app.threads.composer).toHaveValue('First line\nSecond line');
  await expect.poll(() => app.threads.composer.evaluate((input) => input.clientHeight)).toBeGreaterThan(initial);
  await app.threads.composer.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(app.threads.panel.locator('.msg.user')).toHaveCount(0);
  await app.threads.composer.press('Enter');
  await expect(app.threads.panel.locator('.msg.user')).toHaveCount(1);
  await expect(app.threads.panel.locator('.msg.assistant .reading')).toContainText('Second line');
  await expect(page.getByTestId('thread-stop')).toHaveCount(0);
  await expect(app.threads.composer).toHaveValue('');
});

test('side messages offer the same edit and regenerate actions without changing the main chat', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Main question');
  await app.chat.openLastReply();
  await app.threads.ask('First question');
  await app.threads.panel.locator('.msg.user').getByTestId('edit-message').click();
  await app.threads.panel.getByTestId('edit-composer').fill('Revised question');
  await app.threads.panel.getByTestId('edit-save').click();
  await expect(app.threads.panel.locator('.msg.user .reading')).toContainText('Revised question');
  await expect(page.getByTestId('thread-stop')).toHaveCount(0);
  await app.threads.panel.getByTestId('regenerate').click();
  await expect(app.threads.panel.getByTestId('version-label')).toContainText('2 / 2');
  await expect(page.getByTestId('thread-stop')).toHaveCount(0);
  await expect(app.chat.assistants).toHaveCount(1);
  await expect(page.getByTestId('user-message')).toContainText('Main question');
  await expect(app.chat.assistants.getByTestId('version-label')).toHaveCount(0);
});

test('side messages render the same stopped and error states', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Anchor');
  await app.chat.openLastReply();
  await app.threads.composer.fill('[[wait]] Side question');
  await app.threads.send.click();
  await expect(app.threads.panel.getByTestId('response-pending')).toBeVisible();
  await app.threads.panel.getByTestId('thread-stop').click();
  await expect(app.threads.panel.getByTestId('stopped')).toBeVisible();
  await expect(app.threads.panel.getByTestId('response-pending')).toHaveCount(0);
  await app.threads.composer.fill('[[429]]');
  await app.threads.send.click();
  await expect(app.threads.panel.getByTestId('message-error')).toContainText('busy');
  await expect(app.threads.panel.getByTestId('thread-stop')).toHaveCount(0);
});

test('the panel overlays a medium window instead of squeezing the main chat', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1024, height: 820 });
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('A readable main column');
  await app.chat.openLastReply();
  expect((await app.threads.anchor.boundingBox())!.height).toBeLessThanOrEqual(78);
  const main = await page.getByTestId('chat-surface').boundingBox();
  const panel = await app.threads.panel.boundingBox();
  expect(main!.width).toBeGreaterThan(600);
  expect(panel!.x).toBeGreaterThan(main!.x);
  expect(panel!.x + panel!.width).toBeLessThanOrEqual(1024);
  await app.threads.ask('A side question');
  await page.screenshot({ path: testInfo.outputPath('shared-chat-1024.png') });
});
