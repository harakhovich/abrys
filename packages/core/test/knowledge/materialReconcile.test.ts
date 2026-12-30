import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import { insertBlob, insertMaterial } from '../../src/db/repos/materialsRepo';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { createChat } from '../../src/db/repos/chatsRepo';
import { insertMessage } from '../../src/db/repos/messagesRepo';
import {
  saveKnowledgeMaterialSelections,
  setKnowledgeMaterialPageLimit,
  type KnowledgeMaterialSelectionInput,
} from '../../src/knowledge/materialScope';
import { reconcileKnowledgeProject } from '../../src/knowledge/reconcileProject';
import { loadKnowledgeAuthorizedPassages } from '../../src/knowledge/scopedSources';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import {
  getKnowledgeCard,
  getKnowledgeNote,
  getKnowledgeNoteEvidence,
  getKnowledgeSummaryEvidence,
  writeKnowledgeCard,
  writeKnowledgeNote,
  writeKnowledgeNoteEvidence,
  writeKnowledgeSummaryEvidence,
} from '../../src/knowledge/storage';
import type { KnowledgeCard, KnowledgeNote, KnowledgeSourceRef } from '../../src/knowledge/types';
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
  db: SqlDriver; projectId: string; chatRef: KnowledgeSourceRef; passageRef: KnowledgeSourceRef;
  mixedSectionId: string; chatSectionId: string;
};

async function setup(): Promise<Setup> {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Material reconcile' });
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
  // Discussions cite chat only. The passage reached the
  // model as uncited evidence, recorded in lineage.
  const mixed: KnowledgeCard = {
    id: 'mixed-card', parentId: null, title: 'Mixed topic', description: 'Mixed.',
    aliases: [], discussions: [{ summary: 'Mixed discussion.', sources: [chatRef] }], revision: 1,
    summary: { markdown: '# Mixed', openQuestions: [], generatedFromRevision: 1, sources: [chatRef] },
  };
  const chatOnly: KnowledgeCard = {
    id: 'chat-card', parentId: null, title: 'Chat only', description: 'Chat only.',
    aliases: [], discussions: [{ summary: 'Chat discussion.', sources: [chatRef] }], revision: 1,
    summary: { markdown: '# Chat only', openQuestions: [], generatedFromRevision: 1, sources: [chatRef] },
  };
  const note: KnowledgeNote = {
    scope: { kind: 'project' }, revision: 1, generatedAt: NOW,
    sections: [
      {
        id: 'mixed-section', title: 'Mixed', markdown: 'Mixed note.',
        cards: { 'mixed-card': 1 }, connections: {}, citations: { c1: chatRef },
      },
      {
        id: 'chat-section', title: 'Chat', markdown: 'Chat note.',
        cards: { 'chat-card': 1 }, connections: {}, citations: { c1: chatRef },
      },
    ],
  };
  await db.transaction(async (tx) => {
    await writeKnowledgeCard(tx, project.id, mixed);
    await writeKnowledgeCard(tx, project.id, chatOnly);
    await writeKnowledgeNote(tx, project.id, note);
    await writeKnowledgeSummaryEvidence(tx, project.id, 'mixed-card', {
      refs: [chatRef, passage.ref], policyRevisions: { 'mat-1': 2 },
    });
    await writeKnowledgeSummaryEvidence(tx, project.id, 'chat-card', {
      refs: [chatRef], policyRevisions: {},
    });
    await writeKnowledgeNoteEvidence(tx, project.id, { kind: 'project' }, {
      sections: {
        'mixed-section': { refs: [chatRef, passage.ref], policyRevisions: { 'mat-1': 2 } },
        'chat-section': { refs: [chatRef], policyRevisions: {} },
      },
    });
  });
  return {
    db, projectId: project.id, chatRef, passageRef: passage.ref,
    mixedSectionId: 'mixed-section', chatSectionId: 'chat-section',
  };
}

test('A11 reconcile before narrowing keeps lineage-backed summary and sections', async () => {
  const s = await setup();
  const result = await reconcileKnowledgeProject({ db: s.db, projectId: s.projectId });
  expect(result.changed).toBe(false);
  expect((await getKnowledgeCard(s.db, s.projectId, 'mixed-card'))?.summary).toBeDefined();
  expect((await getKnowledgeSummaryEvidence(s.db, s.projectId, 'mixed-card'))?.refs).toHaveLength(2);
  expect((await getKnowledgeNote(s.db, s.projectId, { kind: 'project' }))?.sections).toHaveLength(2);
});

test('A11 reconcile after narrowing purges lineage-only summary and section, preserving chat-only objects', async () => {
  const s = await setup();
  expect((await setKnowledgeMaterialPageLimit(s.db, s.projectId, 'mat-1', 1)).status).toBe('saved');
  const result = await reconcileKnowledgeProject({ db: s.db, projectId: s.projectId });
  expect(result.changed).toBe(true);
  expect(result.graphChanged).toBe(true);
  const mixed = await getKnowledgeCard(s.db, s.projectId, 'mixed-card');
  expect(mixed).not.toBeNull();
  expect(mixed?.summary).toBeUndefined();
  expect(await getKnowledgeSummaryEvidence(s.db, s.projectId, 'mixed-card')).toBeNull();
  const chatOnly = await getKnowledgeCard(s.db, s.projectId, 'chat-card');
  expect(chatOnly?.summary?.markdown).toBe('# Chat only');
  expect((await getKnowledgeSummaryEvidence(s.db, s.projectId, 'chat-card'))?.refs).toEqual([s.chatRef]);
  const note = await getKnowledgeNote(s.db, s.projectId, { kind: 'project' });
  expect(note?.sections.map((section) => section.id)).toEqual([s.chatSectionId]);
  const evidence = await getKnowledgeNoteEvidence(s.db, s.projectId, { kind: 'project' });
  expect(Object.keys(evidence?.sections ?? {})).toEqual([s.chatSectionId]);
  expect(evidence?.sections[s.chatSectionId]?.refs).toEqual([s.chatRef]);
});
