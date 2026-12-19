import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('a selected term survives Command-click and stays a hint beside an empty question', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('A term first, then **term** in a different place.');
  await expect(app.chat.stop).toHaveCount(0);
  const term = app.chat.assistants.last().locator('strong');
  await term.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
  });
  await term.click({ modifiers: ['Meta'] });
  await expect(app.threads.anchor).toHaveText('term');
  await expect(app.threads.composer).toBeFocused();
  await expect(app.threads.composer).toHaveValue('');
  await app.threads.ask('Why does it matter here?');
  await expect(app.chat.assistants).toHaveCount(1);
  await expect(app.chat.assistants).not.toContainText('Why does it matter here?');
  await app.threads.closePanel.click();
  await app.threads.count.click();
  await expect(app.threads.anchor).toHaveText('term');
});

for (const [name, source, selector, hint] of [
  ['inline', String.raw`Earlier \(x\). Now \(\frac{a}{b}\).`, '.math-inline', String.raw`\(\frac{a}{b}\)`],
  ['display', String.raw`Earlier \(x\).

\[\frac{a}{b}\]`, '.math-display', String.raw`\[\frac{a}{b}\]`],
  ['table', String.raw`Earlier \(x\).

| Term | Formula |
| --- | --- |
| Norm | \(|G|=48\) |`, 'td .math-inline', String.raw`\(|G|=48\)`],
] as const) {
  test(`selecting part of ${name} math anchors the full original formula`, async ({ page }) => {
    const app = new AbrysApp(page);
    await app.startPractice();
    await app.chat.ask(source);
    await expect(app.chat.stop).toHaveCount(0);
    const formula = app.chat.assistants.last().locator(selector).last();
    await formula.locator('.katex-html .mord').first().evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
    });
    await formula.click({ modifiers: ['Meta'] });
    await expect(app.threads.anchor.locator('annotation')).toHaveText(hint.startsWith('\\') ? hint.slice(2, -2) : hint.slice(1, -1));
    await expect(app.threads.composer).toHaveValue('');
    await app.threads.ask('What does the numerator mean?');
    await app.threads.closePanel.click();
    await app.threads.count.click();
    await expect(app.threads.anchor.locator('annotation')).toHaveText(hint.startsWith('\\') ? hint.slice(2, -2) : hint.slice(1, -1));
  });
}

test('Command-click ignores a selection in a different message and opens a fresh message branch', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Explain this unusual word');
  await app.chat.selectInLastReply('unusual');
  await page.getByTestId('user-message').locator('.reading').click({ modifiers: ['Meta'] });
  await expect(app.threads.anchor).toHaveText('Explain this unusual word');
  await expect(app.threads.composer).toHaveValue('');
  await app.threads.closePanel.click();
  await expect(app.threads.count).toHaveCount(0);
});

for (const width of [1280, 375]) {
  test(`browser demo uses an OS select for message actions at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 });
    const app = new AbrysApp(page);
    await app.startPractice();
    await app.chat.ask('Explain a group');
    await expect(app.chat.stop).toHaveCount(0);
    const actions = app.chat.assistants.last().getByRole('combobox', { name: 'Message actions' });
    await actions.focus();
    await expect(actions).toBeFocused();
    expect(await actions.evaluate((element) => getComputedStyle(element).appearance)).toBe('auto');
    await expect(page.locator('.message-branch-menu, .selection-pop')).toHaveCount(0);
    await actions.selectOption('branch');
    await expect(app.threads.anchor).toContainText('Explain a group');
    await expect(app.threads.composer).toBeFocused();
    await expect(app.threads.composer).toHaveValue('');
    await page.screenshot({ path: testInfo.outputPath(`native-select-branch-${width}.png`) });
  });
}

test('selecting text does not show a custom popup or block the browser context menu', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Explain abelian groups');
  await app.chat.selectInLastReply('abelian');
  await expect(page.getByTestId('selection-menu')).toHaveCount(0);
  await expect(app.threads.panel).toHaveCount(0);
  const intercepted = await app.chat.assistants.last().locator('p').evaluate((element) => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(intercepted).toBe(false);
  await expect(app.threads.panel).toHaveCount(0);
});

test('links and message controls do not trigger branches', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('[reference](#reference) and **term**');
  await expect(app.chat.stop).toHaveCount(0);
  const message = app.chat.assistants.last();
  await message.getByRole('link', { name: 'reference' }).click();
  await expect(app.threads.panel).toHaveCount(0);
  await message.getByTestId('copy-message').click({ modifiers: ['Meta'] });
  await expect(app.threads.panel).toHaveCount(0);
  await page.getByTestId('user-message').getByTestId('edit-message').click();
  await page.getByTestId('edit-composer').click({ modifiers: ['Meta'] });
  await expect(app.threads.panel).toHaveCount(0);
});
