import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import { insertBlob, insertMaterial } from '../../src/db/repos/materialsRepo';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage } from '../../src/db/repos/messagesRepo';
import {
  getKnowledgeSummary,
  refreshKnowledgeSummary,
  type KnowledgeGenerateSummaryFunction,
} from '../../src/knowledge/cardSummary';
import {
  replaceKnowledgeMaterialSelections,
  saveKnowledgeMaterialSelections,
  setKnowledgeMaterialPageLimit,
  type KnowledgeMaterialSelectionInput,
} from '../../src/knowledge/materialScope';
import { loadKnowledgeAuthorizedPassages } from '../../src/knowledge/scopedSources';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import {
  getKnowledgeSummaryEvidence,
  writeKnowledgeCard,
} from '../../src/knowledge/storage';
import type {
  KnowledgeCard,
  KnowledgeEngineBudgets,
  KnowledgeSourceRef,
} from '../../src/knowledge/types';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';
const PAGE1 = 'First page states the feature flag incident. Approved wording follows.';
const PAGE2 = 'Second page discusses late intervention.';
const PAGE3 = 'Third page holds the unique future name ZqxFutureMarker.';

const BUDGETS: KnowledgeEngineBudgets = {
  inputTokens: 10000, outputTokens: 256, maxReadCalls: 20, maxReadTextChars: 100000,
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
  const project = await createProject(ctx, { title: 'Material summary' });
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

function refresh(s: Setup, generateSummary: KnowledgeGenerateSummaryFunction, cardId: string) {
  return refreshKnowledgeSummary({
    db: s.db, engine: generateSummary, complete: unusedComplete, budgets: BUDGETS,
    projectId: s.projectId, cardId,
  });
}

// Cite only the chat handle. The passage was sent in the draft
// but is omitted from the summary citations.
function chatOnlyDraft(): KnowledgeGenerateSummaryFunction {
  return async (_ctx, input) => {
    const handle = input.discussions[0]?.sources[0]?.handle;
    if (!handle) throw new Error('Draft has no chat handle.');
    return { markdown: '# Mixed', openQuestions: [], sources: [{ handle }] };
  };
}

test('A11 summary records uncited passage evidence and is fresh before narrowing', async () => {
  const s = await setup();
  const result = await refresh(s, chatOnlyDraft(), 'mixed-card');
  expect(result.status).toBe('refreshed');
  if (result.status === 'refreshed') expect(result.summary.sources).toEqual([s.chatRef]);
  const evidence = await getKnowledgeSummaryEvidence(s.db, s.projectId, 'mixed-card');
  expect(evidence?.refs).toEqual([s.chatRef, s.passageRef]);
  expect(evidence?.policyRevisions).toEqual({ 'mat-1': 2 });
  expect((await getKnowledgeSummary(s.db, s.projectId, 'mixed-card')).status).toBe('fresh');
});

test('A11 narrowing withholds summary text from uncited passage evidence and preserves a chat-only summary', async () => {
  const s = await setup();
  expect((await refresh(s, chatOnlyDraft(), 'mixed-card')).status).toBe('refreshed');
  expect((await refresh(s, async (_ctx, input) => ({
    markdown: '# Chat only', openQuestions: [],
    sources: input.discussions.flatMap((discussion) => discussion.sources),
  }), 'chat-card')).status).toBe('refreshed');

  expect((await setKnowledgeMaterialPageLimit(s.db, s.projectId, 'mat-1', 1)).status).toBe('saved');
  expect(await getKnowledgeSummary(s.db, s.projectId, 'mixed-card')).toEqual({
    status: 'stale', cardId: 'mixed-card', cardRevision: 1, generatedFromRevision: 1,
  });
  expect((await getKnowledgeSummary(s.db, s.projectId, 'chat-card')).status).toBe('fresh');
});

test('A11 replacing selections removes uncited passage evidence from the summary', async () => {
  const s = await setup();
  expect((await refresh(s, chatOnlyDraft(), 'mixed-card')).status).toBe('refreshed');
  expect((await getKnowledgeSummary(s.db, s.projectId, 'mixed-card')).status).toBe('fresh');
  // Replace the selection set so the page-2 passage is no longer authorized.
  expect((await replaceKnowledgeMaterialSelections(s.db, s.projectId, 'mat-1', {
    kind: 'explicit',
    selections: [selectionFor('feature flag incident', 1, PAGE1)],
  })).status).toBe('saved');
  expect((await getKnowledgeSummary(s.db, s.projectId, 'mixed-card')).status).toBe('stale');
});

test('A11 narrowing during summary generation rejects publication', async () => {
  const s = await setup();
  const narrowing: KnowledgeGenerateSummaryFunction = async (_ctx, input) => {
    await setKnowledgeMaterialPageLimit(s.db, s.projectId, 'mat-1', 1);
    return {
      markdown: '# Late', openQuestions: [],
      sources: input.discussions.flatMap((discussion) => discussion.sources),
    };
  };
  expect(await refresh(s, narrowing, 'mixed-card')).toEqual({
    status: 'error',
    error: { code: 'conflict', message: 'Knowledge card changed during summary refresh.', retryable: true },
  });
  expect(await getKnowledgeSummary(s.db, s.projectId, 'mixed-card')).toEqual({
    status: 'missing', cardId: 'mixed-card', cardRevision: 1,
  });
  expect(await getKnowledgeSummaryEvidence(s.db, s.projectId, 'mixed-card')).toBeNull();
});
