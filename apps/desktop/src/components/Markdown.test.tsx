// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MarkdownRenderer } from './Markdown';

afterEach(cleanup);

const labels = { failed: 'Could not draw', diagramLater: 'later' };

describe('MarkdownRenderer', () => {
  it('preserves in-page links alongside confirmed web citations', () => {
    render(<MarkdownRenderer {...labels} text="[Section](#reference) and [Conversation](/chats/chat?threadId=side) and [Docs](https://example.com/docs) and [Invented](https://invalid.example/)" sourceUrls={['https://example.com/docs']} />);
    expect(screen.getByRole('link', { name: 'Section' }).getAttribute('href')).toBe('#reference');
    expect(screen.getByRole('link', { name: 'Conversation' }).getAttribute('href')).toBe('/chats/chat?threadId=side');
    expect(screen.getByRole('link', { name: 'Docs' }).getAttribute('href')).toBe('https://example.com/docs');
    expect(screen.queryByRole('link', { name: 'Invented' })).toBeNull();
  });

  it('does not create script tags or onerror handlers from model text', () => {
    const { container } = render(
      <MarkdownRenderer
        text={'<script>alert(1)</script><img src=x onerror=alert(1)>'}
        failed="failed"
        diagramLater="later"
      />,
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('[onerror]')).toBeNull();
  });

  it('shows the source when a diagram spec is invalid', async () => {
    render(<MarkdownRenderer text={'```vega-lite\nnot JSON\n```'} failed="Could not draw" diagramLater="later" />);
    expect((await screen.findByTestId('render-error')).textContent).toContain('not JSON');
  });

  it('keeps currencies, dollar mentions and legacy single-dollar notation readable', () => {
    const text = String.raw`* **~ $633.64** (-7.75 / -1.21% за день)
* **$635.08** - текущая цена по данным Robinhood, дневной диапазон **$633.39 - $651.84**
* **$641.39** закрытие, **$645.20** - последняя котировка

Разброс в $633-$645. Сам знак $, старое $x^2$. Формула \(x^2\).`;
    const { container } = render(<MarkdownRenderer {...labels} text={text} />);
    expect([...container.querySelectorAll('strong')].map((node) => node.textContent)).toEqual([
      '~ $633.64', '$635.08', '$633.39 - $651.84', '$641.39', '$645.20',
    ]);
    expect(container.textContent).toContain('текущая цена по данным Robinhood, дневной диапазон');
    expect(container.textContent).toContain('Сам знак $, старое $x^2$.');
    expect(container.querySelectorAll('.math-inline')).toHaveLength(1);
    expect(container.querySelector('annotation')?.textContent).toBe('x^2');
  });

  it('preserves every prefix of streamed currency and a literal dollar mention', () => {
    const text = 'Цена $635.08 и знак $, затем $651.84.';
    const { container, rerender } = render(<MarkdownRenderer {...labels} text="" streaming />);
    for (let end = 1; end <= text.length; end++) {
      rerender(<MarkdownRenderer {...labels} text={text.slice(0, end)} streaming />);
      expect(container.textContent).toBe(text.slice(0, end).trimEnd());
      expect(container.querySelector('.math-inline')).toBeNull();
    }
  });

  it('supports a literal dollar inside explicit math and keeps later prose intact', () => {
    const { container } = render(<MarkdownRenderer {...labels} text={String.raw`Цена $5; \(\text{price } \$5\), **дальше**.`} />);
    expect(container.querySelector('annotation')?.textContent).toBe(String.raw`\text{price } \$5`);
    expect(container.querySelector('[data-testid="katex-fallback"]')).toBeNull();
    expect(container.querySelector('strong')?.textContent).toBe('дальше');
  });

  it('keeps invalid closed TeX readable and preserves subsequent Markdown', () => {
    const { container } = render(<MarkdownRenderer {...labels} text={String.raw`\(\frac{a}{\), **дальше $20**.`} />);
    expect(container.querySelector('[data-testid="katex-fallback"]')?.textContent).toContain(String.raw`\frac{a}{`);
    expect(container.querySelector('strong')?.textContent).toBe('дальше $20');
  });

  it('keeps inline formulas, commas and surrounding emphasis in one paragraph', () => {
    const { container } = render(<MarkdownRenderer {...labels} text={String.raw`Группы \(GL_n(F)\), \(SL_n(F)\), **их порядок** и \(SO(3)\).`} />);
    expect(container.querySelectorAll('p')).toHaveLength(1);
    const paragraph = container.querySelector('p')!;
    expect(paragraph.querySelectorAll('.math-inline')).toHaveLength(3);
    expect(paragraph.querySelector('strong')?.textContent).toBe('их порядок');
    expect([...paragraph.querySelectorAll('.math-inline')].map((node) => node.textContent?.slice(-1))).toEqual([',', ',', '.']);
  });

  it('keeps table rows and cells intact around formulas, including literal vertical bars', () => {
    const text = String.raw`| Неделя | Тема | Задание |
| --- | --- | --- |
| 27 | **Линейные группы.** \(GL_n(F)\), \(SL_n(F)\). | Вычислить \(|G|=48\). |
| 28 | Кватернионы \(\mathbb H\), \(SO(3)\) и \(SU(2)\). | Найти ядро \(\{\pm I\}\). |`;
    const { container } = render(<MarkdownRenderer {...labels} text={text} />);
    expect(container.querySelectorAll('table')).toHaveLength(1);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(container.querySelectorAll('tbody td')).toHaveLength(6);
    expect(container.querySelectorAll('td .math-inline')).toHaveLength(7);
    expect(container.querySelectorAll('.reading > p')).toHaveLength(0);
    expect(container.querySelector('tr td:last-child annotation')?.textContent).toBe('|G|=48');
  });

  it('preserves formulas in list items and code literals as code', () => {
    const text = String.raw`- Формула \(x^2\) и \(y^2\).
- Литерал \`\(x\) и $y$\`.

\`\`\`tex
\[x^2\] и $y$
\`\`\``.replaceAll('\\`', '`');
    const { container } = render(<MarkdownRenderer {...labels} text={text} />);
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.querySelectorAll('li .math-inline')).toHaveLength(2);
    expect(container.querySelector('li code')?.textContent).toBe(String.raw`\(x\) и $y$`);
    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(container.querySelector('.code-block pre')?.textContent).toBe(String.raw`\[x^2\] и $y$`);
  });

  it('shows unfinished streamed formulas as text and renders them once closed', () => {
    const { container, rerender } = render(<MarkdownRenderer {...labels} text={String.raw`Ответ: \(x^2`} streaming />);
    expect(container.querySelector('[data-testid="katex"]')).toBeNull();
    expect(container.textContent).toContain(String.raw`\(x^2`);
    rerender(<MarkdownRenderer {...labels} text={String.raw`Ответ: \(\frac{a}{`} streaming />);
    expect(container.textContent).toContain(String.raw`\(\frac{a}{`);
    expect(container.querySelector('[data-testid="katex-fallback"]')).toBeNull();
    rerender(<MarkdownRenderer {...labels} text={String.raw`Ответ: \(\frac{a}{b}\), продолжаем ответ`} streaming />);
    const formula = container.querySelector('[data-testid="katex"]');
    expect(formula).not.toBeNull();
    expect(container.querySelectorAll('p')).toHaveLength(1);
    rerender(<MarkdownRenderer {...labels} text={String.raw`Ответ: \(\frac{a}{b}\), продолжаем ответ дальше`} streaming />);
    expect(container.querySelector('[data-testid="katex"]')).toBe(formula);
  });

  it('renders standalone display math as a block and keeps inline math inside table cells', () => {
    const { container } = render(<MarkdownRenderer {...labels} text={String.raw`Текст перед формулой.

\[\frac{a}{b}=c\]

Текст после формулы.`} />);
    expect(container.querySelectorAll('.math-display')).toHaveLength(1);
    expect(container.querySelectorAll('.katex-display')).toHaveLength(1);
    expect(container.querySelectorAll('p')).toHaveLength(2);
  });

  it('distinguishes literal bars, norm delimiters and array columns inside a table', () => {
    const { container } = render(<MarkdownRenderer {...labels} text={String.raw`| Выражение | Значение |
| --- | --- |
| \(|G|\) | \(\|v\|\) |
| \(\begin{array}{c|c}a&b\end{array}\) | 1 |`} />);
    expect(container.querySelectorAll('tbody td')).toHaveLength(4);
    expect(container.querySelectorAll('[data-testid="katex-fallback"]')).toHaveLength(0);
    expect([...container.querySelectorAll('annotation')].map((node) => node.textContent)).toEqual(['|G|', String.raw`\|v\|`, String.raw`\begin{array}{c|c}a&b\end{array}`]);
  });

  it('keeps indented display formulas inside lists without swallowing later Markdown', () => {
    const text = String.raw`2. **Счётная аддитивность**. Если \(A_i\) попарно не пересекаются, то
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
  \]`;
    const { container } = render(<MarkdownRenderer {...labels} text={text} />);
    expect(container.querySelectorAll('[data-testid="katex-fallback"]')).toHaveLength(0);
    expect(container.querySelectorAll('ol > li')).toHaveLength(2);
    expect(container.querySelectorAll('ul > li')).toHaveLength(2);
    expect(container.querySelector('h2')?.textContent).toBe('Геометрические примеры');
    expect(container.querySelectorAll('.math-display')).toHaveLength(3);
    expect(container.querySelectorAll('.math-inline')).toHaveLength(5);
    expect([...container.querySelectorAll('strong')].map((node) => node.textContent)).toEqual([
      'Счётная аддитивность', 'Монотонность', 'Отрезок', 'Квадрат',
    ]);
  });

  it('keeps streaming display math in its list item until the closing delimiter arrives', () => {
    const start = '2. Формула\n   \\[\n   x^2';
    const { container, rerender } = render(<MarkdownRenderer {...labels} text={start} streaming />);
    for (const suffix of ['', '\n   ', '\n   \\', '\n   \\]', '\n   \\]\n3. Следующий пункт']) {
      rerender(<MarkdownRenderer {...labels} text={start + suffix} streaming />);
      expect(container.querySelectorAll('[data-testid="katex-fallback"]')).toHaveLength(0);
      expect(container.querySelectorAll('li .math-display')).toHaveLength(suffix.includes('\\]') ? 1 : 0);
    }
    expect(container.querySelectorAll('ol > li')).toHaveLength(2);
  });

  it('previews math in a TeX document, switches to exact source, and keeps other code literal', () => {
    const source = String.raw`\documentclass{article}
\begin{document}
For $x_i$ we have \[\frac{a}{b}=c\].
\end{document}`;
    const { container } = render(<MarkdownRenderer {...labels} text={'```tex\n' + source + '\n```\n\n```js\nconst price = "$5"; // \\(x\\)\n```'} />);
    expect(container.querySelectorAll('.tex-preview .katex')).toHaveLength(2);
    expect(container.querySelector('.tex-preview')?.textContent).not.toContain('documentclass');
    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    expect(container.querySelector('.code-block pre')?.textContent).toBe(source);
    expect(container.querySelectorAll('.code-block')[1]?.textContent).toContain('const price = "$5"; // \\(x\\)');
  });

  it('uses Shiki for strings and comments as well as keywords, preserving whitespace', async () => {
    const source = 'const value = "hello"; // comment\n  return value;';
    const { container } = render(<MarkdownRenderer {...labels} text={'```typescript\n' + source + '\n```'} />);
    await waitFor(() => expect(container.querySelectorAll('[data-testid="code-token"]').length).toBeGreaterThan(4));
    expect(container.querySelector('pre')?.textContent).toBe(source);
    expect(container.querySelector('[data-testid="code-token"][style*="--shiki-dark"]')).not.toBeNull();
  });

  it('keeps unfinished TeX and unsupported languages readable without preview errors', () => {
    const { container } = render(<MarkdownRenderer {...labels} text={'```tex\n\\[\\frac{a}{'} streaming />);
    expect(container.querySelector('.tex-preview')).toBeNull();
    expect(container.querySelector('pre')?.textContent).toBe('\\[\\frac{a}{');
    expect(container.querySelector('[data-testid="render-error"]')).toBeNull();
  });

  it('drops stale highlighting when a code fence changes to an unsupported language', async () => {
    const source = 'const value = 1';
    const { container, rerender } = render(<MarkdownRenderer {...labels} text={'```ts\n' + source + '\n```'} />);
    await waitFor(() => expect(container.querySelector('.shiki')).not.toBeNull());
    rerender(<MarkdownRenderer {...labels} text={'```unknown-language\n' + source + '\n```'} />);
    expect(container.querySelector('.shiki')).toBeNull();
    expect(container.querySelector('pre')?.textContent).toBe(source);
  });
});
