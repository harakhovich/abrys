import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import {
  deleteKnowledgeNoteEvidence,
  deleteKnowledgeSummaryEvidence,
  getKnowledgeNoteEvidence,
  getKnowledgeSummaryEvidence,
  writeKnowledgeNoteEvidence,
  writeKnowledgeSummaryEvidence,
} from '../../src/knowledge/storage';
import type { KnowledgeSourceRef } from '../../src/knowledge/types';
import { testCtx, testDb } from '../helpers';

const passageRef: KnowledgeSourceRef = {
  kind: 'passage', materialId: 'mat-1', version: 'fp-1', page: 1, span: { start: 0, end: 3 },
};

test('summary and note evidence round-trip with advancing row revisions', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Evidence' });
  expect(await getKnowledgeSummaryEvidence(db, project.id, 'card-1')).toBeNull();
  expect(await getKnowledgeNoteEvidence(db, project.id, { kind: 'project' })).toBeNull();

  await db.transaction(async (tx) => {
    await writeKnowledgeSummaryEvidence(tx, project.id, 'card-1', {
      refs: [passageRef], policyRevisions: { 'mat-1': 2 },
    });
    await writeKnowledgeNoteEvidence(tx, project.id, { kind: 'project' }, {
      sections: { 'sec-1': { refs: [passageRef], policyRevisions: { 'mat-1': 2 } } },
    });
  });
  expect(await getKnowledgeSummaryEvidence(db, project.id, 'card-1')).toEqual({
    revision: 1, refs: [passageRef], policyRevisions: { 'mat-1': 2 },
  });
  expect(await getKnowledgeNoteEvidence(db, project.id, { kind: 'project' })).toEqual({
    revision: 1, sections: { 'sec-1': { refs: [passageRef], policyRevisions: { 'mat-1': 2 } } },
  });
  // A second write advances the versioned row revision.
  await db.transaction(async (tx) => {
    await writeKnowledgeSummaryEvidence(tx, project.id, 'card-1', {
      refs: [], policyRevisions: {},
    });
  });
  expect((await getKnowledgeSummaryEvidence(db, project.id, 'card-1'))?.revision).toBe(2);

  await db.transaction(async (tx) => {
    await deleteKnowledgeSummaryEvidence(tx, project.id, 'card-1');
    await deleteKnowledgeNoteEvidence(tx, project.id, { kind: 'project' });
  });
  expect(await getKnowledgeSummaryEvidence(db, project.id, 'card-1')).toBeNull();
  expect(await getKnowledgeNoteEvidence(db, project.id, { kind: 'project' })).toBeNull();
});

test('evidence writes reject duplicate refs and dangerous keys', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Evidence bad' });
  await expect(db.transaction(async (tx) => {
    await writeKnowledgeSummaryEvidence(tx, project.id, 'card-1', {
      refs: [passageRef, passageRef], policyRevisions: {},
    });
  })).rejects.toThrow('duplicate ref');
  await expect(db.transaction(async (tx) => {
    // A computed __proto__ key must not survive into storage.
    const sections: Record<string, { refs: KnowledgeSourceRef[]; policyRevisions: Record<string, number> }> = {};
    sections['__proto__'] = { refs: [], policyRevisions: {} };
    await writeKnowledgeNoteEvidence(tx, project.id, { kind: 'project' }, { sections });
  })).rejects.toThrow('Invalid knowledge note evidence.');
});
