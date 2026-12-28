import { expect, test } from 'bun:test';
import type { KnowledgePassageSource } from '../../src/knowledge/materialSources';
import type { KnowledgeSource } from '../../src/knowledge/sources';
import { createKnowledgeSourceCatalog } from '../../src/knowledge/sourceCatalog';
import { sampleApprovedSentence, sampleBranchBText, sampleCorrectedTenure } from './sampleData';

const NOW = '2026-01-01T00:00:00.000Z';

function messageSource(text: string, span?: { start: number; end: number }): KnowledgeSource {
  return {
    ref: {
      kind: 'message',
      chatId: 'chat-1',
      threadId: 'thread-1',
      messageId: 'message-1',
      version: 'message-version',
      ...(span ? { span } : {}),
    },
    sourceKey: 'message-1',
    streamKey: 'thread-1',
    text,
    role: 'user',
    createdAt: NOW,
    sequence: 1,
  };
}

function passageSource(text: string, span: { start: number; end: number }): KnowledgePassageSource {
  return {
    ref: {
      kind: 'passage',
      materialId: 'mat-1',
      version: 'page-version',
      page: 1,
      span,
    },
    sourceKey: `mat-1:1:${span.start}:${span.end}`,
    streamKey: 'mat-1',
    text,
    role: 'material',
    page: 1,
  };
}

test('catalog deduplicates identical locators and scopes handles to one run', () => {
  const catalog = createKnowledgeSourceCatalog('run-1');
  const source = messageSource('Hello world');
  const first = catalog.register(source);
  expect(catalog.register(messageSource('Hello world'))).toBe(first);
  expect(catalog.size).toBe(1);
  expect(catalog.register(messageSource('Hello world', { start: 0, end: 5 }))).not.toBe(first);
  expect(catalog.size).toBe(2);
  expect(catalog.register(passageSource('Hello world', { start: 0, end: 11 }))).not.toBe(first);
  expect(catalog.size).toBe(3);
});

test('two populated catalogs with different run IDs do not share handles', () => {
  const firstRun = createKnowledgeSourceCatalog('run-1');
  const secondRun = createKnowledgeSourceCatalog('run-2');
  const firstHandle = firstRun.register(messageSource('Hello world'));
  const secondHandle = secondRun.register(messageSource('Hello world'));
  expect(firstHandle).toContain('run-1');
  expect(secondHandle).toContain('run-2');
  expect(secondHandle).not.toBe(firstHandle);
  expect(firstRun.size).toBe(1);
  expect(secondRun.size).toBe(1);
  expect(firstRun.register(passageSource('Material text.', { start: 0, end: 14 }))).toContain('run-1');
  expect(secondRun.register(passageSource('Material text.', { start: 0, end: 14 }))).toContain('run-2');
  expect(secondRun.excerpt(firstHandle)).toBeNull();
  expect(secondRun.resolve({ handle: firstHandle })).toBeNull();
  expect(firstRun.excerpt(secondHandle)).toBeNull();
  expect(firstRun.resolve({ handle: secondHandle })).toBeNull();
  expect(firstRun.excerpt(firstHandle)).toEqual({ handle: firstHandle, text: 'Hello world', role: 'user' });
  expect(secondRun.excerpt(secondHandle)).toEqual({ handle: secondHandle, text: 'Hello world', role: 'user' });
});

test('catalog requires a nonempty run ID', () => {
  expect(() => createKnowledgeSourceCatalog('')).toThrow('runId is required');
  expect(() => createKnowledgeSourceCatalog('   ')).toThrow('runId is required');
});

test('catalog returns excerpts and null for unknown handles', () => {
  const catalog = createKnowledgeSourceCatalog('run-1');
  const handle = catalog.register(passageSource('Material text.', { start: 4, end: 18 }));
  expect(catalog.excerpt(handle)).toEqual({ handle, text: 'Material text.', role: 'material' });
  expect(catalog.excerpt('s99')).toBeNull();
  expect(catalog.resolve({ handle: 's99' })).toBeNull();
  expect(catalog.resolve({ handle: 's99', quote: 'Material' })).toBeNull();
  expect(catalog.resolve({ handle })).toEqual({
    kind: 'passage', materialId: 'mat-1', version: 'page-version', page: 1, span: { start: 4, end: 18 },
  });
});

test('catalog resolves a quote once and accounts for the original span offset', () => {
  const catalog = createKnowledgeSourceCatalog('run-1');
  const plain = catalog.register(messageSource('Hello world'));
  expect(catalog.resolve({ handle: plain, quote: 'world' })).toEqual({
    kind: 'message', chatId: 'chat-1', threadId: 'thread-1', messageId: 'message-1',
    version: 'message-version', span: { start: 6, end: 11 },
  });
  const excerpted = catalog.register(messageSource('brave world', { start: 10, end: 21 }));
  expect(catalog.resolve({ handle: excerpted, quote: 'world' })).toEqual({
    kind: 'message', chatId: 'chat-1', threadId: 'thread-1', messageId: 'message-1',
    version: 'message-version', span: { start: 16, end: 21 },
  });
  expect(catalog.resolve({ handle: plain, quote: 'Missing' })).toBeNull();
  expect(catalog.resolve({ handle: plain, quote: '' })).toBeNull();
});

test('catalog rejects a repeated exact quote and narrows a unique material quote', () => {
  const catalog = createKnowledgeSourceCatalog('run-1');
  const text = `${sampleBranchBText} ${sampleApprovedSentence}`;
  const handle = catalog.register(passageSource(text, { start: 0, end: text.length }));
  expect(catalog.resolve({ handle, quote: sampleApprovedSentence })).toBeNull();
  const tenure = `The tenure was ${sampleCorrectedTenure}.`;
  expect(catalog.resolve({ handle, quote: tenure })).toEqual({
    kind: 'passage', materialId: 'mat-1', version: 'page-version', page: 1,
    span: { start: 0, end: tenure.length },
  });

  const offset = catalog.register(passageSource('Hello world', { start: 10, end: 21 }));
  expect(catalog.resolve({ handle: offset, quote: 'Hello' })).toEqual({
    kind: 'passage', materialId: 'mat-1', version: 'page-version', page: 1,
    span: { start: 10, end: 15 },
  });
});
