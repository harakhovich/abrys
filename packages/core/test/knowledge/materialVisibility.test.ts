import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import { insertBlob, insertMaterial } from '../../src/db/repos/materialsRepo';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage } from '../../src/db/repos/messagesRepo';
import {
  getKnowledgeCard,
  getKnowledgeMapOverview,
  getKnowledgeSourcePreview,
  searchKnowledgeCards,
} from '../../src/knowledge/navigation';
import { buildKnowledgeModelReads, createKnowledgeModelRun } from '../../src/knowledge/modelReads';
import {
  saveKnowledgeMaterialSelections,
  setKnowledgeMaterialPageLimit,
  type KnowledgeMaterialSelectionInput,
} from '../../src/knowledge/materialScope';
import { loadKnowledgeAuthorizedPassages } from '../../src/knowledge/scopedSources';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import { updateKnowledgeMap } from '../../src/knowledge/updateKnowledgeMap';
import { listKnowledgeGraphEvidence, writeKnowledgeCard } from '../../src/knowledge/storage';
import type { KnowledgeCard, KnowledgeEngineBudgets, KnowledgeSourceRef } from '../../src/knowledge/types';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';
const PAGE1 = 'First page states the feature flag incident. Approved wording follows.';
const PAGE2 = 'Second page discusses late intervention.';
const PAGE3 = 'Third page holds the unique future name ZqxFutureMarker.';

const BUDGETS: KnowledgeEngineBudgets = {
  inputTokens: 10000,
  outputTokens: 256,
  maxReadCalls: 20,
  maxReadTextChars: 100000,
};

function selectionFor(text: string, page: number, pageText: string): KnowledgeMaterialSelectionInput {
  const start = pageText.indexOf(text);
  if (start < 0) throw new Error('Selection text is missing from the page.');
  return { page, start, end: start + text.length, text };
}

async function setup(): Promise<{
  db: SqlDriver; projectId: string; passageRef: KnowledgeSourceRef; chatRef: KnowledgeSourceRef;
}> {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Material visibility' });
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
  if (!passage) throw new Error('Authorized passage is missing.');
  const chatRef = (await listChatKnowledgeSources(db, project.id))[0]?.ref;
  if (!chatRef) throw new Error('Chat source is missing.');
  const passageCard: KnowledgeCard = {
    id: 'passage-card', parentId: null, title: 'ZqxPassageTopic', description: 'Passage card.',
    aliases: [], discussions: [{ summary: 'Passage discussion.', sources: [passage.ref] }], revision: 1,
  };
  const chatCard: KnowledgeCard = {
    id: 'chat-card', parentId: null, title: 'Ordinary chat topic', description: 'Chat card.',
    aliases: [], discussions: [{ summary: 'Chat discussion.', sources: [chatRef] }], revision: 1,
  };
  await db.transaction(async (tx) => {
    await writeKnowledgeCard(tx, project.id, passageCard);
    await writeKnowledgeCard(tx, project.id, chatCard);
  });
  return { db, projectId: project.id, passageRef: passage.ref, chatRef };
}

test('A11 navigation shows an authorized passage card and previews only its authorized text', async () => {
  const s = await setup();
  expect((await getKnowledgeCard(s.db, s.projectId, 'passage-card'))?.id).toBe('passage-card');
  expect((await getKnowledgeSourcePreview(s.db, s.projectId, s.passageRef)).status).toBe('available');
  const preview = await getKnowledgeSourcePreview(s.db, s.projectId, s.passageRef);
  if (preview.status === 'available') {
    expect(preview.text).toBe('late intervention');
    expect(preview.role).toBe('material');
  }
  expect(JSON.stringify(await getKnowledgeMapOverview(s.db, s.projectId, { limit: 10 }))).toContain('ZqxPassageTopic');
  expect((await searchKnowledgeCards(s.db, s.projectId, 'ZqxPassageTopic', { limit: 10 })).items).toHaveLength(1);
});

test('A11 narrowing hides the passage card and preview but preserves the ordinary chat card', async () => {
  const s = await setup();
  expect((await setKnowledgeMaterialPageLimit(s.db, s.projectId, 'mat-1', 1)).status).toBe('saved');
  expect(await getKnowledgeCard(s.db, s.projectId, 'passage-card')).toBeNull();
  expect(await getKnowledgeSourcePreview(s.db, s.projectId, s.passageRef)).toEqual({ status: 'unavailable' });
  expect((await searchKnowledgeCards(s.db, s.projectId, 'ZqxPassageTopic', { limit: 10 })).items).toEqual([]);
  expect(JSON.stringify(await getKnowledgeMapOverview(s.db, s.projectId, { limit: 10 }))).not.toContain('ZqxPassageTopic');
  expect((await getKnowledgeCard(s.db, s.projectId, 'chat-card'))?.id).toBe('chat-card');
  expect((await getKnowledgeSourcePreview(s.db, s.projectId, s.chatRef)).status).toBe('available');
  // Model reads use the same visibility rule.
  const reads = buildKnowledgeModelReads({
    db: s.db, projectId: s.projectId, budgets: BUDGETS, run: createKnowledgeModelRun(),
    snapshot: {
      cards: [{
        id: 'passage-card', parentId: null, title: 'ZqxPassageTopic', description: 'Passage card.',
        aliases: [], discussions: [{ summary: 'Passage discussion.', sources: [s.passageRef] }], revision: 1,
      }], connections: [],
    },
  });
  expect(await reads.card('passage-card')).toBeNull();
  expect((await reads.overview({ limit: 10 })).items).toEqual([]);
});

test('ordinary management work survives revocation of a previously generated restricted CUDA card', async () => {
  const { db, projectId } = await setup();
  const bookResult = await updateKnowledgeMap({
    db, projectId, budgets: BUDGETS, complete: async () => '',
    engine: async (_ctx, input) => {
      const passage = input.batch.find(({ text }) => text === 'late intervention');
      return {
        createCards: passage ? [{
          tempId: 'cuda', parent: null, title: 'CUDA', description: 'Restricted GPU details.', aliases: [],
          discussion: { summary: passage.text, sources: [{ handle: passage.handle }] },
        }] : [],
        updateCards: [], createConnections: [], updateConnections: [],
      };
    },
  });
  expect(bookResult.status).toBe('committed');
  const [cuda] = (await searchKnowledgeCards(db, projectId, 'CUDA', { limit: 10 })).items;
  if (!cuda) throw new Error('The restricted CUDA card was not created.');
  expect((await listKnowledgeGraphEvidence(db, projectId)).get(`card/${cuda.id}`)?.refs.some(({ kind }) => kind === 'passage')).toBe(true);
  const chat = await createChat(db, { projectId, title: 'Engineering management', now: NOW });
  if (!chat.mainThreadId) throw new Error('Chat has no main thread.');
  await insertMessage(db, { id: 'manager', threadId: chat.mainThreadId, parentId: null, role: 'user', content: 'Use specific observations in performance feedback.', now: NOW });
  let materialVisibleToWriter = false;
  const result = await updateKnowledgeMap({
    db, projectId, budgets: BUDGETS, complete: async () => '',
    engine: async (ctx, input) => {
      materialVisibleToWriter = Boolean(input.catalogue?.cards.some(({ id }) => id === cuda.id)
        || await ctx.reads.card(cuda.id));
      const message = input.batch.find(({ text }) => text.startsWith('Use specific observations'));
      if (!message) throw new Error('The management message was not presented.');
      ctx.presentMapEvidence?.({
        graphIds: input.catalogue?.cards.map(({ id }) => id) ?? [],
        sourceHandles: [message.handle],
      });
      return {
        createCards: [{
          tempId: 'feedback', parent: null, title: 'Management feedback', description: message.text, aliases: [],
          discussion: { summary: message.text, sources: [{ handle: message.handle }] },
        }],
        updateCards: [], createConnections: [], updateConnections: [],
      };
    },
  });
  expect(result.status).toBe('committed');
  expect(materialVisibleToWriter).toBe(false);
  expect((await setKnowledgeMaterialPageLimit(db, projectId, 'mat-1', 1)).status).toBe('saved');
  expect(await getKnowledgeCard(db, projectId, cuda.id)).toBeNull();
  expect((await searchKnowledgeCards(db, projectId, 'Management feedback', { limit: 10 })).items).toHaveLength(1);
});

test('revoking a passage during completion prevents its map patch from publishing', async () => {
  const { db, projectId } = await setup();
  let requests = 0;
  let revocationSucceeded = false;
  const result = await updateKnowledgeMap({
    db, projectId, budgets: BUDGETS,
    complete: async () => {
      requests++;
      revocationSucceeded = (await setKnowledgeMaterialPageLimit(db, projectId, 'mat-1', 1)).status === 'saved';
      return '';
    },
    engine: async (ctx, input) => {
      const passage = input.batch.find(({ text }) => text === 'late intervention');
      if (passage) await ctx.complete({ system: '', input: passage.text, maxOutputTokens: 32 });
      return {
        createCards: passage ? [{
          tempId: 'private', parent: null, title: 'Revoked text', description: passage.text, aliases: [],
          discussion: { summary: passage.text, sources: [{ handle: passage.handle }] },
        }] : [],
        updateCards: [], createConnections: [], updateConnections: [],
      };
    },
  });
  expect(result.status).toBe('committed');
  expect(requests).toBe(1);
  expect(revocationSucceeded).toBe(true);
  expect((await searchKnowledgeCards(db, projectId, 'Revoked text', { limit: 10 })).items).toEqual([]);
  expect(await getKnowledgeCard(db, projectId, 'chat-card')).not.toBeNull();
});
