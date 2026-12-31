import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import { insertBlob, insertMaterial } from '../../src/db/repos/materialsRepo';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage } from '../../src/db/repos/messagesRepo';
import {
  getKnowledgeNotes,
  refreshKnowledgeNotes,
  type KnowledgeGenerateNotesFunction,
} from '../../src/knowledge/knowledgeNotes';
import {
  saveKnowledgeMaterialSelections,
  setKnowledgeMaterialPageLimit,
  type KnowledgeMaterialSelectionInput,
} from '../../src/knowledge/materialScope';
import { prepareDiscussion } from '../../src/materials/reader';
import { getKnowledgeSourcePreview } from '../../src/knowledge/navigation';
import { loadKnowledgeAuthorizedPassages, loadKnowledgeProjectSources } from '../../src/knowledge/scopedSources';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import {
  getKnowledgeNoteEvidence,
  writeKnowledgeCard,
} from '../../src/knowledge/storage';
import type {
  KnowledgeCard,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeSourceHandle,
  KnowledgeSourceRef,
} from '../../src/knowledge/types';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';
const PAGE1 = 'First page states the feature flag incident. Approved wording follows.';
const PAGE2 = 'Second page discusses late intervention.';
const PAGE3 = 'Third page holds the unique future name ZqxFutureMarker.';

const BUDGETS: KnowledgeEngineBudgets = {
  inputTokens: 10000, outputTokens: 256, maxReadCalls: 100, maxReadTextChars: 100000,
};
const unusedComplete = async (): Promise<string> => 'unused';

function selectionFor(text: string, page: number, pageText: string): KnowledgeMaterialSelectionInput {
  const start = pageText.indexOf(text);
  if (start < 0) throw new Error('Selection text is missing from the page.');
  return { page, start, end: start + text.length, text };
}

type Setup = {
  db: SqlDriver; projectId: string; chatRef: KnowledgeSourceRef; passageRef: KnowledgeSourceRef;
};

async function setup(): Promise<Setup> {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Material notes' });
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
  return { db, projectId: project.id, chatRef, passageRef: passage.ref };
}

async function discussionHandle(ctx: KnowledgeEngineContext, cardId: string, index = 0): Promise<KnowledgeSourceHandle> {
  const page = await ctx.reads.discussions(cardId, { limit: 10 });
  const handle = page.items[0]?.sourceHandles[index];
  if (!handle) throw new Error(`No discussion handle for ${cardId} at ${index}.`);
  return handle;
}

function refresh(s: Setup, generateNotes: KnowledgeGenerateNotesFunction) {
  return refreshKnowledgeNotes({
    db: s.db, engine: generateNotes, complete: unusedComplete, budgets: BUDGETS,
    projectId: s.projectId, scope: { kind: 'project' }, now: '2026-01-02T00:00:00.000Z',
  });
}

// Open the passage handle but cite only the chat handle.
const citeChatOnly: KnowledgeGenerateNotesFunction = async (ctx, input) => {
  if (input.mode === 'plan') {
    return { mode: 'plan', items: [
      { key: 'mixed', title: 'Mixed', cardIds: ['mixed-card'], connectionIds: [] },
      { key: 'chat', title: 'Chat', cardIds: ['chat-card'], connectionIds: [] },
    ] };
  }
  if (input.mode !== 'section') throw new Error('Expected a separate section call.');
  const mixed = input.item.key === 'mixed';
  const chatHandle = await discussionHandle(ctx, mixed ? 'mixed-card' : 'chat-card');
  if (mixed) await ctx.reads.source(await discussionHandle(ctx, 'mixed-card', 1));
  return { mode: 'section', section: {
    ...input.item, markdown: 'Note. [Source](#knowledge-source-c1)', citations: { c1: { handle: chatHandle } },
  } };
};

test('A11 notes record uncited opened passage evidence and read fresh before narrowing', async () => {
  const s = await setup();
  const result = await refresh(s, citeChatOnly);
  expect(result.status).toBe('refreshed');
  if (result.status !== 'refreshed') return;
  expect((await getKnowledgeNotes(s.db, s.projectId, { kind: 'project' })).status).toBe('fresh');
  const evidence = await getKnowledgeNoteEvidence(s.db, s.projectId, { kind: 'project' });
  const mixedSection = result.note.sections.find((section) => section.title === 'Mixed');
  if (!mixedSection || !evidence) throw new Error('Evidence or section is missing.');
  expect(evidence.sections[mixedSection.id]?.refs.some(
    (ref) => JSON.stringify(ref) === JSON.stringify(s.passageRef),
  )).toBe(true);
  expect(evidence.sections[mixedSection.id]?.policyRevisions).toEqual({ 'mat-1': 2 });
});

test('A11 narrowing hides the passage-backed note section and preserves the chat section', async () => {
  const s = await setup();
  const result = await refresh(s, citeChatOnly);
  expect(result.status).toBe('refreshed');
  if (result.status !== 'refreshed') return;
  const mixedId = result.note.sections.find((section) => section.title === 'Mixed')?.id;
  if (!mixedId) throw new Error('Mixed section is missing.');

  expect((await setKnowledgeMaterialPageLimit(s.db, s.projectId, 'mat-1', 1)).status).toBe('saved');
  const read = await getKnowledgeNotes(s.db, s.projectId, { kind: 'project' });
  expect(read.status).toBe('stale');
  if (read.status !== 'stale') return;
  expect(read.staleSectionIds).toEqual([mixedId]);
  expect(read.note?.sections.map((section) => section.title)).toEqual(['Chat']);
});

test('A11 narrowing during notes generation rejects publication', async () => {
  const s = await setup();
  const narrowing: KnowledgeGenerateNotesFunction = async (ctx, input) => {
    const result = await citeChatOnly(ctx, input);
    if (input.mode === 'section' && input.item.key === 'mixed') {
      await setKnowledgeMaterialPageLimit(s.db, s.projectId, 'mat-1', 1);
    }
    return result;
  };
  const result = await refresh(s, narrowing);
  expect(result.status).toBe('error');
  if (result.status === 'error') expect(result.error.code).toBe('conflict');
  expect(await getKnowledgeNotes(s.db, s.projectId, { kind: 'project' })).toEqual({
    status: 'missing', scope: { kind: 'project' },
  });
  expect(await getKnowledgeNoteEvidence(s.db, s.projectId, { kind: 'project' })).toBeNull();
});


test('book questions need an approved anchor and assistant answers without input proof stay out', async () => {
  const { db, projectId } = await setup();
  const ctx = testCtx(db);
  await prepareDiscussion(ctx, {
    id: 'book-topic', projectId, materialId: 'mat-1', version: 'sha-1',
    selection: { type: 'text', ranges: [selectionFor('late intervention', 2, PAGE2)] },
  }, 'What is the reason for the intervention?');
  await prepareDiscussion(ctx, {
    id: 'unread-topic', projectId, materialId: 'mat-1', version: 'sha-1',
    selection: { type: 'text', ranges: [selectionFor('ZqxFutureMarker', 3, PAGE3)] },
  }, 'What happened on the next page?');
  await insertMessage(db, { id: 'book-user', threadId: 'book-topic', parentId: null, role: 'user',
    content: 'What is the reason for the intervention?', now: NOW });
  await insertMessage(db, { id: 'book-assistant', threadId: 'book-topic', parentId: 'book-user', role: 'assistant',
    content: 'The next page mentions ZqxFutureMarker.', now: NOW });
  await insertMessage(db, { id: 'future-user', threadId: 'unread-topic', parentId: null, role: 'user',
    content: 'What is ZqxFutureMarker?', now: NOW });
  const result = await loadKnowledgeProjectSources(db, projectId);
  expect(result.incompleteBookCoverage).toBe(true);
  expect(result.sources.map(({ sourceKey }) => sourceKey)).toContain('book-user');
  expect(JSON.stringify(result.sources)).not.toContain('ZqxFutureMarker');
  const source = result.sources.find(({ sourceKey }) => sourceKey === 'book-user');
  if (!source) throw new Error('Expected the authorized question.');
  expect(source.ref).toMatchObject({ chatId: null, documentMaterialId: 'mat-1' });
  expect(await getKnowledgeSourcePreview(db, projectId, source.ref)).toMatchObject({ status: 'available', text: source.text });
  const foreign = await createProject(ctx, { title: 'Foreign' });
  expect(await getKnowledgeSourcePreview(db, foreign.id, source.ref)).toEqual({ status: 'unavailable' });
  await setKnowledgeMaterialPageLimit(db, projectId, 'mat-1', 1);
  expect(await getKnowledgeSourcePreview(db, projectId, source.ref)).toEqual({ status: 'unavailable' });
  expect((await loadKnowledgeProjectSources(db, projectId)).sources.map(({ sourceKey }) => sourceKey)).not.toContain('book-user');
});
