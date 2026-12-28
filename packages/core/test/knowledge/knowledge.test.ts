import { expect, test } from 'bun:test';
import { fakeKnowledgeEngine } from './fakeEngine';
import { runHeadlessKnowledgeClient } from './headlessClient';
import type { KnowledgeEngineContext } from '../../src/index';

const fakeCtx: KnowledgeEngineContext = {
  reads: {
    overview: async () => ({ items: [], nextCursor: null }),
    card: async () => null,
    children: async () => ({ items: [], nextCursor: null }),
    connections: async () => ({ items: [], nextCursor: null }),
    connection: async () => null,
    discussions: async () => ({ items: [], nextCursor: null }),
    source: async () => null,
    search: async () => ({ items: [], nextCursor: null }),
  },
  complete: async () => '',
  budgets: { inputTokens: 1000, outputTokens: 200, maxReadCalls: 5, maxReadTextChars: 2000 },
};

test('headless client runs all four engine functions', async () => {
  const result = await runHeadlessKnowledgeClient(fakeKnowledgeEngine, fakeCtx);
  expect(result.patch.createConnections[0]?.fromSources).toEqual([{ handle: 'a1' }]);
  expect(result.patch.createConnections[0]?.toSources).toEqual([{ handle: 'c1' }]);
  expect(result.summary.markdown).toBe('# Performance');
  expect(result.summary.sources).toEqual([{ handle: 'b1' }]);
  expect(result.notes).toEqual({ mode: 'plan', items: [] });
  expect(result.chatContext).toEqual({ context: 'Was the tenure twelve months?', sources: [] });
});
