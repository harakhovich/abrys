import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { MarkdownRenderer } from '../components/Markdown';
import { messageSelection } from './messageSelection';

afterEach(() => { window.getSelection()?.removeAllRanges(); cleanup(); });

function selectContents(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
}

it('anchors the selected occurrence inside emphasis after normalized math', () => {
  const source = String.raw`$635.08 term \(x\), \[y\], then **term**.`;
  const { container } = render(<MarkdownRenderer text={source} failed="failed" diagramLater="later" />);
  selectContents(container.querySelector('strong')!);
  const start = source.lastIndexOf('term');
  expect(messageSelection(container.querySelector('.reading')!, source)).toEqual({ start, end: start + 4, text: 'term' });
});

it('expands a visual fraction selection to its complete original TeX', () => {
  const source = String.raw`First \(x\), then \(\frac{a}{b}\).`;
  const { container } = render(<MarkdownRenderer text={source} failed="failed" diagramLater="later" />);
  selectContents(container.querySelectorAll('.math-inline')[1]!.querySelector('.katex-html .mord')!);
  const text = String.raw`\(\frac{a}{b}\)`;
  const start = source.indexOf(text);
  expect(messageSelection(container.querySelector('.reading')!, source)).toEqual({ start, end: start + text.length, text });
});

it('keeps a selection from another message out of the clicked message', () => {
  const { container } = render(<><MarkdownRenderer text="first term" failed="failed" diagramLater="later" /><MarkdownRenderer text="second term" failed="failed" diagramLater="later" /></>);
  const readings = container.querySelectorAll<HTMLElement>('.reading');
  selectContents(readings[0]!.querySelector('span')!);
  expect(messageSelection(readings[1]!, 'second term')).toBeNull();
});
