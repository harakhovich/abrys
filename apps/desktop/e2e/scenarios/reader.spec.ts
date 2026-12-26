import { expect, test, type Page } from '@playwright/test';
import { AbrysApp, openMessageSources } from '../pages/abrys';

function pdfFixture(count: number, scan = false, cover?: { heading?: string; title?: string; lowerPage?: number }) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' +
      count +
      ' /Kids [' +
      Array.from({ length: count }, (_, i) => 4 + 2 * i + ' 0 R').join(' ') +
      '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (let n = 1; n <= count; n++) {
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 792] /Rotate ' +
        (n === 4 ? 90 : 0) +
        ' /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
        (3 + 2 * n) +
        ' 0 R >>',
    );
    const chart = '0 0 1 rg 100 400 20 100 re f 1 0 0 rg 460 400 20 80 re f\n';
    const raster = 'q 200 0 0 120 100 300 cm BI /W 2 /H 1 /BPC 8 /CS /RGB /F /AHx ID 0000FFFF0000> EI Q\n';
    const body = scan
      ? raster
      : n === 1 && cover?.heading
        ? `BT /F1 30 Tf 40 720 Td (${cover.heading}) Tj /F1 12 Tf 0 -45 Td (A short introduction.) Tj 0 -24 Td (The remainder describes force.) Tj ET\n`
      : n === 3
        ? ''
        : n === 2
          ? chart
          : `BT /F1 20 Tf 40 ${n === cover?.lowerPage ? 190 : 720} Td (Page ` +
            n +
            ') Tj 0 -45 Td (' +
            (n === 80 ? 'Margin Margin' : 'Revenue Q2 USD') +
            ') Tj 0 -32 Td (North 32) Tj 0 -32 Td (South 12) Tj 390 0 Td (Other 99) Tj ET\n' +
            chart;
    objects.push('<< /Length ' + body.length + ' >>\nstream\n' + body + 'endstream');
  }
  objects.push(scan ? '<< >>' : cover ? `<< /Author (Ada Example)${cover.title ? ` /Title (${cover.title})` : ''} >>` : '<< /Title (A financial report) /Author (Ada Example) >>');
  let pdf = '%PDF-1.4\n';
  const lines = ['0000000000 65535 f '];
  objects.forEach((obj, i) => {
    lines.push(String(pdf.length).padStart(10, '0') + ' 00000 n ');
    pdf += i + 1 + ' 0 obj\n' + obj + '\nendobj\n';
  });
  const start = pdf.length;
  pdf +=
    'xref\n0 ' +
    lines.length +
    '\n' +
    lines.join('\n') +
    '\ntrailer\n<< /Size ' +
    lines.length +
    ' /Root 1 0 R /Info ' + objects.length + ' 0 R >>\nstartxref\n' +
    start +
    '\n%%EOF\n';
  return Buffer.from(pdf);
}

async function setup(page: Page) {
  const app = new AbrysApp(page);
  await app.startPractice();
  await page.getByTestId('new-project').click();
  await page.getByTestId('project-name').fill('Study');
  await page.getByTestId('project-submit').click();
  await page.getByTestId('project-tab-materials').click();
}
async function turn(page: Page, n: number) {
  const input = page.getByTestId('page-number');
  await input.fill(String(n));
  await input.press('Enter');
  await expect(page.locator('[data-page="' + n + '"] canvas')).toBeVisible();
  await expect(input).toHaveValue(String(n));
}

test('a PDF can take its name from the first page or a readable filename', async ({ page }) => {
  await setup(page);
  await page.getByTestId('material-file').setInputFiles([
    { name: 'scan_export_42.pdf', mimeType: 'application/pdf', buffer: pdfFixture(1, false, { heading: 'Principles of Mechanics', title: 'Microsoft Word - scan_export_42.docx' }) },
    { name: 'AnnualFinancialReport_2024.pdf', mimeType: 'application/pdf', buffer: pdfFixture(1, false, {}) },
  ]);
  await expect(page.getByTestId('material-status')).toHaveText(['Ready', 'Ready']);
  const materials = page.getByTestId('material-row');
  const cover = materials.getByRole('link', { name: 'Principles of Mechanics', exact: true });
  await expect(cover).toBeVisible();
  await expect(materials.getByRole('link', { name: 'Annual Financial Report 2024', exact: true })).toBeVisible();
  await cover.click();
  await expect(page.getByTestId('file-title')).toHaveText('Principles of Mechanics');
});

test('reader toolbar icon controls use shared icon buttons and keep search navigation', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await setup(page);
  await page.getByTestId('material-file').setInputFiles({
    name: 'toolbar.pdf', mimeType: 'application/pdf', buffer: pdfFixture(4),
  });
  await expect(page.getByTestId('material-status')).toHaveText('Ready');
  await page.getByTestId('material-row').getByTestId('read-book').click();
  await expect(page.locator('[data-page="1"] canvas')).toBeVisible();
  const rotate = page.getByTestId('rotate');
  await expect(rotate).toHaveAccessibleName('Rotate');
  await expect(rotate).toHaveAttribute('title', 'Rotate');
  await expect(rotate.locator('[data-icon="refresh"]')).toHaveCount(1);
  await rotate.click();
  await expect(page.locator('[data-page="1"] canvas')).toBeVisible();
  await page.getByTestId('find-toggle').click();
  await expect(page.getByTestId('find-field')).toBeVisible();
  await expect(page.getByLabel('Find in book')).toBeFocused();
  await page.getByLabel('Find in book').fill('North');
  await expect(page.getByRole('status').filter({ hasText: '1 / 2' })).toBeVisible();
  const previous = page.getByRole('button', { name: 'Previous match' });
  const next = page.getByRole('button', { name: 'Next match' });
  await expect(previous).toHaveAttribute('title', 'Previous match');
  await expect(next).toHaveAttribute('title', 'Next match');
  await expect(previous.locator('[data-icon="up"]')).toHaveCount(1);
  await expect(next.locator('[data-icon="down"]')).toHaveCount(1);
  await next.click();
  await expect(page.getByRole('status').filter({ hasText: '2 / 2' })).toBeVisible();
  await previous.click();
  await expect(page.getByRole('status').filter({ hasText: '1 / 2' })).toBeVisible();
  await page.getByLabel('Find in book').fill('zzzzqq');
  await expect(page.getByRole('status').filter({ hasText: 'No matches' })).toBeVisible();
  await expect(previous).toBeDisabled();
  await expect(next).toBeDisabled();
  await page.getByTestId('find-clear').click();
  await expect(page.getByTestId('find-field')).toBeVisible();
  await page.getByTestId('page-number').click();
  await expect(page.getByTestId('find-field')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 810 });
  await expect(rotate).toBeVisible();
  await expect(page.getByTestId('find-toggle')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
});

test('PDF navigation, bounded rendering, literal search, crop and reload', async ({ page }, info) => {
  await setup(page);
  const buffer = pdfFixture(100);
  await page.getByTestId('material-file').setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer });
  const started = Date.now();
  await page.getByTestId('material-row').getByTestId('read-book').click();
  await expect(page.locator('[data-page="1"] canvas')).toBeVisible();
  const first = Date.now() - started;
  const times = [];
  const samples: number[] = [];
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  for (const n of [80, 10, 75, 20, 70, 30, 65, 40, 60, 1]) {
    const start = Date.now();
    await turn(page, n);
    await expect(page.locator('[data-page="' + n + '"] .reader-text-layer')).toContainText('Page ' + n);
    times.push(Date.now() - start);
    samples.push(
      (await session.send('Performance.getMetrics')).metrics.find((m) => m.name === 'JSHeapUsedSize')!.value,
    );
    expect(await page.locator('.book-paper canvas').count()).toBeLessThanOrEqual(4);
  }
  const time = Date.now();
  await page.getByTestId('find-toggle').click();
  await expect(page.getByTestId('find-field')).toBeVisible();
  await expect(page.getByLabel('Find in book')).toBeFocused();
  await page.getByTestId('page-number').click();
  await expect(page.getByTestId('find-field')).toHaveCount(0);
  await page.keyboard.press('Control+f');
  await expect(page.getByTestId('find-field')).toBeVisible();
  await page.getByLabel('Find in book').fill('margin');
  await expect(page.getByRole('status').filter({ hasText: '1 / 2' })).toBeVisible();
  await expect(page.locator('[data-current]')).toBeVisible();
  const x = (await page.locator('[data-current]').boundingBox())!.x;
  await page.getByRole('button', { name: 'Next match' }).click();
  await expect.poll(async () => (await page.locator('[data-current]').boundingBox())?.x).toBeGreaterThan(x);
  const metrics = { first, times, search: Date.now() - time, bytes: buffer.length, peakHeap: Math.max(...samples) };
  await (await import('node:fs/promises')).writeFile(info.outputPath('metrics.json'), JSON.stringify(metrics));
  await info.attach('reader-metrics', { body: JSON.stringify(metrics), contentType: 'application/json' });
  await page.getByTestId('find-clear').click();
  await page.getByTestId('page-number').click();
  await expect(page.getByTestId('find-field')).toHaveCount(0);
  await turn(page, 2);
  await page.getByTestId('rotate').click();
  await page.getByLabel('Zoom').selectOption('1.25');
  await page.getByTestId('reader-actions').selectOption('select-region');
  const crop = page.locator('[data-page="2"] [data-testid=crop]');
  await expect(crop).toBeVisible();
  await crop.evaluate((node) => node.scrollIntoView({ block: 'start' }));
  const r = (await crop.boundingBox())!;
  expect(r.y).toBeGreaterThan(0);
  await page.mouse.move(r.x + r.width * 0.45, r.y + r.height * 0.1);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * 0.7, r.y + r.height * 0.4, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.book-preview')).toBeVisible();
  const colors = await page.locator('.book-preview').evaluate(async (image) => {
    const img = image as HTMLImageElement;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(img, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let red = 0,
      blue = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i]! > 220 && pixels[i + 2]! < 30) red++;
      if (pixels[i + 2]! > 220 && pixels[i]! < 30) blue++;
    }
    return { red, blue };
  });
  expect(colors.red).toBe(0);
  expect(colors.blue).toBeGreaterThan(100);
  await page.getByTestId('thread-composer').fill('Which bar?');
  await page.getByTestId('thread-send').click();
  await expect(page.getByTestId('thread-message')).toHaveCount(2);
  await expect(page.getByTestId('book-pin')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('pdf.png') });
  await page.reload();
  await expect(page.locator('.book-preview')).toBeVisible();
  await expect(page.getByLabel('Zoom')).toHaveValue('1.25');
  await expect(page.getByTestId('page-number')).toHaveValue('2');
  await expect(page).toHaveURL(/discussion=/);
  await page.getByTestId('thread-close').click();
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.getByLabel('Zoom').selectOption('2');
  await page.getByTestId('rotate').click();
  await page.getByTestId('rotate').click();
  await turn(page, 1);
  await page.getByTestId('discussions').click();
  await page.getByTestId('thread-open').click();
  await expect(page.locator('[data-page="2"] .book-region')).toBeInViewport({ ratio: 0.35 });
  await expect(page.getByTestId('thread-message').first()).toHaveText(/Which bar/);
  const old = page.url();
  const titleMenu = page.getByTestId('actions-menu');
  await titleMenu.selectOption('rename');
  await page.getByLabel('File title').fill('My report');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('file-title')).toHaveText('My report');
  await page.reload();
  await expect(page.getByTestId('file-title')).toHaveText('My report');
  await page.getByTestId('project-link').click();
  await page.getByTestId('project-tab-materials').click();
  const row = page.getByTestId('material-row');
  await expect(row.getByTestId('read-book')).toHaveText('My report');
  await expect(row.locator('.material-author')).toHaveText('Ada Example');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('actions-menu').selectOption('delete');
  await expect(page.getByTestId('material-row')).toHaveCount(0);
  await page.goto(old);
  await expect(page.getByTestId('thread-anchor')).toContainText('Original unavailable');
  await expect(page.locator('.book-preview')).toBeVisible();
  await expect(page.getByTestId('thread-message').first()).toHaveText(/Which bar/);
});

test('discussion marks stay beside their PDF passages as the book scrolls', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await setup(page);
  await page.getByTestId('material-file').setInputFiles({
    name: 'annotations.pdf', mimeType: 'application/pdf', buffer: pdfFixture(8, false, { lowerPage: 7 }),
  });
  await expect(page.getByTestId('material-status')).toHaveText('Ready');
  await page.getByTestId('material-row').getByTestId('read-book').click();
  const slot = (n: number) => page.locator(`[data-page="${n}"]`);
  const mark = (n: number) => page.locator(`[data-discussion-page="${n}"]`).getByTestId('book-pin');
  const scrollTo = async (n: number) => {
    await slot(n).evaluate((node) => {
      node.closest('.book-scroll')!.scrollTop = (node as HTMLElement).offsetTop;
    });
    await expect(page.getByTestId('page-number')).toHaveValue(String(n));
  };
  for (const n of [1, 7]) {
    await scrollTo(n);
    const passage = slot(n).locator('.reader-text-layer').getByText('North 32', { exact: true });
    await passage.scrollIntoViewIfNeeded();
    await passage.evaluate((element) => {
      const text = element.firstChild!;
      window.getSelection()!.setBaseAndExtent(text, 0, text, text.textContent!.length);
    });
    await page.getByTestId('ask-selection').click();
    await page.getByTestId('thread-composer').fill(`Question on page ${n}`);
    await page.getByTestId('thread-send').click();
    await expect(mark(n)).toHaveCount(1);
    await page.getByTestId('thread-stop').click();
    await page.getByTestId('thread-close').click();
    await expect(mark(n)).toBeInViewport({ ratio: 1 });
  }
  await scrollTo(1);
  await expect(mark(1)).toBeInViewport({ ratio: 1 });
  await expect(mark(7)).toHaveCount(0);
  const quote = slot(1).locator('.reader-text-layer').getByText('North 32', { exact: true });
  const pin = mark(1);
  expect(Math.abs((await pin.boundingBox())!.y - (await quote.boundingBox())!.y)).toBeLessThan(12);
  await page.setViewportSize({ width: 390, height: 810 });
  await expect.poll(() => page.locator('.sidebar').evaluate((node) => node.getBoundingClientRect().right)).toBeLessThanOrEqual(0);
  await page.getByLabel('Zoom').selectOption('2');
  await scrollTo(1);
  const reader = page.getByTestId('book-scroll');
  await expect(reader.getByTestId('book-pin')).toHaveCount(0);
  await expect.poll(() => reader.evaluate((scroll) => scroll.scrollWidth - scroll.clientWidth)).toBeGreaterThan(100);
  const rail = page.locator('.book-discussion-rail');
  const railBounds = (await rail.boundingBox())!;
  const readerBounds = (await reader.boundingBox())!;
  expect(railBounds.width).toBeLessThanOrEqual(44);
  expect(railBounds.x + railBounds.width).toBe(readerBounds.x);
  await slot(1).locator('.book-paper').evaluate((paper: HTMLElement) => { paper.style.zIndex = '10'; });
  for (const fraction of [0, 0.5, 1]) {
    await reader.evaluate((scroll, part) => {
      scroll.scrollLeft = (scroll.scrollWidth - scroll.clientWidth) * part;
    }, fraction);
    await expect(pin).toBeInViewport({ ratio: 1 });
    await expect.poll(() => pin.evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })).toBe(true);
    expect(await rail.boundingBox()).toEqual(railBounds);
    const pinBounds = (await pin.boundingBox())!;
    expect(pinBounds.x).toBeGreaterThanOrEqual(railBounds.x);
    expect(pinBounds.x + pinBounds.width).toBeLessThanOrEqual(readerBounds.x);
    expect(Math.abs((await pin.boundingBox())!.y - (await quote.boundingBox())!.y)).toBeLessThan(12);
  }
  const top = (await pin.boundingBox())!.y;
  await reader.evaluate((scroll) => { scroll.scrollTop += 48; });
  await expect.poll(async () => Math.round(top - (await pin.boundingBox())!.y)).toBe(48);
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await expect(slot(1).locator('.book-paper')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.mouse.move(1, 1);
  await expect(pin).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(pin.locator('[data-icon="thread"]')).toHaveCSS('color', 'rgb(180, 180, 180)');
  await pin.hover();
  await expect(pin).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.07)');
  await page.screenshot({ path: info.outputPath('anchored-pin-narrow.png') });
  await pin.click();
  await page.mouse.move(1, 1);
  await expect(pin).toHaveAttribute('aria-current', 'true');
  await expect(pin).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.1)');
  await expect(pin.locator('[data-icon="thread"]')).toHaveCSS('color', 'rgb(180, 180, 180)');
  await expect(page.getByTestId('thread-message').first()).toHaveText(/Question on page 1/);
  await page.getByTestId('thread-close').click();
  await scrollTo(5);
  await page.locator('.book-reader > .topbar').getByRole('button', { name: 'All threads' }).click();
  const list = page.getByTestId('thread-list');
  await expect(list.getByTestId('thread-open')).toHaveCount(2);
  await list.getByTestId('thread-open').filter({ hasText: 'Question on page 7' }).click();
  await expect(page.getByTestId('page-number')).toHaveValue('7');
  const lowerQuote = slot(7).locator('.reader-text-layer').getByText('North 32', { exact: true });
  await expect(lowerQuote).toBeInViewport({ ratio: 0.95 });
  await expect(slot(7).locator('.book-mark')).toBeInViewport({ ratio: 0.95 });
  await expect(page.getByTestId('thread-message').first()).toHaveText(/Question on page 7/);
  await scrollTo(7);
  await expect(lowerQuote).not.toBeInViewport();
  await page.getByTestId('thread-back').click();
  await expect(list.getByTestId('thread-open')).toHaveCount(2);
  await list.getByTestId('thread-open').filter({ hasText: 'Question on page 1' }).click();
  await expect(quote).toBeInViewport({ ratio: 0.95 });
  await expect(page.getByTestId('thread-message').first()).toHaveText(/Question on page 1/);
});

test('second quote, independent book drafts, discussion, chat and citation', async ({ page }, info) => {
  const app = new AbrysApp(page);
  await setup(page);
  await page.getByTestId('material-file').setInputFiles([
    {
      name: 'letter.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# A letter\n\nThe witness said peace. The author disputes peace.'),
    },
    { name: 'other.txt', mimeType: 'text/plain', buffer: Buffer.from('Capital risk') },
  ]);
  await expect(page.getByTestId('material-status')).toHaveText(['Ready', 'Ready']);
  const material = (title: string) => page.getByTestId('material-row').getByRole('link', { name: title, exact: true });
  const book = material('A letter');
  await expect(page.getByTestId('sidebar-document')).toHaveCount(0);
  await book.click();
  const text = page.locator('.book-prose [data-src-start]').filter({ hasText: 'The witness' }).last();
  await text.evaluate((el) => {
    const node = el.firstChild!;
    const start = node.textContent!.lastIndexOf('peace');
    window.getSelection()!.setBaseAndExtent(node, start, node, start + 5);
  });
  await page.getByTestId('ask-selection').click();
  await expect(page.getByTestId('thread-anchor')).toHaveText('peace');
  await page.getByTestId('thread-composer').fill('Who disputes this?');
  await page.getByTestId('project-link').click();
  await page.getByTestId('project-tab-materials').click();
  await material('other').click();
  await expect(page.locator('.book-plain')).toHaveText('Capital risk');
  await page.getByTestId('project-link').click();
  await page.getByTestId('project-tab-materials').click();
  await book.click();
  await expect(page.getByTestId('thread-composer')).toHaveValue('Who disputes this?');
  await page.getByTestId('thread-send').click();
  await expect(page.getByTestId('thread-message')).toHaveCount(2);
  await expect(page.getByTestId('book-pin')).toHaveCount(1);
  await expect(page.getByTestId('thread-message').last()).toContainText('Echo:');
  await page.screenshot({ path: info.outputPath('letter.png') });
  await page.getByTestId('thread-close').click();
  await page.getByTestId('book-pin').click();
  await expect(page.getByTestId('thread-message')).toHaveCount(2);
  await page.getByTestId('thread-close').click();
  await text.evaluate(el => {
    const node = el.firstChild!;
    const start = node.textContent!.lastIndexOf('peace');
    window.getSelection()!.setBaseAndExtent(node, start, node, start + 5);
  });
  await page.getByTestId('ask-selection').click();
  await page.getByTestId('thread-composer').fill('What did the witness say?');
  await page.getByTestId('thread-send').click();
  await expect(page.getByTestId('book-pin')).toHaveText('2');
  await expect(page.getByTestId('thread-stop')).toHaveCount(0);
  await page.getByTestId('thread-close').click();
  await page.getByTestId('book-pin').click();
  await expect(page.getByTestId('thread-list').getByTestId('thread-open')).toHaveCount(2);
  await page.getByTestId('thread-open').filter({ hasText: 'Who disputes this?' }).click();
  await expect(page.getByTestId('thread-message').first()).toHaveText(/Who disputes this/);
  await page.getByTestId('thread-back').click();
  await expect(page.getByTestId('thread-list').getByTestId('thread-open')).toHaveCount(2);
  await page.getByTestId('thread-close').click();
  await expect(page.getByTestId('thread-panel')).toHaveCount(0);
  await page.getByTestId('discussions').click();
  await expect(page.getByTestId('thread-open')).toHaveCount(2);
  page.once('dialog', dialog => dialog.accept());
  await page.getByTestId('thread-item').filter({ hasText: 'What did the witness say?' })
    .getByTestId('thread-item-actions').selectOption('delete');
  await expect(page.getByTestId('thread-open')).toHaveCount(1);
  await page.getByTestId('thread-open').click();
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByTestId('thread-actions').selectOption('delete');
  await expect(page.getByTestId('thread-panel')).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByTestId('thread-actions').selectOption('delete');
  await expect(page.getByTestId('thread-panel')).toHaveCount(0);
  await expect(page.getByTestId('book-pin')).toHaveCount(0);
  await app.settings.open();
  await page.getByTestId('tab-appearance').click();
  await app.settings.theme.selectOption('dark');
  await page.getByTestId('close-settings').click();
  await page.setViewportSize({ width: 390, height: 810 });
  await expect
    .poll(async () => {
      const bounds = await page.locator('.sidebar').boundingBox();
      return bounds!.x + bounds!.width;
    })
    .toBeLessThanOrEqual(0);
  await expect(page.getByTestId('book-tab-chat')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('dark-narrow.png') });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.getByTestId('book-tab-chat').click();
  await expect(page.getByTestId('book-tab-chat')).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('composer').fill('A draft about peace');
  await page.getByTestId('book-tab-document').click();
  await expect(page.locator('.book-prose')).toBeVisible();
  await page.getByTestId('book-tab-chat').click();
  await expect(page.getByTestId('composer')).toHaveValue('A draft about peace');
  await expect(page.getByTestId('sidebar-document')).toHaveCount(0);
  await page.getByTestId('composer').fill('Who disputes peace?');
  await page.getByTestId('composer').press('Enter');
  await expect(page.getByTestId('file-title')).toHaveText('A letter');
  await expect(page.getByTestId('create-document')).toHaveCount(0);
  await openMessageSources(page);
  await expect(page.getByTestId('citation').first()).toBeVisible();
  await expect(page.getByTestId('stop')).toHaveCount(0);
  await page.getByTestId('composer').fill('[[slow]] What does the witness say about peace?');
  await page.getByTestId('composer').press('Enter');
  await page.getByTestId('book-tab-document').click();
  await expect(page.getByTestId('book-tab-unread')).toBeVisible();
  await page.getByTestId('book-tab-chat').click();
  await expect(page.getByTestId('book-tab-unread')).toHaveCount(0);
  await expect(page.getByTestId('assistant-message')).toHaveCount(2);
  await expect(page.getByTestId('file-title')).toHaveText('A letter');
  await expect(page.getByTestId('create-document')).toHaveCount(0);
  const sidebarBooks = page.getByTestId('sidebar-document');
  await expect(sidebarBooks).toHaveCount(1);
  await page.getByTestId('book-tab-document').click();
  await sidebarBooks.getByRole('link', { name: 'A letter', exact: true }).click();
  await expect(page.getByTestId('book-tab-chat')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('sidebar').getByTestId('chat-link').filter({ hasText: 'A letter' })).toHaveCount(0);
  await openMessageSources(page);
  await page.getByTestId('citation').last().click();
  await expect(page.locator('[data-current]')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('composer')).toBeVisible();
  await expect(page.getByTestId('book-tab-chat')).toHaveAttribute('aria-selected', 'true');
});

test('a PDF question opens its citation and starts a side chat from the cited passage', { tag: '@release-gate' }, async ({ page }) => {
  const app = new AbrysApp(page);
  await setup(page);
  await page.getByTestId('material-file').setInputFiles({
    name: 'report.pdf',
    mimeType: 'application/pdf',
    buffer: pdfFixture(2),
  });
  await expect(page.getByTestId('material-status')).toHaveText('Ready');
  await page.getByTestId('material-row').getByTestId('read-book').click();
  await turn(page, 2);

  await page.getByTestId('book-tab-chat').click();
  await app.chat.ask('What does the report say about North 32?');
  const answer = app.chat.assistants.last();
  await expect(answer).toContainText('North 32');
  await expect(app.chat.stop).toHaveCount(0);
  await openMessageSources(answer);
  await answer.getByTestId('citation').click();

  await expect(page.getByTestId('book-tab-document')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('page-number')).toHaveValue('1');
  await expect(page.locator('[data-page="1"] [data-current]')).toBeVisible();
  const passage = page.locator('[data-page="1"] .reader-text-layer').getByText('North 32', { exact: true });
  await passage.scrollIntoViewIfNeeded();
  await passage.evaluate((element) => {
    const text = element.firstChild!;
    window.getSelection()!.setBaseAndExtent(text, 0, text, text.textContent!.length);
  });
  await page.getByTestId('ask-selection').click();
  await expect(app.threads.anchor).toHaveText('North 32');

  const followUp = 'How does North compare with South?';
  await app.threads.ask(followUp);
  await expect(app.threads.messages.first()).toContainText(followUp);
  await app.threads.closePanel.click();
  await page.getByTestId('book-pin').click();
  await expect(app.threads.anchor).toHaveText('North 32');
  await expect(app.threads.messages).toHaveCount(2);
});

test('book chat skips an automatic lookup, searches after a question, and opens its citation', async ({ page }) => {
  await setup(page);
  await page.getByTestId('material-file').setInputFiles({
    name: 'field-notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Field notes\n\nThe red fox crosses the meadow at dusk.'),
  });
  await expect(page.getByTestId('material-status')).toHaveText('Ready');

  await page.getByTestId('material-row').getByTestId('read-book').click();
  await expect(page.getByTestId('book-tab-document')).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('book-tab-chat').click();
  await expect(page.getByTestId('assistant-message')).toHaveCount(0);
  await expect(page.getByTestId('response-pending')).toHaveCount(0);

  type BookSearchStats = {
    lookupCount: number;
    toolCalls: string[];
    tutorCalls: number;
    firstTutorLookupStart: number | null;
    firstTutorLookupEnd: number | null;
    followUpLookupStart: number | null;
    followUpLookupEnd: number | null;
  };
  const instrumentation = await page.evaluateHandle(async () => {
    const { ctx } = await import('/src/app.ts');
    const provider = ctx.providers.get('mock');
    const state = {
      lookupCount: 0,
      toolCalls: [] as string[],
      tutorCalls: 0,
      firstTutorLookupStart: null as number | null,
      firstTutorLookupEnd: null as number | null,
      followUpLookupStart: null as number | null,
      followUpLookupEnd: null as number | null,
    };
    const originalSelect = ctx.db.select.bind(ctx.db);
    ctx.db.select = async (sql, params) => {
      if (/chunks_fts|chunk_vectors/.test(sql)) state.lookupCount++;
      return originalSelect(sql, params);
    };
    const originalChat = provider.chat.bind(provider);
    provider.chat = async function* (request) {
      const lastUser = [...request.messages].reverse().find((message) => message.role === 'user')?.content ?? '';
      const isTutor = request.metadata?.task === 'tutor';
      const isFollowUp = isTutor && lastUser.includes('Can you say that again?');
      if (isTutor) {
        state.tutorCalls++;
        if (isFollowUp) state.followUpLookupStart = state.lookupCount;
        else if (state.firstTutorLookupStart === null) state.firstTutorLookupStart = state.lookupCount;
      }
      if (isFollowUp) {
        yield { type: 'delta' as const, text: 'Echo: The history already answers this.' };
        yield { type: 'done' as const, finishReason: 'stop' as const };
        state.followUpLookupEnd = state.lookupCount;
        return;
      }
      try {
        for await (const chunk of originalChat(request)) {
          if (chunk.type === 'tool_call') state.toolCalls.push(chunk.call.name);
          yield chunk;
        }
      } finally {
        if (isTutor) state.firstTutorLookupEnd = state.lookupCount;
      }
    };
    return state;
  });

  await page.getByTestId('composer').fill('Where does the fox cross?');
  await page.getByTestId('composer').press('Enter');
  await expect(page.getByTestId('assistant-message')).toHaveCount(1);
  await openMessageSources(page);
  await expect(page.getByTestId('citation').first()).toBeVisible();
  await expect(page.getByTestId('stop')).toHaveCount(0);
  const firstStats = await instrumentation.evaluate((state: BookSearchStats) => ({ ...state }));
  expect(firstStats.tutorCalls).toBeGreaterThanOrEqual(2);
  expect(firstStats.firstTutorLookupStart).toBe(0);
  expect(firstStats.firstTutorLookupEnd).toBeGreaterThan(0);
  expect(firstStats.toolCalls).toEqual(['search_document']);

  await page.getByTestId('composer').fill('Can you say that again?');
  await page.getByTestId('composer').press('Enter');
  await expect(page.getByTestId('assistant-message')).toHaveCount(2);
  await expect(page.getByTestId('assistant-message').last()).toContainText('The history already answers this.');
  const finalStats = await instrumentation.evaluate((state: BookSearchStats) => ({ ...state }));
  expect(finalStats.tutorCalls).toBe(firstStats.tutorCalls + 1);
  expect(finalStats.followUpLookupStart).toBe(finalStats.followUpLookupEnd);
  expect(finalStats.lookupCount).toBe(firstStats.lookupCount);
  expect(finalStats.toolCalls).toEqual(['search_document']);

  await page.getByTestId('citation').first().click();
  await expect(page.getByTestId('book-tab-document')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-current]')).toBeVisible();
  await expect(page.locator('.book-prose')).toContainText('The red fox crosses the meadow at dusk.');
});

test('an unreadable PDF does not block the next file or image-only reading', async ({ page }) => {
  await setup(page);
  await page.getByTestId('material-file').setInputFiles([
    { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.6 invalid') },
    { name: 'scan.pdf', mimeType: 'application/pdf', buffer: pdfFixture(1, true) },
  ]);
  const broken = page.getByTestId('material-row').filter({ has: page.getByRole('link', {name:'broken', exact:true}) });
  await expect(broken.locator('.material-status.error')).toBeVisible();
  const scan = page.getByTestId('material-row').filter({ has: page.getByRole('link', {name:'scan', exact:true}) });
  await expect(scan.locator('.material-status.needs_ocr')).toBeVisible();
  await scan.getByTestId('read-book').click();
  await expect(page.locator('.book-paper canvas')).toBeVisible();
  await expect(page.getByText(/No text layer/)).toBeVisible();
  await page.getByTestId('reader-actions').selectOption('select-region');
  await expect(page.getByTestId('crop')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('crop')).toHaveCount(0);
  await expect(page.getByTestId('book-pin')).toHaveCount(0);
});

test('a selected passage opens a discussion with Cmd-click', async ({ page }) => {
  await setup(page);
  await page.getByTestId('material-file').setInputFiles({
    name: 'passage.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# A letter about peace\n\nThe witness disputes peace and the treaty.'),
  });
  await page.getByTestId('material-row').getByTestId('read-book').click();
  const text = page.locator('.book-prose [data-src-start]').filter({ hasText: 'witness' }).last();
  await text.evaluate((el) => {
    const node = el.firstChild!;
    const start = node.textContent!.indexOf('witness');
    window.getSelection()!.setBaseAndExtent(node, start, node, start + 7);
  });
  await expect(page.getByTestId('ask-selection')).toBeVisible();
  await page.keyboard.down('Meta');
  await page.locator('.book-scroll').click({ position: { x: 120, y: 120 } });
  await page.keyboard.up('Meta');
  await expect(page.getByTestId('thread-panel')).toBeVisible();
  await expect(page.getByTestId('thread-anchor')).toHaveText('witness');
});

test('formula selection preserves original TeX and cancels without a thread', async ({ page }) => {
  await setup(page);
  await page
    .getByTestId('material-file')
    .setInputFiles({
      name: 'math.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('We complete the square. Substitute \\(u=x+1\\) before integrating.'),
    });
  await page.getByTestId('material-row').getByTestId('read-book').click();
  await expect(page.getByTestId('katex')).toBeVisible();
  const formula = page.locator('.book-prose .math-inline .katex-html');
  await formula.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
  });
  await page.getByTestId('ask-selection').click();
  await expect(page.getByTestId('thread-anchor')).toHaveText('\\(u=x+1\\)');
  await page.getByTestId('thread-close').click();
  await expect(page.getByTestId('book-pin')).toHaveCount(0);
});

test('existing book chats stay with their material and old links open the exact conversation', async ({ page }) => {
  await setup(page);
  await page.getByTestId('material-file').setInputFiles({
    name: 'reference.txt', mimeType: 'text/plain', buffer: Buffer.from('A shared document about vector spaces.'),
  });
  await page.getByTestId('material-row').getByTestId('read-book').click();
  await expect(page.getByTestId('file-title')).toHaveText('reference');
  const ids = await page.evaluate(async () => {
    const [, , projectId, , materialId] = location.pathname.split('/');
    const appModule = '/src/app.ts';
    const { reader } = await import(appModule);
    const document = reader(projectId, materialId);
    const first = await document.startChat();
    const second = await document.startChat();
    return { first: first.id as string, second: second.id as string };
  });
  const app = new AbrysApp(page);
  await page.getByTestId('project-link').click();
  await page.getByTestId('project-chat').click();
  await app.chat.ask('A regular project chat');
  await expect(app.chat.assistants).toContainText('Echo:');
  await page.goto(`/chats/${ids.first}`);
  await expect(page.getByTestId('book-tab-chat')).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(new RegExp(`/read/.*chatId=${ids.first}`));
  const projectRows = page.getByTestId('sidebar').locator('.project-nested-chats');
  await expect(projectRows.getByTestId('sidebar-document')).toHaveCount(1);
  await expect(projectRows.getByTestId('sidebar-document')).toBeVisible();
  await expect(projectRows.getByText(/^Materials(?: ·|$)/)).toHaveCount(0);
  await expect(projectRows.getByTestId('chat-link')).toHaveText('A regular project chat');
  const selector = page.getByRole('combobox', { name: 'Conversations' });
  await expect(selector).toHaveValue(ids.first);
  await selector.selectOption(ids.second);
  await expect(page).toHaveURL(new RegExp(`chatId=${ids.second}`));
  await page.getByTestId('book-tab-document').click();
  await page.getByTestId('project-link').click();
  await page.getByTestId('project-tab-materials').click();
  await expect(page.getByTestId('material-row')).toHaveCount(1);
  await page.getByTestId('project-tab-chats').click();
  await expect(page.getByTestId('project-chat-row').getByTestId('chat-link')).toHaveText('A regular project chat');
  await expect(page.getByTestId('material-row')).toHaveCount(0);
  await page.getByTestId('project-tab-materials').click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('actions-menu').selectOption('delete');
  await expect(page.getByTestId('material-row')).toHaveCount(0);
  await page.getByTestId('project-tab-chats').click();
  await expect(page.getByTestId('project-chat-row')).toHaveCount(3);
  await page.goto(`/chats/${ids.second}`);
  await expect(page.getByRole('status')).toContainText('Original unavailable');
});
