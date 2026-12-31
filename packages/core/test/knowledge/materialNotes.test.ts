import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import { insertBlob, insertMaterial } from '../../src/db/repos/materialsRepo';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage } from '../../src/db/repos/messagesRepo';
import {
  readSourceBasedProjectNotes,
  refreshSourceBasedProjectNotes,
  type KnowledgeGenerateNotesFunction,
} from '../../src/knowledge/projectNotes';
import {
  saveKnowledgeMaterialSelections,
  setKnowledgeMaterialPageLimit,
  type KnowledgeMaterialSelectionInput,
} from '../../src/knowledge/materialScope';
import { prepareDiscussion } from '../../src/materials/reader';
import { getKnowledgeSourcePreview } from '../../src/knowledge/navigation';
import { loadKnowledgeProjectSources } from '../../src/knowledge/scopedSources';
import type { KnowledgeEngineBudgets } from '../../src/knowledge/types';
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

type Setup = { db: SqlDriver; projectId: string };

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
  return { db, projectId: project.id };
}

function refresh(s: Setup, engine: KnowledgeGenerateNotesFunction) {
  return refreshSourceBasedProjectNotes({
    ...s, engine, complete: unusedComplete, budgets: BUDGETS, now: '2026-01-02T00:00:00.000Z',
  });
}

const citeChatOnly: KnowledgeGenerateNotesFunction = async (_ctx, input) => {
  const chat = input.sources.find(({ role }) => role === 'user');
  if (!chat) throw new Error('Expected chat evidence.');
  if (input.mode === 'plan') {
    expect(input.sources.some(({ text }) => text === 'late intervention')).toBe(true);
    expect(input.sources.some(({ text }) => text.includes('ZqxFutureMarker'))).toBe(false);
    return { mode: 'plan', items: [{ key: 'mixed', title: 'Mixed', sourceHandles: input.sources.map(({ handle }) => handle) }] };
  }
  return { mode: 'section', section: {
    key: input.item.key, title: input.item.title, markdown: 'Note. [Source](#knowledge-source-c1)',
    citations: { c1: { handle: chat.handle } },
  } };
};

test('narrowing hides a published document even if the excluded input was not cited', async () => {
  const s = await setup();
  const result = await refresh(s, citeChatOnly);
  expect(result.status).toBe('refreshed');
  expect((await readSourceBasedProjectNotes(s.db, s.projectId)).status).toBe('fresh');
  await setKnowledgeMaterialPageLimit(s.db, s.projectId, 'mat-1', 1);
  const read = await readSourceBasedProjectNotes(s.db, s.projectId);
  expect(read.status).toBe('stale');
  expect('note' in read).toBe(false);
});

test('narrowing during section generation rejects publication', async () => {
  const s = await setup();
  const result = await refresh(s, async (ctx, input) => {
    const draft = await citeChatOnly(ctx, input);
    if (input.mode === 'section') await setKnowledgeMaterialPageLimit(s.db, s.projectId, 'mat-1', 1);
    return draft;
  });
  expect(result).toMatchObject({ status: 'error', error: { code: 'conflict' } });
  expect(await readSourceBasedProjectNotes(s.db, s.projectId)).toEqual({ status: 'missing', scope: { kind: 'project' } });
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
