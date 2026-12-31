import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import {
  deleteKnowledgeNoteEvidence,
  getKnowledgeNoteEvidence,
  writeKnowledgeNoteEvidence,
} from '../../src/knowledge/storage';
import type { KnowledgeSourceRef } from '../../src/knowledge/types';
import { testCtx, testDb } from '../helpers';

const passageRef: KnowledgeSourceRef = {
  kind: 'passage', materialId: 'mat-1', version: 'fp-1', page: 1, span: { start: 0, end: 3 },
};

test('note evidence round-trip with advancing row revisions', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Evidence' });
  expect(await getKnowledgeNoteEvidence(db, project.id, { kind: 'project' })).toBeNull();

  await db.transaction(async (tx) => {
    await writeKnowledgeNoteEvidence(tx, project.id, { kind: 'project' }, {
      sections: { 'sec-1': { refs: [passageRef], policyRevisions: { 'mat-1': 2 } } },
    });
  });
  expect(await getKnowledgeNoteEvidence(db, project.id, { kind: 'project' })).toEqual({
    revision: 1, sections: { 'sec-1': { refs: [passageRef], policyRevisions: { 'mat-1': 2 } } },
  });
  // A second write advances the versioned row revision.
  await db.transaction(async (tx) => {
    await writeKnowledgeNoteEvidence(tx, project.id, { kind: 'project' }, {
      sections: {},
    });
  });
  expect((await getKnowledgeNoteEvidence(db, project.id, { kind: 'project' }))?.revision).toBe(2);

  await db.transaction(async (tx) => {
    await deleteKnowledgeNoteEvidence(tx, project.id, { kind: 'project' });
  });
  expect(await getKnowledgeNoteEvidence(db, project.id, { kind: 'project' })).toBeNull();
});

test('evidence writes reject duplicate refs and dangerous keys', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Evidence bad' });
  await expect(db.transaction(async (tx) => {
    await writeKnowledgeNoteEvidence(tx, project.id, { kind: 'project' }, {
      sections: { 'sec-1': { refs: [passageRef, passageRef], policyRevisions: {} } },
    });
  })).rejects.toThrow('duplicate ref');
  await expect(db.transaction(async (tx) => {
    // A computed __proto__ key must not survive into storage.
    const sections: Record<string, { refs: KnowledgeSourceRef[]; policyRevisions: Record<string, number> }> = {};
    sections['__proto__'] = { refs: [], policyRevisions: {} };
    await writeKnowledgeNoteEvidence(tx, project.id, { kind: 'project' }, { sections });
  })).rejects.toThrow('Invalid knowledge note evidence.');
});
