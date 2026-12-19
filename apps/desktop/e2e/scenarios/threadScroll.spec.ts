import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

const paragraph = 'A group has an associative operation, an identity element, and an inverse for every element. A subgroup preserves these properties within a smaller set. This lets us compare structures and study how their operations behave under a homomorphism.';

for (const width of [1440, 1280, 1024]) {
  test(`opening a saved side chat keeps its message at the same reading position at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const app = new AbrysApp(page);
    await app.startPractice();
    for (let turn = 1; turn <= 3; turn++) {
      await app.chat.ask(`Question ${turn}\n\n${paragraph}\n\n${paragraph}`);
      await expect(app.chat.stop).toHaveCount(0);
    }
    const anchor = app.chat.assistants.nth(2);
    await anchor.getByTestId('message-actions').selectOption('branch');
    await app.threads.ask('Explain the inverse');
    await expect(page.getByTestId('thread-stop')).toHaveCount(0);
    await app.threads.closePanel.click();
    for (let turn = 4; turn <= 5; turn++) {
      await app.chat.ask(`Question ${turn}\n\n${paragraph}`);
      await expect(app.chat.stop).toHaveCount(0);
    }
    const counter = anchor.getByTestId('thread-count');
    await counter.scrollIntoViewIfNeeded();
    const before = (await counter.boundingBox())!;
    const transcript = page.getByTestId('transcript');
    const layoutBefore = await transcript.evaluate((node) => ({ top: node.scrollTop, width: node.clientWidth, height: node.scrollHeight }));
    await counter.click();
    await expect(app.threads.panel).toBeVisible();
    await expect(app.threads.composer).toBeFocused();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const after = (await counter.boundingBox())!;
    const layoutAfter = await transcript.evaluate((node) => ({ top: node.scrollTop, width: node.clientWidth, height: node.scrollHeight }));
    await testInfo.attach('layout', { body: JSON.stringify({ before: { y: before.y, ...layoutBefore }, after: { y: after.y, ...layoutAfter } }), contentType: 'application/json' });
    await page.screenshot({ path: testInfo.outputPath(`opened-${width}.png`) });
    expect(Math.abs(after.y - before.y)).toBeLessThan(2);
    await app.threads.closePanel.click();
    await expect(app.threads.panel).toHaveCount(0);
    const closed = (await counter.boundingBox())!;
    expect(Math.abs(closed.y - before.y)).toBeLessThan(2);
  });
}
