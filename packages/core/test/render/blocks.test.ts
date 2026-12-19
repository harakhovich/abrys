import { expect, test } from 'bun:test';
import { parseBlocks } from '../../src/render/blocks';

test('unclosed fences stay incomplete and unclosed display math stays literal', () => {
  const blocks = parseBlocks('Hello\n```python\nprint(1)\n$$x^2');
  expect(blocks[0]).toEqual({ type: 'markdown', text: 'Hello\n' });
  const code = blocks.find((b) => b.type === 'code');
  expect(code && code.type === 'code' ? code.complete : true).toBe(false);
  const math = parseBlocks('Wait $$E=mc^2');
  expect(math.every((b) => b.type === 'markdown')).toBe(true);
  const closed = parseBlocks('$$a+b$$ and ```js\n1\n```');
  expect(closed.find((b) => b.type === 'math' && b.complete)).toBeTruthy();
  expect(closed.find((b) => b.type === 'code' && b.complete)).toBeTruthy();
});

test('invalid mermaid and vega specs are flagged, valid ones are not', () => {
  const bad = parseBlocks('```mermaid\nthis is not a diagram\n```\n```vega-lite\n{not json}\n```');
  const diagrams = bad.filter((b) => b.type === 'diagram');
  expect(diagrams.every((b) => b.type === 'diagram' && b.valid === false)).toBe(true);
  const good = parseBlocks('```mermaid\nflowchart TD\nA-->B\n```\n```vega-lite\n{"mark":"bar","data":{"values":[]}}\n```');
  expect(good.filter((b) => b.type === 'diagram').every((b) => b.type === 'diagram' && b.valid)).toBe(true);
});
