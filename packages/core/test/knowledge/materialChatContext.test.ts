import { expect, test } from 'bun:test';
import {
  createProject,
  startKnowledgeDiscussion,
  type CoreCtx,
  type KnowledgeBuildChatContextFunction,
  type KnowledgeEngineContext,
} from '../../src';
import { insertBlob, insertMaterial } from '../../src/db/repos/materialsRepo';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage } from '../../src/db/repos/messagesRepo';
import { buildTurnContext } from '../../src/context/buildTurn';
import { MOCK_CAPS } from '../../src/llm/mock';
import {
  saveKnowledgeMaterialSelections,
  setKnowledgeMaterialPageLimit,
  type KnowledgeMaterialSelectionInput,
} from '../../src/knowledge/materialScope';
import { loadKnowledgeAuthorizedPassages } from '../../src/knowledge/scopedSources';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import { writeKnowledgeCard } from '../../src/knowledge/storage';
import type { KnowledgeCard, KnowledgeSourceRef } from '../../src/knowledge/types';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';
const PAGE1 = 'First page states the feature flag incident. Approved wording follows.';
const PAGE2 = 'Second page discusses late intervention.';
const PAGE3 = 'Third page holds the unique future name ZqxFutureMarker.';

function selectionFor(text: string, page: number, pageText: string): KnowledgeMaterialSelectionInput {
  const start = pageText.indexOf(text);
  if (start < 0) throw new Error('Selection text is missing from the page.');
  return { page, start, end: start + text.length, text };
}

type Setup = {
  db: SqlDriver; projectId: string; passageRef: KnowledgeSourceRef; chatRef: KnowledgeSourceRef;
};

async function setup(): Promise<Setup> {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Material chat' });
  const chat = await createChat(db, { projectId: project.id, title: 'Chat', now: NOW });
  if (!chat.mainThreadId) throw new Error('Chat has no main thread.');
  await insertMessage(db, { id: 'seed', threadId: chat.mainThreadId, parentId: null, role: 'user', content: 'Ordinary chat evidence.', now: NOW });
  await insertBlob(db, { sha256: 'sha-1', size: 1, mime: 'text/plain', relPath: 'mat-1.txt', now: NOW });
  await insertMaterial(db, { id: 'mat-1', projectId: project.id, kind: 'markdown', title: 'mat-1', status: 'ready', blobSha256: 'sha-1', now: NOW });
  for (const [page, text] of [[1, PAGE1], [2, PAGE2], [3, PAGE3]] as const) {
    await db.execute('INSERT INTO pages (material_id, page_no, text) VALUES ($1, $2, $3)', ['mat-1', page, text]);
  }
  expect((await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 2)).status).toBe('saved');
  expect((await saveKnowledgeMaterialSelections(db, project.id, 'mat-1', {
    kind: 'explicit',
    selections: [
      selectionFor('feature flag incident', 1, PAGE1),
      selectionFor('late intervention', 2, PAGE2),
    ],
  })).status).toBe('saved');
  const passages = await loadKnowledgeAuthorizedPassages(db, project.id);
  const passage = passages.passages.find((entry) => entry.text === 'late intervention');
  const chatRef = (await listChatKnowledgeSources(db, project.id))[0]?.ref;
  if (!passage || !chatRef) throw new Error('Setup source is missing.');
  const mixed: KnowledgeCard = {
    id: 'mixed-card', parentId: null, title: 'Mixed topic', description: 'Mixed.',
    aliases: [], discussions: [{ summary: 'Mixed discussion.', sources: [chatRef, passage.ref] }], revision: 1,
  };
  const chatOnly: KnowledgeCard = {
    id: 'chat-card', parentId: null, title: 'Chat only', description: 'Chat only.',
    aliases: [], discussions: [{ summary: 'Chat discussion.', sources: [chatRef] }], revision: 1,
  };
  await db.transaction(async (tx) => {
    await writeKnowledgeCard(tx, project.id, mixed);
    await writeKnowledgeCard(tx, project.id, chatOnly);
  });
  return { db, projectId: project.id, passageRef: passage.ref, chatRef };
}

async function build(ctx: CoreCtx, threadId: string, userText: string) {
  return buildTurnContext(ctx, {
    threadId, userText, caps: { ...MOCK_CAPS, tools: true },
    maxOutputTokens: 100, pathStartId: null, allowMemoryWrites: true,
  });
}

function lastUserText(messages: readonly { role: string; content: string }[]): string {
  const last = [...messages].reverse().find((message) => message.role === 'user');
  if (!last) throw new Error('No user message in assembled context.');
  return last.content;
}

async function openPassageExcerpt(ctx: KnowledgeEngineContext) {
  const page = await ctx.reads.discussions('mixed-card', { limit: 4 });
  const handle = page.items[0]?.sourceHandles[1];
  if (!handle) throw new Error('Passage handle is missing.');
  const excerpt = await ctx.reads.source(handle);
  if (!excerpt) throw new Error('Passage excerpt is missing.');
  return excerpt;
}

const authorizedEngine: KnowledgeBuildChatContextFunction = async (ctx) => {
  const excerpt = await openPassageExcerpt(ctx);
  return { context: `Passage excerpt: ${excerpt.text}`, sources: [{ handle: excerpt.handle }] };
};

test('A11 chat context includes an authorized passage before narrowing and drops it after', async () => {
  const s = await setup();
  const ctx: CoreCtx = { ...testCtx(s.db), buildKnowledgeChatContext: authorizedEngine };
  const started = await startKnowledgeDiscussion(ctx, {
    projectId: s.projectId, origin: { kind: 'card', cardId: 'mixed-card' },
  });
  const before = await build(ctx, started.mainThreadId, 'What does the passage say?');
  expect(before.hasKnowledgeContext).toBe(true);
  expect(lastUserText(before.messages)).toContain('late intervention');

  expect((await setKnowledgeMaterialPageLimit(s.db, s.projectId, 'mat-1', 1)).status).toBe('saved');
  const after = await build(ctx, started.mainThreadId, 'What does the passage say?');
  expect(after.hasKnowledgeContext).toBe(false);
  expect(lastUserText(after.messages)).not.toContain('late intervention');
});

test('A11 narrowing during chat context build rejects the in-flight result', async () => {
  const s = await setup();
  const narrowing: KnowledgeBuildChatContextFunction = async (ctx) => {
    const excerpt = await openPassageExcerpt(ctx);
    await setKnowledgeMaterialPageLimit(s.db, s.projectId, 'mat-1', 1);
    return { context: `Passage excerpt: ${excerpt.text}`, sources: [{ handle: excerpt.handle }] };
  };
  const ctx: CoreCtx = { ...testCtx(s.db), buildKnowledgeChatContext: narrowing };
  const started = await startKnowledgeDiscussion(ctx, {
    projectId: s.projectId, origin: { kind: 'card', cardId: 'mixed-card' },
  });
  const built = await build(ctx, started.mainThreadId, 'What does the passage say?');
  expect(built.hasKnowledgeContext).toBe(false);
  expect(lastUserText(built.messages)).not.toContain('late intervention');
});
