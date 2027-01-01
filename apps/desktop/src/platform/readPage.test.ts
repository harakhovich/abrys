import { expect, test } from 'vitest';
import { extractPage } from './readPage';

test('extracts Markdown from a static article without navigation', () => {
  const page = extractPage(`<html><head><title>Learning</title></head><body>
    <nav>Unrelated navigation</nav><article><h1>Learning</h1>
    <p>${'This article describes how to start a local application. '.repeat(10)}</p>
    <h2>Installation</h2><pre><code>bun install</code></pre></article></body></html>`, 'https://example.org/');
  expect(page.content).toContain('## Installation');
  expect(page.content).toContain('bun install');
  expect(page.content).not.toContain('Unrelated navigation');
});
