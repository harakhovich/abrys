import { expect, test } from '@playwright/test';
import { AbrysApp } from '../pages/abrys';

test('Given a reply with Markdown and KaTeX, when it finishes, then bold text and a formula are rendered', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Remember **definition** and $$x^2$$');
  const reply = app.chat.assistants.last();
  await expect(reply.locator('strong')).toHaveText('definition');
  await expect(reply.getByTestId('katex')).toBeVisible();
});

test('Given a reply with a broken formula, when KaTeX cannot parse it, then a fallback is shown and the message stays readable', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Broken $$\\frac$$ but the sentence remains');
  const reply = app.chat.assistants.last();
  await expect(reply.getByTestId('katex-fallback')).toBeVisible();
  await expect(reply).toContainText('sentence remains');
});

test('Given a valid mermaid block, when the reply finishes, then a diagram is drawn, and an invalid one keeps its source', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Diagram:\n\n```mermaid\ngraph TD\nA-->B\n```');
  const diagram = app.chat.assistants.last().getByTestId('diagram-svg');
  await diagram.scrollIntoViewIfNeeded();
  await expect(diagram.locator('svg')).toBeVisible();
  await expect(diagram.locator('path.flowchart-link')).toHaveAttribute('marker-end', /url\(#/);
  await app.chat.ask('Diagram:\n\n```mermaid\nnot a diagram\n```');
  await expect(page.getByTestId('render-error').last()).toBeVisible();
});

test('Mermaid renders a sequence diagram, supports source and themes, and rejects external resources', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  const source = 'sequenceDiagram\nAlice->>Bob: Hello\nBob-->>Alice: Hi';
  await app.chat.ask('Sequence:\n\n```mermaid\n' + source + '\n```\n\n**After diagram**');
  await expect(app.chat.stop).toHaveCount(0);
  const block = app.chat.assistants.last().getByTestId('code-block');
  await block.scrollIntoViewIfNeeded();
  await expect(block.locator('svg')).toBeVisible();
  await expect(block.locator('svg')).toContainText('Hello');
  await expect(block.locator('svg marker')).not.toHaveCount(0);
  await block.getByRole('button', { name: 'Source', exact: true }).click();
  await expect(block.locator('pre')).toHaveText(source);
  await block.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(block.locator('svg')).toBeVisible();
  const oldId = await block.locator('svg').getAttribute('id');
  await page.locator('html').evaluate((element) => { element.dataset.theme = 'dark'; });
  await expect.poll(() => block.locator('svg').getAttribute('id')).not.toBe(oldId);
  await block.screenshot({ path: testInfo.outputPath('mermaid-dark.png') });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(async () => { const box = await page.locator('.sidebar').boundingBox(); return box!.x + box!.width; }).toBeLessThanOrEqual(0);
  await block.screenshot({ path: testInfo.outputPath('mermaid-mobile.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const external: string[] = [];
  page.on('request', (request) => { if (new URL(request.url()).origin !== new URL(page.url()).origin) external.push(request.url()); });
  await app.chat.ask('Unsafe:\n\n```mermaid\ngraph TD\nA[Image]@{ img: "https://example.com/a.png" }\n```\n\n**Readable**');
  await expect(app.chat.stop).toHaveCount(0);
  const reply = app.chat.assistants.last();
  await reply.scrollIntoViewIfNeeded();
  await expect(reply.getByTestId('render-error')).toBeVisible();
  await expect(reply.locator('pre')).toContainText('https://example.com/a.png');
  await expect(reply.locator('strong')).toHaveText('Readable');
  expect(external).toEqual([]);
});

test('Given a reply with code, when it finishes, then a keyword is marked', async ({ page }) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Code:\n\n```ts\nconst value = 1\n```');
  await expect(page.getByTestId('code-block').last()).toBeVisible();
  await expect(app.chat.assistants.last().getByTestId('code-token').filter({ hasText: /^const$/ })).toBeVisible();
});

test('Shiki keeps code literal, copies exact whitespace and supports both themes on a narrow screen', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  const source = 'const message = "$5 and \\\\(x\\\\)"; // comment\n  console.log(message);';
  await app.chat.ask('Code:\n\n```typescript\n' + source + '\n```');
  await expect(app.chat.stop).toHaveCount(0);
  const block = app.chat.assistants.last().getByTestId('code-block');
  await expect(block.locator('.shiki')).toBeVisible();
  await expect(block.locator('pre')).toHaveText(source);
  await expect(block.locator('.katex')).toHaveCount(0);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { document.documentElement.dataset.copied = text; } } });
  });
  await block.getByRole('button', { name: 'Copy', exact: true }).click();
  expect(await page.locator('html').getAttribute('data-copied')).toBe(source);
  await expect(block.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
  const colors: string[] = [];
  for (const theme of ['light', 'dark']) {
    await page.locator('html').evaluate((element, value) => { element.dataset.theme = value; }, theme);
    colors.push(await block.getByTestId('code-token').first().evaluate((element) => getComputedStyle(element).color));
    await block.screenshot({ path: testInfo.outputPath(`shiki-${theme}.png`) });
  }
  expect(colors[0]).not.toBe(colors[1]);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(async () => { const box = await page.locator('.sidebar').boundingBox(); return box!.x + box!.width; }).toBeLessThanOrEqual(0);
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await block.screenshot({ path: testInfo.outputPath('shiki-mobile.png') });
});

test('TeX documents show formulas, preserve the entire source and survive invalid or unfinished math', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  const source = String.raw`\documentclass{article}
\usepackage{amsmath,amssymb,amsthm}
\begin{document}
% $this comment is not a formula$
For $x\in\mathbb{R}$, \(y=x^2\), we have:
\[\frac{a}{b}=c\]
$$\sum_{i=1}^n x_i = 1$$
\end{document}`;
  await app.chat.ask('LaTeX:\n\n```tex\n' + source + '\n```\n\n**Still readable**');
  await expect(app.chat.stop).toHaveCount(0);
  const reply = app.chat.assistants.last();
  const block = reply.getByTestId('code-block');
  await expect(block.locator('.tex-preview .katex')).toHaveCount(4);
  await expect(block.locator('.tex-preview')).not.toContainText('documentclass');
  await expect(reply.locator('strong')).toHaveText('Still readable');
  for (const theme of ['light', 'dark']) {
    await page.locator('html').evaluate((element, value) => { element.dataset.theme = value; }, theme);
    await block.screenshot({ path: testInfo.outputPath(`tex-preview-${theme}.png`) });
  }
  await block.getByRole('button', { name: 'Source', exact: true }).click();
  await expect(block.locator('.shiki')).toBeVisible();
  await expect(block.locator('pre')).toHaveText(source);
  await block.getByRole('button', { name: 'Formulas', exact: true }).click();
  await expect(block.locator('.tex-preview .katex')).toHaveCount(4);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(async () => { const box = await page.locator('.sidebar').boundingBox(); return box!.x + box!.width; }).toBeLessThanOrEqual(0);
  await block.screenshot({ path: testInfo.outputPath('tex-preview-mobile.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await app.chat.ask('Invalid:\n\n```latex\n\\[\\frac{a}{\\]\n```\n\n**Still here**');
  await expect(app.chat.stop).toHaveCount(0);
  const invalid = app.chat.assistants.last();
  await expect(invalid.getByTestId('render-error')).toBeVisible();
  await expect(invalid.locator('pre')).toContainText('\\frac{a}{');
  await expect(invalid.locator('strong')).toHaveText('Still here');
});

test('Given a reply with an unclosed code fence, when it is shown during or after the stream, then the page still shows the code text', async ({
  page,
}) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Look ```python\nprint(1)');
  await expect(app.chat.assistants.last()).toContainText('print(1)');
  await expect(page.getByTestId('render-error')).toHaveCount(0);
});

test('a schedule keeps formulas inside cells and whole headers on desktop and mobile', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  const schedule = String.raw`План обучения.

| Неделя | Тема | Теория | Практика |
| --- | --- | --- | --- |
| 27 | **Действие на векторные пространства** (линейные группы). | Группы \(GL_n(F)\), \(SL_n(F)\), их детерминант и порядок (конечные поля). | Вычислить \(|GL_2(\mathbb F_3)|=(3^2-1)(3^2-3)=48\). |
| 28 | **Группы кватернионов и вращений.** | Кватернионы \(\mathbb H\), связь с \(SO(3)\) и \(SU(2)\). | Показать, что двойное покрытие \(SU(2)\to SO(3)\) имеет ядро \(\{\pm I\}\). |`;
  await app.chat.ask(schedule);
  await expect(app.chat.stop).toHaveCount(0);
  const reading = app.chat.assistants.last().locator('.reading');
  await expect(reading.locator('tbody tr')).toHaveCount(2);
  await expect(reading.locator('tbody td')).toHaveCount(8);
  await expect(reading.locator('td .math-inline')).toHaveCount(8);
  await expect(reading.getByTestId('katex-fallback')).toHaveCount(0);
  await expect(reading.locator('p').filter({ hasText: /^[.,;]$/ })).toHaveCount(0);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    if (width === 375) await expect.poll(async () => { const box = await page.locator('.sidebar').boundingBox(); return box!.x + box!.width; }).toBeLessThanOrEqual(0);
    const header = reading.getByRole('columnheader', { name: 'Неделя', exact: true });
    expect(await header.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    })).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (width === 375) {
      expect(await reading.locator('.table-scroll').evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
      await reading.locator('.table-scroll').evaluate((element) => { element.scrollLeft = element.scrollWidth; });
      expect(await reading.locator('.table-scroll').evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
      await reading.locator('.table-scroll').evaluate((element) => { element.scrollLeft = 0; });
    }
    await reading.screenshot({ path: testInfo.outputPath(`schedule-${width}.png`) });
  }
  await page.reload();
  await expect(reading.locator('tbody tr')).toHaveCount(2);
  await expect(reading.locator('td .math-inline')).toHaveCount(8);
});

test('formulas render before the rest of a streamed answer and keep punctuation in their paragraph', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('[[slow]]\n\nРассмотрим \\(\\frac{a+b}{c+d}\\), затем \\(x^2\\).\n\n' + 'Продолжаем объяснение с примерами. '.repeat(15));
  const reply = app.chat.assistants.last();
  await expect(reply.locator('.math-inline annotation').first()).toHaveText('\\frac{a+b}{c+d}');
  await expect(app.chat.stop).toBeVisible();
  await expect(reply.getByTestId('katex-fallback')).toHaveCount(0);
  await expect(reply.locator('p').filter({ hasText: /^[.,;]$/ })).toHaveCount(0);
  await reply.screenshot({ path: testInfo.outputPath('formula-during-stream.png') });
  await app.chat.stop.click();
  await expect(app.chat.stop).toHaveCount(0);
});

test('display equations have their own centered space and scroll within a narrow message', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Отдельная формула:\n\n\\[\\sum_{i=1}^{n} a_i^2 + \\sum_{i=1}^{n} b_i^2 + \\sum_{i=1}^{n} c_i^2 + \\sum_{i=1}^{n} d_i^2 = \\sum_{i=1}^{n}(a_i^2+b_i^2+c_i^2+d_i^2)\\]\n\nПродолжаем объяснение.');
  await expect(app.chat.stop).toHaveCount(0);
  const reading = app.chat.assistants.last().locator('.reading');
  const display = reading.locator('.math-display');
  await expect(display).toBeVisible();
  const bounds = await display.boundingBox();
  const formula = await display.locator('.katex-display > .katex').boundingBox();
  expect(Math.abs(formula!.x + formula!.width / 2 - bounds!.x - bounds!.width / 2)).toBeLessThan(2);
  await reading.screenshot({ path: testInfo.outputPath('display-desktop.png') });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(async () => { const box = await page.locator('.sidebar').boundingBox(); return box!.x + box!.width; }).toBeLessThanOrEqual(0);
  expect(await display.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await reading.screenshot({ path: testInfo.outputPath('display-mobile.png') });
});

test('inline formulas share the text baseline in paragraphs, lists and table cells', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask('Фактор-группа:\n\n\\(G/\\ker\\varphi\\) читается как фактор-группа \\(G\\) по ядру \\(\\varphi\\).\n\n1. \\(\\ker\\varphi\\) — **ядро**.\n2. Ядро — подгруппа в \\(G\\).\n\nДробь \\(\\frac{a}{b}\\), индекс \\(x_i^2\\).\n\n| Группа | Свойство |\n| --- | --- |\n| \\(SL_n(F)\\) | Подгруппа в \\(G\\). |');
  await expect(app.chat.stop).toHaveCount(0);
  const reading = app.chat.assistants.last().locator('.reading');
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    if (width === 375) await expect.poll(async () => { const box = await page.locator('.sidebar').boundingBox(); return box!.x + box!.width; }).toBeLessThanOrEqual(0);
    const baselines = await reading.locator('.math-inline').evaluateAll((formulas) => formulas.map((formula) => {
      const probe = document.createElement('span');
      probe.style.cssText = 'display:inline-block;width:0;height:0;padding:0;margin:0;vertical-align:baseline';
      formula.after(probe);
      const strut = formula.querySelector<HTMLElement>('.katex-html > .base > .strut')!;
      const formulaBaseline = strut.getBoundingClientRect().bottom + (parseFloat(getComputedStyle(strut).verticalAlign) || 0);
      const textBaseline = probe.getBoundingClientRect().top;
      probe.remove();
      return { tex: formula.querySelector('annotation')?.textContent, offset: formulaBaseline - textBaseline };
    }));
    await reading.screenshot({ path: testInfo.outputPath(`inline-baseline-${width}.png`) });
    for (const baseline of baselines) expect(Math.abs(baseline.offset), `${width}px: ${baseline.tex}`).toBeLessThan(1);
  }
});

test('indented equations keep following list items and headings outside math', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  await app.chat.ask(String.raw`Свойства меры:

2. **Счётная аддитивность**. Если \(A_i\) попарно не пересекаются, то
   \[
   \mu\!\Bigl(\bigcup_{i=1}^{\infty}A_i\Bigr)=\sum_{i=1}^{\infty}\mu(A_i).
   \]
3. **Монотонность**. Если \(A\subset B\), то \(\mu(A)\le\mu(B)\).

## Геометрические примеры

* **Отрезок** \([a,b]\subset\mathbb R\)
  \[
  \mu([a,b])=b-a.
  \]
* **Квадрат** \([0,1]^2\subset\mathbb R^2\)
  \[
  \mu([0,1]^2)=1.
  \]`);
  await expect(app.chat.stop).toHaveCount(0);
  const reading = app.chat.assistants.last().locator('.reading');
  await expect(reading.getByTestId('katex-fallback')).toHaveCount(0);
  await expect(reading.locator('ol > li')).toHaveCount(2);
  await expect(reading.locator('ul > li')).toHaveCount(2);
  await expect(reading.getByRole('heading', { name: 'Геометрические примеры' })).toBeVisible();
  await expect(reading.locator('li .math-display')).toHaveCount(3);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    if (width === 375) await expect.poll(async () => { const box = await page.locator('.sidebar').boundingBox(); return box!.x + box!.width; }).toBeLessThanOrEqual(0);
    await reading.screenshot({ path: testInfo.outputPath(`list-equations-${width}.png`) });
  }
  await page.reload();
  await expect(reading.getByTestId('katex-fallback')).toHaveCount(0);
  await expect(reading.locator('li .math-display')).toHaveCount(3);
});


test('literal dollars preserve prices, formulas and branching in both chats', async ({ page }, testInfo) => {
  const app = new AbrysApp(page);
  await app.startPractice();
  const source = String.raw`**$635.08** - текущая цена по данным Robinhood, диапазон **$633.39 - $651.84**.

Знак $, старое $x^2$. Формула \(x^2\).`;
  await app.chat.ask(source);
  await expect(app.chat.stop).toHaveCount(0);
  const reply = app.chat.assistants.last();
  await expect(reply.locator('strong')).toHaveText(['$635.08', '$633.39 - $651.84']);
  await expect(reply.locator('annotation')).toHaveText('x^2');
  await expect(reply).toContainText('Знак $, старое $x^2$.');
  await reply.screenshot({ path: testInfo.outputPath('literal-dollars.png') });
  await reply.locator('strong').first().click({ modifiers: ['Meta'] });
  await app.threads.ask(source);
  await expect(app.threads.panel.locator('.msg.assistant').last().locator('strong')).toHaveText(['$635.08', '$633.39 - $651.84']);
  await app.threads.closePanel.click();
  await page.reload();
  await expect(app.chat.assistants.last().locator('strong')).toHaveText(['$635.08', '$633.39 - $651.84']);
});
