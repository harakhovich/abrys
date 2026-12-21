import { expect, test } from 'bun:test';
import { createChat, sendMessage } from '../../src/chats/chatService';
import { openThread } from '../../src/chats/threads';
import {
  assembleContext,
  ContextTooSmallError,
  inputBudget,
  type Item,
} from '../../src/context/assembleContext';
import { buildTurnContext } from '../../src/context/buildTurn';
import { readSnapshot } from '../../src/context/snapshot';
import { estimateTokens } from '../../src/context/tokens';
import { buildAzureChatBody } from '../../src/llm/azureOpenAI';
import { MOCK_CAPS } from '../../src/llm/mock';
import { renderTutorSystemPrompt } from '../../src/prompts/tutor';
import { TEST_CHAT_SYSTEM_PROMPT, testCtx, testDb } from '../helpers';
import type { ModelCapabilities } from '../../src/llm/types';

const caps: ModelCapabilities = {
  streaming: true,
  contextWindow: 2000,
  maxOutputTokens: 100,
  tools: false,
  jsonMode: false,
  vision: false,
  reasoning: false,
};

function textForTokens(n: number): string {
  let s = '';
  while (estimateTokens(s) < n) s += 'a';
  while (s.length > 0 && estimateTokens(s) > n) s = s.slice(0, -1);
  if (estimateTokens(s) !== n) throw new Error(`cannot size ${n}, got ${estimateTokens(s)}`);
  return s;
}

function item(partial: Partial<Item> & Pick<Item, 'id' | 'layer' | 'content'>): Item {
  return {
    role: partial.role ?? 'user',
    pinned: partial.pinned ?? false,
    priority: partial.priority ?? 1,
    ...partial,
  };
}

const summarize =
  (label = 'SUMMARY') =>
  async (block: Item[]): Promise<Item> => ({
    id: `summary:${block[0]?.id}..${block[block.length - 1]?.id}`,
    layer: 'path',
    role: 'user',
    content: textForTokens(20) + label,
    pinned: false,
    priority: 1,
  });

test('everything that fits is kept', async () => {
  const result = await assembleContext(
    [item({ id: 's', layer: 'system', role: 'system', content: textForTokens(40), pinned: true }), item({ id: 'u', layer: 'path', content: 'hello', seq: 1 })],
    { caps, maxOutputTokens: 100 },
    summarize(),
  );
  expect(result.snapshot.compacted).toBe(false);
  expect(result.snapshot.dropped).toHaveLength(0);
  expect(result.messages.some((m) => m.content === 'hello')).toBe(true);
});

test('lowest-relevance sources are dropped whole', async () => {
  const result = await assembleContext(
    [
      item({ id: 's', layer: 'system', role: 'system', content: textForTokens(100), pinned: true }),
      item({ id: 'keep-path', layer: 'path', content: textForTokens(100), seq: 1 }),
      item({ id: 'r1', layer: 'retrieved', role: 'system', content: textForTokens(600), priority: 1 }),
      item({ id: 'r2', layer: 'retrieved', role: 'system', content: textForTokens(600), priority: 5 }),
      item({ id: 'r3', layer: 'retrieved', role: 'system', content: textForTokens(600), priority: 9 }),
    ],
    { caps, maxOutputTokens: 100 },
    summarize(),
  );
  const dropped = result.snapshot.dropped.map((d) => d.id);
  expect(dropped).toContain('r1');
  expect(dropped).not.toContain('keep-path');
  expect(result.messages.some((m) => m.content.includes(textForTokens(600).slice(0, 20)) && m.content.length < 100)).toBe(false);
  const kept = result.snapshot.layers.find((l) => l.layer === 'retrieved')?.items.map((i) => i.id) ?? [];
  expect(kept).not.toContain('r1');
  expect(kept.length).toBeGreaterThan(0);
});

test('a long chat replaces old turns with one summary and keeps the last 6', async () => {
  const path = Array.from({ length: 20 }, (_, i) =>
    item({ id: `m${i}`, layer: 'path', content: textForTokens(100), seq: i }),
  );
  const seen: string[][] = [];
  const result = await assembleContext(path, { caps, maxOutputTokens: 100 }, async (block) => {
    seen.push(block.map((b) => b.id));
    return summarize()(block);
  });
  expect(result.snapshot.compacted).toBe(true);
  expect(seen).toHaveLength(1);
  expect(seen[0] ?? []).toEqual(Array.from({ length: 14 }, (_, i) => `m${i}`));
  for (let i = 14; i < 20; i++) expect(result.messages.some((m) => m.content === path[i]!.content)).toBe(true);
  const dropped = result.snapshot.dropped.filter((d) => d.reason === 'compacted').map((d) => d.id);
  expect(dropped).toEqual(seen[0] ?? []);
});

test('a pinned task statement larger than the window raises ContextTooSmallError', async () => {
  await expect(
    assembleContext(
      [item({ id: 'task', layer: 'path', content: textForTokens(1800), pinned: true, seq: 1 })],
      { caps, maxOutputTokens: 100 },
      summarize(),
    ),
  ).rejects.toBeInstanceOf(ContextTooSmallError);
});

test('an old message larger than the budget is summarized whole', async () => {
  const huge = textForTokens(1800);
  let received = '';
  const recent = Array.from({ length: 6 }, (_, i) => item({ id: `r${i}`, layer: 'path', content: textForTokens(20), seq: i + 1 }));
  const result = await assembleContext(
    [item({ id: 'old', layer: 'path', content: huge, seq: 0 }), ...recent],
    { caps, maxOutputTokens: 100 },
    async (block) => {
      received = block.map((b) => b.content).join('');
      return { id: 'summary:old..old', layer: 'path', role: 'user', content: textForTokens(20), pinned: false, priority: 1 };
    },
  );
  expect(received).toBe(huge);
  expect(result.messages.some((m) => m.content === huge)).toBe(false);
  expect(result.snapshot.dropped.some((d) => d.id === 'old' && d.reason === 'compacted')).toBe(true);
});

test('an exact budget is kept and one extra token drops the next item', async () => {
  const budget = inputBudget({ caps, maxOutputTokens: 100 });
  const exact = await assembleContext(
    [
      item({ id: 's', layer: 'system', role: 'system', content: textForTokens(800), pinned: true }),
      item({ id: 'a', layer: 'retrieved', role: 'system', content: textForTokens(budget - 800), priority: 5 }),
    ],
    { caps, maxOutputTokens: 100 },
    summarize(),
  );
  expect(exact.snapshot.dropped).toHaveLength(0);
  expect(exact.snapshot.usedTokens).toBe(budget);

  const over = await assembleContext(
    [
      item({ id: 's', layer: 'system', role: 'system', content: textForTokens(800), pinned: true }),
      item({ id: 'a', layer: 'retrieved', role: 'system', content: textForTokens(budget - 800), priority: 5 }),
      item({ id: 'b', layer: 'retrieved', role: 'system', content: textForTokens(5), priority: 1 }),
    ],
    { caps, maxOutputTokens: 100 },
    summarize(),
  );
  expect(over.snapshot.dropped.map((d) => d.id)).toEqual(['b']);
  expect(over.snapshot.usedTokens).toBe(budget);
});

test('raising maxOutputTokens shrinks the input budget by the same amount', () => {
  const low = inputBudget({ caps, maxOutputTokens: 100 });
  const high = inputBudget({ caps, maxOutputTokens: 180 });
  expect(low - high).toBe(80);
});

test('two threads on one message share a byte-identical prefix', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, {});
  let anchor = '';
  for await (const ev of sendMessage(ctx, { chatId: chat.id, text: 'Define a ring' })) {
    if (ev.type === 'done') anchor = ev.messageId;
  }
  const t1 = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: anchor } });
  const t2 = await openThread(ctx, { chatId: chat.id, anchor: { type: 'message', messageId: anchor } });
  const a = await buildTurnContext(ctx, { threadId: t1.id, userText: 'left', caps: MOCK_CAPS, maxOutputTokens: 200, pathStartId: anchor });
  const b = await buildTurnContext(ctx, { threadId: t2.id, userText: 'right', caps: MOCK_CAPS, maxOutputTokens: 200, pathStartId: anchor });
  const k = a.messages.findIndex((m) => m.role === 'user' && m.content.includes('LEARNER:'));
  expect(JSON.stringify(a.messages.slice(0, k))).toBe(JSON.stringify(b.messages.slice(0, k)));
  expect(k).toBeGreaterThan(0);
});

test('snapshots list every included item and every drop reason', async () => {
  const result = await assembleContext(
    [
      item({ id: 's', layer: 'system', role: 'system', content: textForTokens(100), pinned: true }),
      item({ id: 'drop-me', layer: 'retrieved', role: 'system', content: textForTokens(1600), priority: 1 }),
      item({ id: 'keep', layer: 'path', content: 'kept', seq: 1, pinned: true }),
    ],
    { caps, maxOutputTokens: 100 },
    summarize(),
    { retrieval: 'fts-only' },
  );
  const ctx = testCtx(await testDb());
  const { saveSnapshot } = await import('../../src/context/snapshot');
  await ctx.db.execute(
    `INSERT INTO chats (id, last_activity_at, created_at, updated_at) VALUES ('c','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`,
  );
  await ctx.db.execute(
    `INSERT INTO threads (id, chat_id, kind, created_at, updated_at) VALUES ('t','c','main','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`,
  );
  await ctx.db.execute(
    `INSERT INTO messages (id, thread_id, role, content, created_at) VALUES ('asst','t','assistant','x','2026-01-01T00:00:00.000Z')`,
  );
  await saveSnapshot(ctx.db, 'asst', 'mock', result.snapshot, '2026-01-01T00:00:00.000Z');
  const stored = await readSnapshot(ctx.db, 'asst');
  const ids = stored?.layers.flatMap((l) => l.items.map((i) => i.id)) ?? [];
  expect(ids).toContain('s');
  expect(ids).toContain('keep');
  expect(stored?.dropped.some((d) => d.id === 'drop-me' && d.reason === 'low_relevance')).toBe(true);
  expect(stored?.retrieval).toBe('fts-only');
  expect(stored?.dropped.some((d) => d.reason === 'fts_only')).toBe(true);
});

test('reasoning reserve is honored and temperature is not sent', () => {
  const reasoning: ModelCapabilities = { ...caps, reasoning: true, maxOutputTokens: 64 };
  const budget = inputBudget({ caps: reasoning, maxOutputTokens: 32 });
  const plain = inputBudget({ caps: reasoning, maxOutputTokens: 16 });
  expect(plain - budget).toBe(16);
  const body = buildAzureChatBody(
    { model: 'o1', messages: [{ role: 'user', content: 'x' }], temperature: 0.9, maxOutputTokens: 32 },
    reasoning,
  );
  expect(body.temperature).toBeUndefined();
  expect(body.max_completion_tokens).toBe(32);
});

test('the host chat prompt leaves room for context instead of adding feature instructions', () => {
  const prompt = renderTutorSystemPrompt(TEST_CHAT_SYSTEM_PROMPT);
  expect(prompt).toBe(TEST_CHAT_SYSTEM_PROMPT);
  expect(prompt.includes('Known gaps')).toBe(false);
  expect(prompt.includes('FORMAT RULES')).toBe(false);
});

test('a pinned definition between old turns does not prevent compaction of earlier turns', async () => {
  const recent = Array.from({ length: 6 }, (_, i) => item({ id: `recent${i}`, layer: 'path', content: textForTokens(50), seq: i + 4 }));
  const result = await assembleContext([
    item({ id: 'old', layer: 'path', content: textForTokens(400), seq: 0 }),
    item({ id: 'definition', layer: 'path', content: textForTokens(20), pinned: true, seq: 1 }),
    item({ id: 'next-old', layer: 'path', content: textForTokens(500), seq: 2 }),
    item({ id: 'last-old', layer: 'path', content: textForTokens(500), seq: 3 }),
    ...recent,
  ], { caps, maxOutputTokens: 100 }, summarize());
  expect(result.snapshot.compacted).toBe(true);
  expect(result.snapshot.dropped.some((d) => d.id === 'definition')).toBe(false);
  expect(result.messages.some((m) => m.content === textForTokens(20))).toBe(true);
  for (const m of recent) expect(result.snapshot.dropped.some((d) => d.id === m.id)).toBe(false);
});

test('a Merge after protected recent replies cannot mark those replies as summarized', async () => {
  const recent = Array.from({ length: 6 }, (_, i) => item({ id: `recent${i}`, layer: 'path', content: textForTokens(100), seq: i }));
  await expect(assembleContext([
    ...recent,
    item({ id: 'merge', kind: 'branch_merge', layer: 'path', content: textForTokens(1200), seq: 6 }),
  ], { caps, maxOutputTokens: 100 }, summarize())).rejects.toBeInstanceOf(ContextTooSmallError);
});
