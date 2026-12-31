import { expect, test } from 'bun:test';
import type { KnowledgeGenerateNotesInput, KnowledgeNotesEngineContext } from '@abrys/core';
import { generateNotes } from '../src/generateNotes';

const plan = {
  mode: 'plan',
  document: { objective: '', outline: [] },
  sources: [{ handle: 's1', text: 'Approved wording appears once.', role: 'user', usage: 'new', streamKey: 'd1' }],
} as const satisfies KnowledgeGenerateNotesInput;
const section = {
  ...plan, mode: 'section', item: { key: 'main', title: 'Main subject' },
} as const satisfies KnowledgeGenerateNotesInput;
const budgets = { inputTokens: 4096, outputTokens: 512, maxReadCalls: 0, maxReadTextChars: 0 };

function engineContext(...responses: string[]) {
  const calls: string[] = [];
  const ctx: KnowledgeNotesEngineContext = {
    budgets,
    complete: async ({ input }) => {
      calls.push(input);
      return responses[calls.length - 1] ?? '';
    },
  };
  return { ctx, calls };
}

test('retries malformed Notes output once with the same bounded input', async () => {
  const valid = { items: [{ key: 'main', title: 'Main subject', sourceHandles: ['s1'] }] };
  const { ctx, calls } = engineContext('bad JSON', JSON.stringify(valid));
  expect(await generateNotes(ctx, plan)).toEqual({ mode: 'plan', ...valid });
  expect(calls).toHaveLength(2);
  expect(calls[0]).toBe(calls[1]);
});

test('rejects undisclosed and repeated source handles in an outline', async () => {
  for (const sourceHandles of [['private'], ['s1', 's1']]) {
    const response = JSON.stringify({ items: [{ key: 'main', title: 'Main subject', sourceHandles }] });
    const { ctx, calls } = engineContext(response, response);
    await expect(generateNotes(ctx, plan)).rejects.toThrow('Invalid knowledge notes.');
    expect(calls).toHaveLength(2);
  }
});

test('expands exact wording and rejects a fabricated quotation', async () => {
  const draft = (quote: string) => JSON.stringify({ section: {
    key: 'main', title: 'Main subject', markdown: '{{quote:approved}} [Source](#knowledge-source-approved)',
    citations: { approved: { handle: 's1', quote } },
  } });
  const { ctx } = engineContext(draft('Invented wording'), draft('Approved wording'));
  expect(await generateNotes(ctx, section)).toMatchObject({
    mode: 'section', section: { markdown: 'Approved wording [Source](#knowledge-source-approved)' },
  });
});

test('stops before completion when the scope is cancelled or the input cannot fit', async () => {
  const { ctx, calls } = engineContext('');
  const signal = AbortSignal.abort();
  await expect(generateNotes({ ...ctx, signal }, plan)).rejects.toHaveProperty('name', 'AbortError');
  await expect(generateNotes({ ...ctx, budgets: { ...budgets, inputTokens: 120 } }, plan)).rejects.toThrow('input exceeds token budget');
  expect(calls).toHaveLength(0);
});
