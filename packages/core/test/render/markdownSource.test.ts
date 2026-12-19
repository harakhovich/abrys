import { expect, test } from 'bun:test';
import { prepareMarkdown } from '../../src/render/markdownSource';

test('normalizes explicit math while escaping literal dollars and preserving code', () => {
  const source = 'Группы \\(G\\), $H$.\n\n`\\(code\\) $20`\n\n```tex\n\\[a+b\\]\n```';
  expect(prepareMarkdown(source).text).toBe('Группы $G$, \\$H\\$.\n\n`\\(code\\) $20`\n\n```tex\n\\[a+b\\]\n```');
});

test('unfinished explicit math is left as readable text, without synthetic closures', () => {
  for (const source of [String.raw`Ответ: \(\frac{a}{b}`, String.raw`Ответ: \[x^2`, '$$x^2']) {
    expect(prepareMarkdown(source).mathByStart).toEqual({});
  }
  expect(prepareMarkdown('Цена $635.08, символ $, $x$').mathByStart).toEqual({});
});

test('escaped dollars and source positions survive normalization', () => {
  const source = String.raw`Цена \$20 и $635.08. Затем \(x\) и **term**.`;
  const prepared = prepareMarkdown(source);
  expect(prepared.text).toContain(String.raw`Цена \$20 и \$635.08.`);
  expect(prepared.sourceOffsets[prepared.text.indexOf('term')]).toBe(source.indexOf('term'));
  expect(prepared.sourceOffsets.at(-1)).toBe(source.length);
});

test('display math preserves list indentation and original positions', () => {
  const source = '2. Формула\n   \\[\n   x^2\n   \\]\n3. Следующий пункт';
  const prepared = prepareMarkdown(source);
  expect(prepared.text).toBe('2. Формула\n   $$\n   x^2\n   $$\n3. Следующий пункт');
  expect(prepareMarkdown('- Формула\n  \\[x^2\\]\n- Следующий пункт').text).toBe('- Формула\n  $$\n  x^2\n  $$\n- Следующий пункт');
  expect(prepared.sourceOffsets[prepared.text.indexOf('3. Следующий пункт')]).toBe(source.indexOf('3. Следующий пункт'));
});
