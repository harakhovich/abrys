import { expect, test } from 'bun:test';
import { selectNextKnowledgeBatch } from '../../src/knowledge/batching';
import type { KnowledgePassageSource } from '../../src/knowledge/materialSources';
import type { KnowledgeSource } from '../../src/knowledge/sources';

const NOW = '2026-01-01T00:00:00.000Z';

function source(
  id: string,
  streamKey: string,
  role: 'user' | 'assistant',
  text: string,
  version = `${id}-v1`,
  sequence = 1,
): KnowledgeSource {
  return {
    ref: {
      kind: 'message',
      chatId: 'chat-1',
      threadId: streamKey,
      messageId: id,
      version,
    },
    sourceKey: id,
    streamKey,
    text,
    role,
    createdAt: NOW,
    sequence,
  };
}

test('selects the first batch for the first pending stream only', () => {
  const sources = [
    source('m1', 'thread-1', 'user', 'Hello', undefined, 1),
    source('m2', 'thread-1', 'assistant', 'World', undefined, 2),
    source('m3', 'thread-2', 'user', 'Other', undefined, 1),
  ];
  const batch = selectNextKnowledgeBatch({ sources, checkpoints: {}, textBudgetTokens: 10 });
  expect(batch).toEqual({
    streamKey: 'thread-1',
    items: [
      {
        key: 'm1', sourceKey: 'm1',
        ref: { kind: 'message', chatId: 'chat-1', threadId: 'thread-1', messageId: 'm1', version: 'm1-v1' },
        text: 'Hello', role: 'user', usage: 'new', streamKey: 'thread-1',
        createdAt: NOW, sequence: 1, tokenCount: 2,
      },
      {
        key: 'm2', sourceKey: 'm2',
        ref: { kind: 'message', chatId: 'chat-1', threadId: 'thread-1', messageId: 'm2', version: 'm2-v1' },
        text: 'World', role: 'assistant', usage: 'new', streamKey: 'thread-1',
        createdAt: NOW, sequence: 2, tokenCount: 2,
      },
    ],
    usedTokens: 4,
    textBudgetTokens: 10,
    nextSourceVersions: { 'm1': 'm1-v1', 'm2': 'm2-v1' },
  });
});

test('returns null on repeat and for empty input', () => {
  const sources = [source('m1', 'thread-1', 'user', 'Hello')];
  const first = selectNextKnowledgeBatch({ sources, checkpoints: {}, textBudgetTokens: 10 });
  expect(first?.nextSourceVersions).toEqual({ 'm1': 'm1-v1' });
  expect(selectNextKnowledgeBatch({
    sources,
    checkpoints: { 'thread-1': first!.nextSourceVersions },
    textBudgetTokens: 10,
  })).toBeNull();
  expect(selectNextKnowledgeBatch({ sources: [], checkpoints: {}, textBudgetTokens: 10 })).toBeNull();
});

test('selects an appended source and preserves existing checkpoint keys', () => {
  const sources = [
    source('m1', 'thread-1', 'user', 'Hello', undefined, 1),
    source('m2', 'thread-1', 'assistant', 'World', undefined, 2),
    source('m3', 'thread-1', 'user', 'New', undefined, 3),
  ];
  const checkpoints = { 'thread-1': { 'm1': 'm1-v1', 'm2': 'm2-v1', 'other': 'v9' } };
  // Budget 1 fits only m3. The preceding item must not consume it.
  const batch = selectNextKnowledgeBatch({ sources, checkpoints, textBudgetTokens: 1 });
  expect(batch?.streamKey).toBe('thread-1');
  expect(batch?.items.map((item) => [item.sourceKey, item.usage])).toEqual([['m3', 'new']]);
  expect(batch?.nextSourceVersions).toEqual({ 'm1': 'm1-v1', 'm2': 'm2-v1', 'other': 'v9', 'm3': 'm3-v1' });
  expect(checkpoints['thread-1']).toEqual({ 'm1': 'm1-v1', 'm2': 'm2-v1', 'other': 'v9' });
});

test('selects a changed version and leaves other sources alone', () => {
  const sources = [
    source('m1', 'thread-1', 'user', 'Changed text', 'm1-v2', 1),
    source('m2', 'thread-1', 'assistant', 'World', undefined, 2),
  ];
  const batch = selectNextKnowledgeBatch({
    sources,
    checkpoints: { 'thread-1': { 'm1': 'm1-v1', 'm2': 'm2-v1' } },
    textBudgetTokens: 10,
  });
  expect(batch?.items.map((item) => [item.sourceKey, item.usage])).toEqual([['m1', 'new']]);
  expect(batch?.nextSourceVersions).toEqual({ 'm1': 'm1-v2', 'm2': 'm2-v1' });
});

test('selects the first stream with pending work when an earlier stream is current', () => {
  const sources = [
    source('a1', 'thread-a', 'user', 'Done'),
    source('b1', 'thread-b', 'user', 'Pending'),
    source('b2', 'thread-b', 'assistant', 'Answer'),
  ];
  const batch = selectNextKnowledgeBatch({
    sources,
    checkpoints: { 'thread-a': { 'a1': 'a1-v1' } },
    textBudgetTokens: 10,
  });
  expect(batch?.streamKey).toBe('thread-b');
  expect(batch?.items.map((item) => item.sourceKey)).toEqual(['b1', 'b2']);
  expect(batch?.nextSourceVersions).toEqual({ 'b1': 'b1-v1', 'b2': 'b2-v1' });
});

test('keeps an adjacent question and answer together and defers a pair that does not fit', () => {
  const sources = [
    source('p1', 'thread-1', 'user', '1234567', undefined, 1),
    source('q1', 'thread-1', 'user', '1234567', undefined, 2),
    source('a1', 'thread-1', 'assistant', '1234567', undefined, 3),
  ];
  // p1 costs 2. q1 and a1 cost 2 each. Budget 4 takes p1 only.
  const first = selectNextKnowledgeBatch({ sources, checkpoints: {}, textBudgetTokens: 4 });
  expect(first?.items.map((item) => item.sourceKey)).toEqual(['p1']);
  // The pair now fits a fresh budget. The preceding item has no room.
  const second = selectNextKnowledgeBatch({
    sources,
    checkpoints: { 'thread-1': first!.nextSourceVersions },
    textBudgetTokens: 4,
  });
  expect(second?.items.map((item) => [item.sourceKey, item.usage])).toEqual([['q1', 'new'], ['a1', 'new']]);
  expect(second?.nextSourceVersions).toEqual({ 'p1': 'p1-v1', 'q1': 'q1-v1', 'a1': 'a1-v1' });
});

test('takes a user alone when a pair exceeds an empty batch budget', () => {
  const sources = [
    source('q1', 'thread-1', 'user', '1234567', undefined, 1),
    source('a1', 'thread-1', 'assistant', '12345678901', undefined, 2),
  ];
  // q1 costs 2 and a1 costs 4. Budget 3 cannot hold both.
  const batch = selectNextKnowledgeBatch({ sources, checkpoints: {}, textBudgetTokens: 3 });
  expect(batch?.items.map((item) => item.sourceKey)).toEqual(['q1']);
  expect(batch?.nextSourceVersions).toEqual({ 'q1': 'q1-v1' });
});

test('adds at most one preceding current item as context and does not advance it', () => {
  const sources = [
    source('old1', 'thread-1', 'user', 'Old one', undefined, 1),
    source('prev', 'thread-1', 'assistant', 'Prev', undefined, 2),
    source('new1', 'thread-1', 'user', 'New', undefined, 3),
  ];
  const batch = selectNextKnowledgeBatch({
    sources,
    checkpoints: { 'thread-1': { 'old1': 'old1-v1', 'prev': 'prev-v1' } },
    textBudgetTokens: 10,
  });
  expect(batch?.items.map((item) => [item.sourceKey, item.usage])).toEqual([
    ['prev', 'context'],
    ['new1', 'new'],
  ]);
  expect(batch?.usedTokens).toBe(3);
  expect(batch?.nextSourceVersions).toEqual({ 'old1': 'old1-v1', 'prev': 'prev-v1', 'new1': 'new1-v1' });
});

test('splits a long item on code point boundaries and resumes after any part', () => {
  const text = '0123456789ABCDEFGHIJ';
  const sources = [source('long', 'thread-1', 'user', text)];
  let checkpoints: Record<string, Readonly<Record<string, string>>> = {};
  const spans: Array<{ start: number; end: number }> = [];
  const texts: string[] = [];
  for (let step = 0; step < 5; step += 1) {
    const batch = selectNextKnowledgeBatch({ sources, checkpoints, textBudgetTokens: 2 });
    if (!batch) break;
    expect(batch.items).toHaveLength(1);
    const item = batch.items[0]!;
    spans.push(item.ref.span!);
    texts.push(item.text);
    checkpoints = { 'thread-1': batch.nextSourceVersions };
    if (step < 2) {
      expect(batch.nextSourceVersions).not.toHaveProperty('long');
    }
  }
  expect(spans).toEqual([
    { start: 0, end: 7 },
    { start: 7, end: 14 },
    { start: 14, end: 20 },
  ]);
  expect(texts.join('')).toBe(text);
  expect(checkpoints['thread-1']).toEqual({
    'long:0:7': 'long-v1',
    'long:7:14': 'long-v1',
    'long:14:20': 'long-v1',
    'long': 'long-v1',
  });
  expect(selectNextKnowledgeBatch({ sources, checkpoints, textBudgetTokens: 2 })).toBeNull();
});

test('resumes from a checkpoint that already holds the first two parts', () => {
  const sources = [source('long', 'thread-1', 'user', '0123456789ABCDEFGHIJ')];
  const batch = selectNextKnowledgeBatch({
    sources,
    checkpoints: { 'thread-1': { 'long:0:7': 'long-v1', 'long:7:14': 'long-v1' } },
    textBudgetTokens: 2,
  });
  expect(batch?.items.map((item) => [item.key, item.text, item.ref.span])).toEqual([
    ['long:14:20', 'EFGHIJ', { start: 14, end: 20 }],
  ]);
  expect(batch?.nextSourceVersions).toEqual({
    'long:0:7': 'long-v1',
    'long:7:14': 'long-v1',
    'long:14:20': 'long-v1',
    'long': 'long-v1',
  });
});

test('splits emoji text without splitting a surrogate pair', () => {
  const sources = [source('emoji', 'thread-1', 'user', 'a\u{1F600}b\u{1F600}c\u{1F600}d')];
  const first = selectNextKnowledgeBatch({ sources, checkpoints: {}, textBudgetTokens: 2 });
  expect(first?.items[0]).toMatchObject({
    key: 'emoji:0:7',
    text: 'a\u{1F600}b\u{1F600}c',
    ref: { messageId: 'emoji', version: 'emoji-v1', span: { start: 0, end: 7 } },
  });
  expect(first?.nextSourceVersions).toEqual({ 'emoji:0:7': 'emoji-v1' });
  const second = selectNextKnowledgeBatch({
    sources,
    checkpoints: { 'thread-1': first!.nextSourceVersions },
    textBudgetTokens: 2,
  });
  expect(second?.items[0]).toMatchObject({
    key: 'emoji:7:10',
    text: '\u{1F600}d',
    ref: { messageId: 'emoji', version: 'emoji-v1', span: { start: 7, end: 10 } },
  });
  expect(second?.nextSourceVersions).toEqual({
    'emoji:0:7': 'emoji-v1',
    'emoji:7:10': 'emoji-v1',
    'emoji': 'emoji-v1',
  });
});

test('a larger budget after a part does not skip the remaining text', () => {
  const sources = [source('long', 'thread-1', 'user', '0123456789ABCDEFGHIJ')];
  const first = selectNextKnowledgeBatch({ sources, checkpoints: {}, textBudgetTokens: 2 });
  expect(first?.items[0]?.ref.span).toEqual({ start: 0, end: 7 });
  const second = selectNextKnowledgeBatch({
    sources,
    checkpoints: { 'thread-1': first!.nextSourceVersions },
    textBudgetTokens: 10,
  });
  expect(second?.items[0]).toMatchObject({ key: 'long:7:20', text: '789ABCDEFGHIJ' });
  expect(second?.nextSourceVersions['long']).toBe('long-v1');
});

test('a changed version replays from the start and keeps the old whole version until the final part', () => {
  const sources = [source('m1', 'thread-1', 'user', 'BBBBBBBBBB', 'm1-v2')];
  const batch = selectNextKnowledgeBatch({
    sources,
    checkpoints: { 'thread-1': { 'm1': 'm1-v1', 'm1:0:7': 'm1-v1' } },
    textBudgetTokens: 2,
  });
  expect(batch?.items[0]).toMatchObject({
    key: 'm1:0:7',
    text: 'BBBBBBB',
    ref: { version: 'm1-v2', span: { start: 0, end: 7 } },
  });
  expect(batch?.nextSourceVersions).toEqual({ 'm1': 'm1-v1', 'm1:0:7': 'm1-v2' });
});

test('selects material passages under the material stream key and resumes parts', () => {
  const passage: KnowledgePassageSource = {
    ref: { kind: 'passage', materialId: 'mat-1', version: 'fp-1', page: 1, span: { start: 10, end: 30 } },
    sourceKey: 'mat-1:1:10:30',
    streamKey: 'mat-1',
    text: '0123456789ABCDEFGHIJ',
    role: 'material',
    page: 1,
  };
  const first = selectNextKnowledgeBatch({ sources: [passage], checkpoints: {}, textBudgetTokens: 2 });
  expect(first?.streamKey).toBe('mat-1');
  expect(first?.items[0]).toMatchObject({
    key: 'mat-1:1:10:30:10:17',
    ref: { kind: 'passage', materialId: 'mat-1', version: 'fp-1', page: 1, span: { start: 10, end: 17 } },
    text: '0123456',
    role: 'material',
    usage: 'new',
  });
  expect(first?.items[0]).not.toHaveProperty('createdAt');
  expect(first?.nextSourceVersions).toEqual({ 'mat-1:1:10:30:10:17': 'fp-1' });
  const second = selectNextKnowledgeBatch({
    sources: [passage], checkpoints: { 'mat-1': first!.nextSourceVersions }, textBudgetTokens: 10,
  });
  expect(second?.items.map((item) => item.text)).toEqual(['789ABCDEFGHIJ']);
  expect(second?.nextSourceVersions['mat-1:1:10:30']).toBe('fp-1');
  expect(selectNextKnowledgeBatch({
    sources: [passage], checkpoints: { 'mat-1': second!.nextSourceVersions }, textBudgetTokens: 10,
  })).toBeNull();
});

test('does not mutate frozen inputs and rejects a non-positive budget', () => {
  const sourceInput = Object.freeze([source('m1', 'thread-1', 'user', 'Hello')]);
  const checkpoint = Object.freeze<Record<string, string>>({});
  const checkpoints = Object.freeze({ 'thread-1': checkpoint });
  const batch = selectNextKnowledgeBatch({
    sources: sourceInput,
    checkpoints,
    textBudgetTokens: 10,
  });
  expect(batch?.items[0]?.sourceKey).toBe('m1');
  expect(checkpoint).toEqual({});
  expect(() => selectNextKnowledgeBatch({ sources: sourceInput, checkpoints: {}, textBudgetTokens: 0 })).toThrow(
    'Text budget must be a positive integer.',
  );
});
