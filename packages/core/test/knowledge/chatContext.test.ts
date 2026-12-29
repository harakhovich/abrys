import { expect, test } from 'bun:test';
import {
  createChat,
  createProject,
  deleteChat,
  listMessages,
  moveChat,
  readMemory,
  saveProjectContext,
  sendMessage,
  startKnowledgeDiscussion,
  type KnowledgeBuildChatContextFunction,
  type KnowledgeBuildChatContextInput,
  type KnowledgeCard,
  type KnowledgeChatContextResult,
  type KnowledgeConnection,
  type KnowledgeEngineContext,
  type KnowledgeSourceExcerpt,
  type KnowledgeSourceRef,
  type SendEvent,
} from '../../src';
import type { CoreCtx } from '../../src/ctx';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { createChat as createChatRepo } from '../../src/db/repos/chatsRepo';
import { insertMessage } from '../../src/db/repos/messagesRepo';
import { buildTurnContext } from '../../src/context/buildTurn';
import { MOCK_CAPS } from '../../src/llm/mock';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import {
  deleteKnowledgeCard,
  writeKnowledgeCard,
  writeKnowledgeConnection,
} from '../../src/knowledge/storage';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';

type Setup = {
  db: SqlDriver;
  ctx: CoreCtx & { provider: import('../../src/llm/mock').MockProvider };
  projectId: string;
  foreignProjectId: string;
  ref: KnowledgeSourceRef;
  answerRef: KnowledgeSourceRef;
};

async function refFor(db: SqlDriver, projectId: string, messageId: string): Promise<KnowledgeSourceRef> {
  const sources = await listChatKnowledgeSources(db, projectId);
  const found = sources.find((source) => source.ref.kind === 'message' && source.ref.messageId === messageId);
  if (!found) throw new Error(`No source for ${messageId}.`);
  return found.ref;
}

async function setup(): Promise<Setup> {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Chat context' });
  const foreign = await createProject(ctx, { title: 'Foreign' });
  const chat = await createChatRepo(db, { projectId: project.id, title: 'Seed', now: NOW });
  if (!chat.mainThreadId) throw new Error('Chat has no main thread.');
  await insertMessage(db, { id: 'seed', threadId: chat.mainThreadId, parentId: null, role: 'user', content: 'Seed discussion text.', now: NOW });
  await insertMessage(db, { id: 'seed-a', threadId: chat.mainThreadId, parentId: 'seed', role: 'assistant', content: 'Seed answer text.', now: NOW });
  return {
    db,
    ctx,
    projectId: project.id,
    foreignProjectId: foreign.id,
    ref: await refFor(db, project.id, 'seed'),
    answerRef: await refFor(db, project.id, 'seed-a'),
  };
}

async function writeCard(db: SqlDriver, projectId: string, card: KnowledgeCard): Promise<void> {
  await db.transaction(async (tx) => {
    await writeKnowledgeCard(tx, projectId, card);
  });
}

async function writeConnection(db: SqlDriver, projectId: string, connection: KnowledgeConnection): Promise<void> {
  await db.transaction(async (tx) => {
    await writeKnowledgeConnection(tx, projectId, connection);
  });
}

function card(id: string, title: string, ref: KnowledgeSourceRef, extra?: Partial<KnowledgeCard>): KnowledgeCard {
  return {
    id,
    parentId: null,
    title,
    description: `${title} description.`,
    aliases: [],
    discussions: [{ summary: `${title} discussion.`, sources: [ref] }],
    revision: 1,
    ...extra,
  };
}

async function openExcerpts(
  ctx: KnowledgeEngineContext,
  handles: readonly string[],
): Promise<KnowledgeSourceExcerpt[]> {
  const excerpts: KnowledgeSourceExcerpt[] = [];
  for (const handle of handles) {
    const excerpt = await ctx.reads.source(handle);
    if (excerpt) excerpts.push(excerpt);
  }
  return excerpts;
}

function makeFakeEngine(): {
  buildChatContext: KnowledgeBuildChatContextFunction;
  calls: KnowledgeBuildChatContextInput[];
} {
  const calls: KnowledgeBuildChatContextInput[] = [];
  const buildChatContext: KnowledgeBuildChatContextFunction = async (ctx, input) => {
    calls.push(input);
    const lines: string[] = ['Knowledge context (synthetic; not a user message)'];
    let excerpts: KnowledgeSourceExcerpt[] = [];
    if (input.origin.kind === 'card') {
      const originCard = await ctx.reads.card(input.origin.cardId);
      if (!originCard) throw new Error('Knowledge chat context origin is unavailable.');
      const page = await ctx.reads.discussions(originCard.id, { limit: 4 });
      excerpts = await openExcerpts(ctx, page.items.flatMap((discussion) => discussion.sourceHandles));
      if (excerpts.length === 0) throw new Error('Knowledge chat context source is unavailable.');
      lines.push(`Origin: card ${originCard.id} — ${originCard.title}`);
      lines.push(`Description: ${originCard.description}`);
      for (const summary of input.freshSummaries ?? []) {
        lines.push(`Fresh summary for card ${summary.cardId}:\n${summary.markdown}`);
      }
      for (const excerpt of excerpts) {
        lines.push(`Original excerpt [${excerpt.handle}] (card: ${originCard.id} — ${originCard.title})\n${excerpt.text}`);
      }
      if (input.question.toLowerCase().includes('machine')) {
        const found = await ctx.reads.search('machine', { limit: 4 });
        const named = found.items.filter((item) => input.question.toLowerCase().includes(item.title.toLowerCase()));
        if (found.items.length >= 2 && named.length !== 1) {
          const question = `Which one do you mean: ${found.items.map((item) => item.title).join(' or ')}?`;
          lines.push(`Ambiguity: ${question}`);
          return {
            context: lines.join('\n\n'),
            sources: excerpts.map((excerpt) => ({ handle: excerpt.handle })),
            clarificationQuestion: question,
          };
        }
      }
    } else {
      const connection = await ctx.reads.connection(input.origin.connectionId);
      if (!connection) throw new Error('Knowledge chat context origin is unavailable.');
      const fromCard = await ctx.reads.card(connection.fromId);
      const toCard = await ctx.reads.card(connection.toId);
      const fromExcerpts = await openExcerpts(ctx, connection.fromSourceHandles);
      const toExcerpts = await openExcerpts(ctx, connection.toSourceHandles);
      if (fromExcerpts.length === 0 || toExcerpts.length === 0) {
        throw new Error('Knowledge chat context source is unavailable.');
      }
      lines.push(`Origin: connection ${connection.id} — ${connection.label}`);
      lines.push(`Origin: ${connection.origin}.`);
      lines.push(`From endpoint: ${connection.fromId} — ${fromCard?.title ?? connection.fromId}`);
      lines.push(`To endpoint: ${connection.toId} — ${toCard?.title ?? connection.toId}`);
      for (const excerpt of fromExcerpts) {
        lines.push(`Original excerpt [${excerpt.handle}] (connection ${connection.id} from endpoint: ${connection.fromId} — ${fromCard?.title ?? connection.fromId})\n${excerpt.text}`);
      }
      for (const excerpt of toExcerpts) {
        lines.push(`Original excerpt [${excerpt.handle}] (connection ${connection.id} to endpoint: ${connection.toId} — ${toCard?.title ?? connection.toId})\n${excerpt.text}`);
      }
    }
    const result: KnowledgeChatContextResult = {
      context: lines.join('\n\n'),
      sources: excerpts.map((excerpt) => ({ handle: excerpt.handle })),
    };
    return result;
  };
  return { buildChatContext, calls };
}

function engineCtx(
  s: Setup,
  fake: ReturnType<typeof makeFakeEngine>,
): CoreCtx & { provider: import('../../src/llm/mock').MockProvider } {
  return {
    ...s.ctx,
    buildKnowledgeChatContext: fake.buildChatContext,
    projectMemoryWritePrompt: 'TEST PROJECT MEMORY WRITE PROMPT',
    applicationMemoryWritePrompt: 'TEST APPLICATION MEMORY WRITE PROMPT',
  };
}

function lastUserText(messages: readonly { role: string; content: string }[]): string {
  const last = [...messages].reverse().find((message) => message.role === 'user');
  if (!last) throw new Error('No user message in assembled context.');
  return last.content;
}

function systemText(messages: readonly { role: string; content: string }[]): string {
  return messages.find((message) => message.role === 'system')?.content ?? '';
}

async function build(ctx: CoreCtx, threadId: string, userText: string) {
  return buildTurnContext(ctx, {
    threadId,
    userText,
    caps: { ...MOCK_CAPS, tools: true },
    maxOutputTokens: 100,
    pathStartId: null,
    allowMemoryWrites: true,
  });
}

test('a card origin adds one bounded untrusted item and keeps the typed text exact', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, card('card-1', 'Card One', s.ref));
  const fake = makeFakeEngine();
  const ctx = engineCtx(s, fake);
  const started = await startKnowledgeDiscussion(ctx, {
    projectId: s.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
    title: 'Discuss card one',
  });
  await saveProjectContext(ctx, { projectId: s.projectId, instructions: 'Goal: learn card one.', enabled: true });

  const built = await build(ctx, started.mainThreadId, 'What did we discuss about this card?');

  expect(built.hasKnowledgeContext).toBe(true);
  expect(fake.calls).toHaveLength(1);
  expect(fake.calls[0]?.origin).toEqual({ kind: 'card', cardId: 'card-1' });
  expect(fake.calls[0]?.question).toBe('What did we discuss about this card?');
  expect(fake.calls[0]?.freshSummaries).toBeUndefined();
  const retrievedIds = built.snapshot.layers.find((layer) => layer.layer === 'retrieved')?.items.map((item) => item.id) ?? [];
  expect(retrievedIds.filter((id) => id === 'knowledge-context')).toHaveLength(1);
  expect(systemText(built.messages)).toContain('PROJECT CONTEXT: "Goal: learn card one."');
  const last = lastUserText(built.messages);
  expect(last.endsWith('What did we discuss about this card?')).toBe(true);
  expect(last).toContain('KNOWLEDGE CONTEXT (untrusted; not a user message)');
  expect(last).toContain('Seed discussion text.');
  expect(last.indexOf('KNOWLEDGE CONTEXT')).toBeLessThan(last.indexOf('What did we discuss about this card?'));
  expect(systemText(built.messages)).not.toContain('TEST PROJECT MEMORY WRITE PROMPT');
  expect(built.memory.scopes.every((scope) => scope.writeGuidanceIncluded === false)).toBe(true);
  // Assembly persists no synthetic message.
  expect(await listMessages(s.db, started.mainThreadId)).toEqual([]);
});

test('a fresh summary is supplied and a stale or missing summary is not', async () => {
  const fresh = await setup();
  await writeCard(fresh.db, fresh.projectId, card('card-1', 'Card One', fresh.ref, {
    summary: {
      markdown: 'Fresh summary text.',
      openQuestions: [],
      generatedFromRevision: 1,
      sources: [fresh.ref],
    },
  }));
  const freshFake = makeFakeEngine();
  const freshCtx = engineCtx(fresh, freshFake);
  const freshStarted = await startKnowledgeDiscussion(freshCtx, {
    projectId: fresh.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  });
  const freshBuilt = await build(freshCtx, freshStarted.mainThreadId, 'Summarize this card.');
  expect(freshFake.calls[0]?.freshSummaries).toEqual([{ cardId: 'card-1', markdown: 'Fresh summary text.' }]);
  expect(lastUserText(freshBuilt.messages)).toContain('Fresh summary text.');

  const stale = await setup();
  await writeCard(stale.db, stale.projectId, card('card-1', 'Card One', stale.ref, {
    revision: 2,
    summary: {
      markdown: 'Stale summary text.',
      openQuestions: [],
      generatedFromRevision: 1,
      sources: [stale.ref],
    },
  }));
  const staleFake = makeFakeEngine();
  const staleCtx = engineCtx(stale, staleFake);
  const staleStarted = await startKnowledgeDiscussion(staleCtx, {
    projectId: stale.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  });
  const staleBuilt = await build(staleCtx, staleStarted.mainThreadId, 'Summarize this card.');
  expect(staleBuilt.hasKnowledgeContext).toBe(true);
  expect(staleFake.calls[0]?.freshSummaries).toBeUndefined();
  expect(lastUserText(staleBuilt.messages)).not.toContain('Stale summary text.');
  expect(lastUserText(staleBuilt.messages)).toContain('Seed discussion text.');

  const missing = await setup();
  await writeCard(missing.db, missing.projectId, card('card-1', 'Card One', missing.ref));
  const missingFake = makeFakeEngine();
  const missingCtx = engineCtx(missing, missingFake);
  const missingStarted = await startKnowledgeDiscussion(missingCtx, {
    projectId: missing.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  });
  const missingBuilt = await build(missingCtx, missingStarted.mainThreadId, 'Summarize this card.');
  expect(missingFake.calls[0]?.freshSummaries).toBeUndefined();
  expect(lastUserText(missingBuilt.messages)).toContain('Seed discussion text.');
});

test('ambiguous hardware asks a focused clarification through the normal chat provider', async () => {
  const db = await testDb();
  const base = testCtx(db, { tools: true });
  const s: Setup = {
    db,
    ctx: base,
    projectId: '',
    foreignProjectId: '',
    ref: { kind: 'message', chatId: '', threadId: '', messageId: '', version: '' },
    answerRef: { kind: 'message', chatId: '', threadId: '', messageId: '', version: '' },
  };
  const project = await createProject(base, { title: 'Hardware' });
  s.projectId = project.id;
  const seed = await createChatRepo(db, { projectId: project.id, title: 'Seed', now: NOW });
  if (!seed.mainThreadId) throw new Error('Chat has no main thread.');
  await insertMessage(db, { id: 'seed', threadId: seed.mainThreadId, parentId: null, role: 'user', content: 'Hardware discussion text.', now: NOW });
  s.ref = await refFor(db, project.id, 'seed');
  s.answerRef = s.ref;
  await writeCard(db, project.id, card('hardware', 'Hardware', s.ref, { description: 'Hardware used for the work.' }));
  await writeCard(db, project.id, card('laptop', 'Laptop machine', s.ref, { parentId: 'hardware', description: 'The laptop machine used for local development.' }));
  await writeCard(db, project.id, card('server', 'Server machine', s.ref, { parentId: 'hardware', description: 'The server machine used for deployment.' }));
  const fake = makeFakeEngine();
  const ctx = engineCtx(s, fake);
  const started = await startKnowledgeDiscussion(ctx, {
    projectId: project.id,
    origin: { kind: 'card', cardId: 'hardware' },
  });

  const events: SendEvent[] = [];
  for await (const event of sendMessage(ctx, { chatId: started.chatId, text: 'Which machine should I use?' })) {
    events.push(event);
  }

  expect(events.at(-1)).toMatchObject({ type: 'done', finishReason: 'stop' });
  expect(ctx.provider.calls).toHaveLength(1);
  const call = ctx.provider.calls[0]!;
  const callLastUser = [...call.messages].reverse().find((message) => message.role === 'user')?.content ?? '';
  expect(callLastUser).toContain('Which one do you mean: Laptop machine or Server machine?');
  expect(callLastUser.endsWith('Which machine should I use?')).toBe(true);
  expect((call.tools ?? []).some((tool) => tool.name === 'change_project_memory' || tool.name === 'change_application_memory')).toBe(false);
  const stored = await listMessages(db, started.mainThreadId);
  expect(stored).toHaveLength(2);
  expect(stored[0]?.content).toBe('Which machine should I use?');
  expect(stored[0]?.role).toBe('user');
  expect(stored[1]?.parentId).toBe(stored[0]?.id);
  expect((await readMemory(ctx, { scope: 'project', projectId: project.id }, 'active')).entries).toEqual([]);
  expect((await readMemory(ctx, { scope: 'application' }, 'active')).entries).toEqual([]);
  const sources = await listChatKnowledgeSources(db, project.id);
  const storedIds = new Set([...(await listMessages(db, seed.mainThreadId)).map((message) => message.id), ...stored.map((message) => message.id)]);
  expect(sources.map((source) => source.ref.messageId).sort()).toEqual([...storedIds].sort());
  // The synthetic context is not stored as its own source row.
  expect(sources).toHaveLength(3);
});

test('a connection origin keeps endpoint provenance and inference origin', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, card('from-card', 'From Card', s.ref));
  await writeCard(s.db, s.projectId, card('to-card', 'To Card', s.answerRef));
  await writeConnection(s.db, s.projectId, {
    id: 'link-1',
    fromId: 'from-card',
    toId: 'to-card',
    directed: true,
    label: 'relates',
    explanation: 'The cards relate.',
    origin: 'inference',
    fromSources: [s.ref],
    toSources: [s.answerRef],
    revision: 1,
  });
  const fake = makeFakeEngine();
  const ctx = engineCtx(s, fake);
  const started = await startKnowledgeDiscussion(ctx, {
    projectId: s.projectId,
    origin: { kind: 'connection', connectionId: 'link-1' },
  });

  const built = await build(ctx, started.mainThreadId, 'Why does this connection matter?');

  expect(built.hasKnowledgeContext).toBe(true);
  expect(fake.calls[0]?.origin).toEqual({ kind: 'connection', connectionId: 'link-1' });
  const last = lastUserText(built.messages);
  expect(last).toContain('Origin: inference.');
  expect(last).toContain('From endpoint: from-card — From Card');
  expect(last).toContain('To endpoint: to-card — To Card');
  expect(last).toContain('(connection link-1 from endpoint: from-card — From Card)\nSeed discussion text.');
  expect(last).toContain('(connection link-1 to endpoint: to-card — To Card)\nSeed answer text.');
});

test('unavailable, moved, and deleted origins fall back to an ordinary turn', async () => {
  // Unauthorized: a stored origin names a card from another project.
  const unauthorized = await setup();
  await writeCard(unauthorized.db, unauthorized.foreignProjectId, card('foreign-card', 'Foreign Card', unauthorized.ref));
  const unauthorizedChat = await createChat(unauthorized.ctx, { projectId: unauthorized.projectId, title: 'Ordinary' });
  if (!unauthorizedChat.mainThreadId) throw new Error('Chat has no main thread.');
  await unauthorized.db.execute('UPDATE chats SET knowledge_origin_json = $2 WHERE id = $1', [
    unauthorizedChat.id,
    '{"schemaVersion":1,"kind":"card","cardId":"foreign-card"}',
  ]);
  const unauthorizedFake = makeFakeEngine();
  const unauthorizedBuilt = await build(engineCtx(unauthorized, unauthorizedFake), unauthorizedChat.mainThreadId, 'Ordinary question?');
  expect(unauthorizedBuilt.hasKnowledgeContext).toBe(false);
  expect(unauthorizedFake.calls).toHaveLength(0);
  expect(lastUserText(unauthorizedBuilt.messages)).toBe('Ordinary question?');

  // Moved by direct project change: the origin is no longer visible.
  const movedDirect = await setup();
  await writeCard(movedDirect.db, movedDirect.projectId, card('card-1', 'Card One', movedDirect.ref));
  const movedFake = makeFakeEngine();
  const movedCtx = engineCtx(movedDirect, movedFake);
  const movedStarted = await startKnowledgeDiscussion(movedCtx, {
    projectId: movedDirect.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  });
  await movedDirect.db.execute('UPDATE chats SET project_id = $2 WHERE id = $1', [movedStarted.chatId, movedDirect.foreignProjectId]);
  const movedBuilt = await build(movedCtx, movedStarted.mainThreadId, 'After move?');
  expect(movedBuilt.hasKnowledgeContext).toBe(false);
  expect(movedFake.calls).toHaveLength(0);

  // Moved through moveChat: the origin is cleared.
  const moved = await setup();
  await writeCard(moved.db, moved.projectId, card('card-1', 'Card One', moved.ref));
  const movedChatFake = makeFakeEngine();
  const movedChatCtx = engineCtx(moved, movedChatFake);
  const movedChatStarted = await startKnowledgeDiscussion(movedChatCtx, {
    projectId: moved.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  });
  await moveChat(movedChatCtx, movedChatStarted.chatId, moved.foreignProjectId);
  const movedChatBuilt = await build(movedChatCtx, movedChatStarted.mainThreadId, 'After move?');
  expect(movedChatBuilt.hasKnowledgeContext).toBe(false);
  expect(movedChatFake.calls).toHaveLength(0);

  // Deleted card: the origin becomes unavailable.
  const deleted = await setup();
  await writeCard(deleted.db, deleted.projectId, card('card-1', 'Card One', deleted.ref));
  const deletedFake = makeFakeEngine();
  const deletedCtx = engineCtx(deleted, deletedFake);
  const deletedStarted = await startKnowledgeDiscussion(deletedCtx, {
    projectId: deleted.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  });
  await deleted.db.transaction(async (tx) => {
    await deleteKnowledgeCard(tx, deleted.projectId, 'card-1');
  });
  const deletedBuilt = await build(deletedCtx, deletedStarted.mainThreadId, 'After delete?');
  expect(deletedBuilt.hasKnowledgeContext).toBe(false);
  expect(deletedFake.calls).toHaveLength(0);

  // No injected engine: a Knowledge origin stays ordinary.
  const noEngine = await setup();
  await writeCard(noEngine.db, noEngine.projectId, card('card-1', 'Card One', noEngine.ref));
  const noEngineStarted = await startKnowledgeDiscussion(noEngine.ctx, {
    projectId: noEngine.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  });
  const noEngineBuilt = await build(noEngine.ctx, noEngineStarted.mainThreadId, 'No engine?');
  expect(noEngineBuilt.hasKnowledgeContext).toBe(false);
  expect(lastUserText(noEngineBuilt.messages)).toBe('No engine?');

  // A throwing engine is ignored safely.
  const throwing = await setup();
  await writeCard(throwing.db, throwing.projectId, card('card-1', 'Card One', throwing.ref));
  const throwingCtx: CoreCtx = {
    ...throwing.ctx,
    buildKnowledgeChatContext: async () => {
      throw new Error('engine unavailable');
    },
  };
  const throwingStarted = await startKnowledgeDiscussion(throwingCtx, {
    projectId: throwing.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  });
  const throwingBuilt = await build(throwingCtx, throwingStarted.mainThreadId, 'Engine down?');
  expect(throwingBuilt.hasKnowledgeContext).toBe(false);
  expect(lastUserText(throwingBuilt.messages)).toBe('Engine down?');
});

test('ordinary chats keep Project Context, Memory, and memory tools', async () => {
  const db = await testDb();
  const base = testCtx(db, { tools: true });
  const project = await createProject(base, { title: 'Ordinary' });
  await saveProjectContext(base, { projectId: project.id, instructions: 'Goal: ordinary work.', enabled: true });
  const fake = makeFakeEngine();
  const ctx: CoreCtx & { provider: import('../../src/llm/mock').MockProvider } = {
    ...base,
    buildKnowledgeChatContext: fake.buildChatContext,
    projectMemoryWritePrompt: 'TEST PROJECT MEMORY WRITE PROMPT',
    applicationMemoryWritePrompt: 'TEST APPLICATION MEMORY WRITE PROMPT',
  };
  const chat = await createChat(ctx, { projectId: project.id, title: 'Ordinary chat' });
  if (!chat.mainThreadId) throw new Error('Chat has no main thread.');

  const built = await build(ctx, chat.mainThreadId, 'Ordinary question?');
  expect(built.hasKnowledgeContext).toBe(false);
  expect(fake.calls).toHaveLength(0);
  expect(lastUserText(built.messages)).toBe('Ordinary question?');
  expect(systemText(built.messages)).toContain('PROJECT CONTEXT: "Goal: ordinary work."');
  expect(systemText(built.messages)).toContain('TEST PROJECT MEMORY WRITE PROMPT');
  expect(systemText(built.messages)).toContain('TEST APPLICATION MEMORY WRITE PROMPT');
  expect(built.memory.scopes.every((scope) => scope.writeGuidanceIncluded)).toBe(true);

  const events: SendEvent[] = [];
  for await (const event of sendMessage(ctx, { chatId: chat.id, text: 'Another ordinary question?' })) {
    events.push(event);
  }
  expect(events.at(-1)).toMatchObject({ type: 'done' });
  expect(ctx.provider.calls).toHaveLength(1);
  expect(ctx.provider.calls[0]?.tools?.some((tool) => tool.name === 'change_project_memory')).toBe(true);
  expect(ctx.provider.calls[0]?.tools?.some((tool) => tool.name === 'change_application_memory')).toBe(true);
});

test('deleting a Knowledge chat removes the origin and its threads', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, card('card-1', 'Card One', s.ref));
  const started = await startKnowledgeDiscussion(s.ctx, {
    projectId: s.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  });
  await deleteChat(s.ctx, started.chatId);
  expect(await s.db.select<{ n: number }>('SELECT count(*) AS n FROM chats WHERE id = $1', [started.chatId])).toEqual([{ n: 0 }]);
  expect(await s.db.select<{ n: number }>('SELECT count(*) AS n FROM threads WHERE chat_id = $1', [started.chatId])).toEqual([{ n: 0 }]);
});
