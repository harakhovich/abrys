import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import { insertBlob, insertMaterial } from '../../src/db/repos/materialsRepo';
import type { SqlDriver } from '../../src/db/sqlDriver';
import {
  listAuthorizedKnowledgePassages,
  resolveKnowledgePassage,
  type KnowledgeMaterialAuthorizedSpan,
  type KnowledgeMaterialPolicyEntry,
  type KnowledgeMaterialReadPolicy,
} from '../../src/knowledge/materialSources';
import type { KnowledgeSourceRef } from '../../src/knowledge/types';
import { sampleApprovedSentence, sampleBranchBText, sampleCorrectedTenure } from './sampleData';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';
const PAGE1 = `${sampleBranchBText} ${sampleApprovedSentence}`;
const PAGE2 = 'Second page discusses the feature flag incident.';

async function addMaterial(
  db: SqlDriver,
  projectId: string,
  id: string,
  blobSha256: string,
  pages: Record<number, string>,
  kind = 'markdown',
) {
  await insertBlob(db, { sha256: blobSha256, size: 1, mime: 'text/plain', relPath: `${id}.txt`, now: NOW });
  await insertMaterial(db, {
    id,
    projectId,
    kind,
    title: id,
    status: 'ready',
    blobSha256,
    now: NOW,
  });
  for (const [page, text] of Object.entries(pages)) {
    await db.execute('INSERT INTO pages (material_id, page_no, text) VALUES ($1, $2, $3)', [id, Number(page), text]);
  }
  return { id, blobSha256 };
}

function span(page: number, start: number, end: number, version: string, kind: 'selection' | 'anchor' = 'selection'): KnowledgeMaterialAuthorizedSpan {
  return { kind, version, page, span: { start, end } };
}

function wholePage(page: number, text: string, version: string, kind: 'selection' | 'anchor' = 'selection') {
  return span(page, 0, text.length, version, kind);
}

function entry(materialId: string, maxPage: number, spans: readonly KnowledgeMaterialAuthorizedSpan[]): KnowledgeMaterialPolicyEntry {
  return { materialId, maxPage, spans };
}

function policy(...entries: KnowledgeMaterialPolicyEntry[]): KnowledgeMaterialReadPolicy {
  return { materials: entries };
}

test('passages stay inside their project and use material role', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const projectA = await createProject(ctx, { title: 'Interview A' });
  const projectB = await createProject(ctx, { title: 'Interview B' });
  await addMaterial(db, projectA.id, 'mat-a', 'sha-a', { 1: PAGE1 });
  await addMaterial(db, projectB.id, 'mat-b', 'sha-b', { 1: 'Other project page.' });
  const readPolicy = policy(
    entry('mat-a', 1, [wholePage(1, PAGE1, 'sha-a')]),
    entry('mat-b', 1, [wholePage(1, 'Other project page.', 'sha-b')]),
  );

  const forA = await listAuthorizedKnowledgePassages(db, projectA.id, readPolicy);
  expect(forA.map((source) => source.ref.materialId)).toEqual(['mat-a']);
  expect(forA[0]).toMatchObject({
    ref: { kind: 'passage', materialId: 'mat-a', page: 1, span: { start: 0, end: PAGE1.length } },
    streamKey: 'mat-a',
    text: PAGE1,
    role: 'material',
    page: 1,
  });
  expect(forA[0]?.ref.version).toMatch(/^[0-9a-f]{64}$/);

  const forB = await listAuthorizedKnowledgePassages(db, projectB.id, readPolicy);
  expect(forB.map((source) => source.ref.materialId)).toEqual(['mat-b']);
  const foreignRef = forB[0]!.ref;
  expect(await resolveKnowledgePassage(db, projectA.id, foreignRef, readPolicy)).toBeNull();
  expect((await resolveKnowledgePassage(db, projectB.id, foreignRef, readPolicy))?.text).toBe('Other project page.');
  expect(await resolveKnowledgePassage(db, projectB.id, forA[0]!.ref, readPolicy)).toBeNull();
});

test('resolve rejects invalid revisions and stale supplied span versions', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Revisions' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1 });
  const readPolicy = policy(entry('mat-1', 1, [wholePage(1, PAGE1, 'sha-1')]));
  const source = (await listAuthorizedKnowledgePassages(db, project.id, readPolicy))[0]!;

  expect(await resolveKnowledgePassage(db, project.id, { ...source.ref, version: 'bogus' }, readPolicy)).toBeNull();
  const stalePolicy = policy(entry('mat-1', 1, [wholePage(1, PAGE1, 'stale-sha')]));
  expect(await resolveKnowledgePassage(db, project.id, source.ref, stalePolicy)).toBeNull();
  expect(await listAuthorizedKnowledgePassages(db, project.id, stalePolicy)).toEqual([]);
  expect(await resolveKnowledgePassage(db, project.id, {
    kind: 'message', chatId: 'chat-1', threadId: 'thread-1', messageId: 'm-1', version: 'v1',
  }, readPolicy)).toBeNull();
});

test('resolve rejects a page beyond the limit and a span outside the authorized span', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Limits' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1, 2: PAGE2 });
  const widePolicy = policy(entry('mat-1', 2, [wholePage(1, PAGE1, 'sha-1'), wholePage(2, PAGE2, 'sha-1')]));
  const page2 = (await listAuthorizedKnowledgePassages(db, project.id, widePolicy)).find((source) => source.page === 2)!;
  const limitedPolicy = policy(entry('mat-1', 1, [wholePage(1, PAGE1, 'sha-1'), wholePage(2, PAGE2, 'sha-1')]));
  expect(await resolveKnowledgePassage(db, project.id, page2.ref, limitedPolicy)).toBeNull();

  const narrowPolicy = policy(entry('mat-1', 1, [span(1, 0, 10, 'sha-1')]));
  const whole = (await listAuthorizedKnowledgePassages(db, project.id, widePolicy))[0]!;
  expect(await resolveKnowledgePassage(db, project.id, whole.ref, narrowPolicy)).toBeNull();
});

test('a previously valid locator fails after the policy narrows', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Narrowing' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1 });
  const start = PAGE1.indexOf(sampleApprovedSentence);
  const broadPolicy = policy(entry('mat-1', 1, [wholePage(1, PAGE1, 'sha-1', 'anchor')]));
  const locator = (await listAuthorizedKnowledgePassages(db, project.id, broadPolicy))[0]!;
  const passageRef: KnowledgeSourceRef = {
    ...locator.ref,
    span: { start, end: start + sampleApprovedSentence.length },
  };
  expect((await resolveKnowledgePassage(db, project.id, passageRef, broadPolicy))?.text).toBe(sampleApprovedSentence);

  const narrowPolicy = policy(entry('mat-1', 1, [span(1, 0, 5, 'sha-1', 'anchor')]));
  expect(await resolveKnowledgePassage(db, project.id, passageRef, narrowPolicy)).toBeNull();
  expect((await listAuthorizedKnowledgePassages(db, project.id, narrowPolicy))[0]?.text).toBe(PAGE1.slice(0, 5));
});

test('changed page text invalidates the old fingerprint', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Changed' });
  const changedPage = PAGE1.replace('The tenure', 'The tenurX');
  expect(changedPage).not.toBe(PAGE1);
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1 });
  const readPolicy = policy(entry('mat-1', 1, [wholePage(1, PAGE1, 'sha-1')]));
  const start = PAGE1.indexOf(sampleApprovedSentence);
  const passageRef: KnowledgeSourceRef = {
    ...(await listAuthorizedKnowledgePassages(db, project.id, readPolicy))[0]!.ref,
    span: { start, end: start + sampleApprovedSentence.length },
  };
  expect((await resolveKnowledgePassage(db, project.id, passageRef, readPolicy))?.text).toBe(sampleApprovedSentence);

  await db.execute('UPDATE pages SET text = $1 WHERE material_id = $2 AND page_no = 1', [changedPage, 'mat-1']);
  expect(await resolveKnowledgePassage(db, project.id, passageRef, readPolicy)).toBeNull();
  const refreshed = (await listAuthorizedKnowledgePassages(db, project.id, readPolicy))[0]!;
  expect(refreshed.ref.version).not.toBe(passageRef.kind === 'passage' ? passageRef.version : '');
  expect((await resolveKnowledgePassage(db, project.id, {
    ...refreshed.ref, span: { start, end: start + sampleApprovedSentence.length },
  }, readPolicy))?.text).toBe(sampleApprovedSentence);
});

test('generated notes, missing entries, and duplicate entries grant no access', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'No access' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1 });
  await addMaterial(db, project.id, 'note-1', 'sha-note', { 1: 'Generated note.' }, 'knowledge_note');
  const notePolicy = policy(entry('note-1', 1, [wholePage(1, 'Generated note.', 'sha-note')]));
  expect(await listAuthorizedKnowledgePassages(db, project.id, notePolicy)).toEqual([]);
  expect(await resolveKnowledgePassage(db, project.id, {
    kind: 'passage', materialId: 'note-1', version: 'anything', page: 1, span: { start: 0, end: 15 },
  }, notePolicy)).toBeNull();

  const readPolicy = policy(entry('mat-1', 1, [wholePage(1, PAGE1, 'sha-1')]));
  const source = (await listAuthorizedKnowledgePassages(db, project.id, readPolicy))[0]!;
  expect(await resolveKnowledgePassage(db, project.id, source.ref, { materials: [] })).toBeNull();
  const duplicatePolicy = policy(
    entry('mat-1', 1, [wholePage(1, PAGE1, 'sha-1')]),
    entry('mat-1', 1, [wholePage(1, PAGE1, 'sha-1')]),
  );
  expect(await resolveKnowledgePassage(db, project.id, source.ref, duplicatePolicy)).toBeNull();
  expect(await listAuthorizedKnowledgePassages(db, project.id, duplicatePolicy)).toEqual([]);
});

test('resolve fetches only the requested page and uses UTF-16 offsets', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Fetch' });
  const text = '😀 Hello brave world';
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: text, 2: PAGE2 });
  const pageQueries: unknown[][] = [];
  const countingDb: SqlDriver = {
    ...db,
    async select(sql, params = []) {
      if (sql.includes('FROM pages')) pageQueries.push([...params]);
      return db.select(sql, params);
    },
  };
  const readPolicy = policy(entry('mat-1', 2, [wholePage(1, text, 'sha-1'), wholePage(2, PAGE2, 'sha-1')]));
  const source = (await listAuthorizedKnowledgePassages(countingDb, project.id, readPolicy))[0]!;
  pageQueries.length = 0;
  const hello = await resolveKnowledgePassage(countingDb, project.id, {
    ...source.ref, span: { start: 3, end: 8 },
  }, readPolicy);
  expect(hello?.text).toBe('Hello');
  expect(pageQueries).toEqual([['mat-1', 1, 1]]);
});

test('resolve derives text from the current page slice', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Slice' });
  const text = `Prefix. The tenure was ${sampleCorrectedTenure}. Suffix.`;
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: text });
  const readPolicy = policy(entry('mat-1', 1, [wholePage(1, text, 'sha-1')]));
  const source = (await listAuthorizedKnowledgePassages(db, project.id, readPolicy))[0]!;
  const start = text.indexOf('The tenure');
  const resolved = await resolveKnowledgePassage(db, project.id, {
    ...source.ref, span: { start, end: start + 'The tenure was about nine months.'.length },
  }, readPolicy);
  expect(resolved?.text).toBe('The tenure was about nine months.');
  expect(resolved?.role).toBe('material');
});
