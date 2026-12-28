import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import { insertBlob, insertMaterial } from '../../src/db/repos/materialsRepo';
import type { SqlDriver } from '../../src/db/sqlDriver';
import { sha256Hex } from '../../src/domain/ulid';
import {
  knowledgePageFingerprint,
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

async function authorizedSpan(
  page: number,
  start: number,
  end: number,
  materialId: string,
  blobSha256: string,
  pageText: string,
  kind: 'selection' | 'anchor' = 'selection',
): Promise<KnowledgeMaterialAuthorizedSpan> {
  return {
    kind,
    version: await knowledgePageFingerprint(materialId, blobSha256, page, pageText),
    page,
    span: { start, end },
  };
}

async function wholePageSpan(
  page: number,
  text: string,
  materialId: string,
  blobSha256: string,
  kind: 'selection' | 'anchor' = 'selection',
): Promise<KnowledgeMaterialAuthorizedSpan> {
  return authorizedSpan(page, 0, text.length, materialId, blobSha256, text, kind);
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
    entry('mat-a', 1, [await wholePageSpan(1, PAGE1, 'mat-a', 'sha-a')]),
    entry('mat-b', 1, [await wholePageSpan(1, 'Other project page.', 'mat-b', 'sha-b')]),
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
  expect(forA[0]?.ref.version).toBe(await sha256Hex(new TextEncoder().encode(
    JSON.stringify(['mat-a', 'sha-a', 1, PAGE1]),
  )));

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
  const readPolicy = policy(entry('mat-1', 1, [await wholePageSpan(1, PAGE1, 'mat-1', 'sha-1')]));
  const source = (await listAuthorizedKnowledgePassages(db, project.id, readPolicy))[0]!;

  expect(await resolveKnowledgePassage(db, project.id, { ...source.ref, version: 'bogus' }, readPolicy)).toBeNull();
  const stalePolicy = policy(entry('mat-1', 1, [{
    kind: 'selection', version: 'stale-sha', page: 1, span: { start: 0, end: PAGE1.length },
  }]));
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
  const widePolicy = policy(entry('mat-1', 2, [
    await wholePageSpan(1, PAGE1, 'mat-1', 'sha-1'),
    await wholePageSpan(2, PAGE2, 'mat-1', 'sha-1'),
  ]));
  const page2 = (await listAuthorizedKnowledgePassages(db, project.id, widePolicy)).find((source) => source.page === 2)!;
  const limitedPolicy = policy(entry('mat-1', 1, [
    await wholePageSpan(1, PAGE1, 'mat-1', 'sha-1'),
    await wholePageSpan(2, PAGE2, 'mat-1', 'sha-1'),
  ]));
  expect(await resolveKnowledgePassage(db, project.id, page2.ref, limitedPolicy)).toBeNull();

  const narrowPolicy = policy(entry('mat-1', 1, [await authorizedSpan(1, 0, 10, 'mat-1', 'sha-1', PAGE1)]));
  const whole = (await listAuthorizedKnowledgePassages(db, project.id, widePolicy))[0]!;
  expect(await resolveKnowledgePassage(db, project.id, whole.ref, narrowPolicy)).toBeNull();
});

test('a previously valid locator fails after the policy narrows', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Narrowing' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1 });
  const start = PAGE1.indexOf(sampleApprovedSentence);
  const broadPolicy = policy(entry('mat-1', 1, [await wholePageSpan(1, PAGE1, 'mat-1', 'sha-1', 'anchor')]));
  const locator = (await listAuthorizedKnowledgePassages(db, project.id, broadPolicy))[0]!;
  const passageRef: KnowledgeSourceRef = {
    ...locator.ref,
    span: { start, end: start + sampleApprovedSentence.length },
  };
  expect((await resolveKnowledgePassage(db, project.id, passageRef, broadPolicy))?.text).toBe(sampleApprovedSentence);

  const narrowPolicy = policy(entry('mat-1', 1, [await authorizedSpan(1, 0, 5, 'mat-1', 'sha-1', PAGE1, 'anchor')]));
  expect(await resolveKnowledgePassage(db, project.id, passageRef, narrowPolicy)).toBeNull();
  expect((await listAuthorizedKnowledgePassages(db, project.id, narrowPolicy))[0]?.text).toBe(PAGE1.slice(0, 5));
});

test('changed page text with the same blob invalidates stale resolution and fresh listing', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Changed' });
  const changedPage = PAGE1.replace('The tenure', 'The tenurX');
  expect(changedPage).not.toBe(PAGE1);
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1 });
  const readPolicy = policy(entry('mat-1', 1, [await wholePageSpan(1, PAGE1, 'mat-1', 'sha-1')]));
  const start = PAGE1.indexOf(sampleApprovedSentence);
  const passageRef: KnowledgeSourceRef = {
    ...(await listAuthorizedKnowledgePassages(db, project.id, readPolicy))[0]!.ref,
    span: { start, end: start + sampleApprovedSentence.length },
  };
  expect((await resolveKnowledgePassage(db, project.id, passageRef, readPolicy))?.text).toBe(sampleApprovedSentence);

  await db.execute('UPDATE pages SET text = $1 WHERE material_id = $2 AND page_no = 1', [changedPage, 'mat-1']);
  expect(await resolveKnowledgePassage(db, project.id, passageRef, readPolicy)).toBeNull();
  expect(await listAuthorizedKnowledgePassages(db, project.id, readPolicy)).toEqual([]);

  const freshPolicy = policy(entry('mat-1', 1, [await wholePageSpan(1, changedPage, 'mat-1', 'sha-1')]));
  const refreshed = (await listAuthorizedKnowledgePassages(db, project.id, freshPolicy))[0]!;
  expect(refreshed.ref.version).not.toBe(passageRef.kind === 'passage' ? passageRef.version : '');
  expect(refreshed.ref.version).toBe(await knowledgePageFingerprint('mat-1', 'sha-1', 1, changedPage));
  expect((await resolveKnowledgePassage(db, project.id, {
    ...refreshed.ref, span: { start, end: start + sampleApprovedSentence.length },
  }, freshPolicy))?.text).toBe(sampleApprovedSentence);
});

test('generated notes, missing entries, and duplicate entries grant no access', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'No access' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1 });
  await addMaterial(db, project.id, 'note-1', 'sha-note', { 1: 'Generated note.' }, 'knowledge_note');
  const notePolicy = policy(entry('note-1', 1, [await wholePageSpan(1, 'Generated note.', 'note-1', 'sha-note')]));
  expect(await listAuthorizedKnowledgePassages(db, project.id, notePolicy)).toEqual([]);
  expect(await resolveKnowledgePassage(db, project.id, {
    kind: 'passage', materialId: 'note-1', version: 'anything', page: 1, span: { start: 0, end: 15 },
  }, notePolicy)).toBeNull();

  const readPolicy = policy(entry('mat-1', 1, [await wholePageSpan(1, PAGE1, 'mat-1', 'sha-1')]));
  const source = (await listAuthorizedKnowledgePassages(db, project.id, readPolicy))[0]!;
  expect(await resolveKnowledgePassage(db, project.id, source.ref, { materials: [] })).toBeNull();
  const duplicatePolicy = policy(
    entry('mat-1', 1, [await wholePageSpan(1, PAGE1, 'mat-1', 'sha-1')]),
    entry('mat-1', 1, [await wholePageSpan(1, PAGE1, 'mat-1', 'sha-1')]),
  );
  expect(await resolveKnowledgePassage(db, project.id, source.ref, duplicatePolicy)).toBeNull();
  expect(await listAuthorizedKnowledgePassages(db, project.id, duplicatePolicy)).toEqual([]);
});

test('list reads each distinct page once with a scoped join', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Fetch list' });
  const text = '😀 Hello brave world';
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: text, 2: PAGE2 });
  const pageQueries: Array<{ sql: string; params: unknown[] }> = [];
  const countingDb: SqlDriver = {
    ...db,
    async select(sql, params = []) {
      if (sql.includes('FROM pages')) pageQueries.push({ sql, params: [...params] });
      return db.select(sql, params);
    },
  };
  const readPolicy = policy(entry('mat-1', 2, [
    await wholePageSpan(1, text, 'mat-1', 'sha-1'),
    await authorizedSpan(1, 3, 8, 'mat-1', 'sha-1', text),
    await wholePageSpan(2, PAGE2, 'mat-1', 'sha-1'),
  ]));
  const sources = await listAuthorizedKnowledgePassages(countingDb, project.id, readPolicy);
  expect(sources.map((source) => source.text)).toEqual([text, 'Hello', PAGE2]);
  expect(pageQueries.map((query) => query.params)).toEqual([
    [project.id, 'mat-1', 1],
    [project.id, 'mat-1', 2],
  ]);
  for (const query of pageQueries) {
    expect(query.sql).toContain('JOIN materials');
    expect(query.sql).toContain("m.kind <> 'knowledge_note'");
    expect(query.sql).toContain('m.blob_sha256 IS NOT NULL');
    expect(query.sql).toContain('m.blob_sha256');
    expect(query.sql).toContain('m.project_id = $1');
  }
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
  const readPolicy = policy(entry('mat-1', 2, [
    await wholePageSpan(1, text, 'mat-1', 'sha-1'),
    await wholePageSpan(2, PAGE2, 'mat-1', 'sha-1'),
  ]));
  const source = (await listAuthorizedKnowledgePassages(countingDb, project.id, readPolicy))[0]!;
  pageQueries.length = 0;
  const hello = await resolveKnowledgePassage(countingDb, project.id, {
    ...source.ref, span: { start: 3, end: 8 },
  }, readPolicy);
  expect(hello?.text).toBe('Hello');
  expect(pageQueries).toEqual([[project.id, 'mat-1', 1]]);
});

test('resolve checks the page limit and span coverage before reading page text', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Pre-check' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1, 2: PAGE2 });
  const pageQueries: unknown[][] = [];
  const countingDb: SqlDriver = {
    ...db,
    async select(sql, params = []) {
      if (sql.includes('FROM pages')) pageQueries.push([...params]);
      return db.select(sql, params);
    },
  };
  const widePolicy = policy(entry('mat-1', 2, [
    await wholePageSpan(1, PAGE1, 'mat-1', 'sha-1'),
    await wholePageSpan(2, PAGE2, 'mat-1', 'sha-1'),
  ]));
  const page2 = (await listAuthorizedKnowledgePassages(countingDb, project.id, widePolicy)).find((source) => source.page === 2)!;
  const whole = (await listAuthorizedKnowledgePassages(countingDb, project.id, widePolicy))[0]!;
  pageQueries.length = 0;

  const limitedPolicy = policy(entry('mat-1', 1, [
    await wholePageSpan(1, PAGE1, 'mat-1', 'sha-1'),
    await wholePageSpan(2, PAGE2, 'mat-1', 'sha-1'),
  ]));
  expect(await resolveKnowledgePassage(countingDb, project.id, page2.ref, limitedPolicy)).toBeNull();
  expect(pageQueries).toEqual([]);

  const narrowPolicy = policy(entry('mat-1', 1, [await authorizedSpan(1, 0, 10, 'mat-1', 'sha-1', PAGE1)]));
  expect(await resolveKnowledgePassage(countingDb, project.id, whole.ref, narrowPolicy)).toBeNull();
  expect(pageQueries).toEqual([]);
  expect(await resolveKnowledgePassage(countingDb, project.id, whole.ref, { materials: [] })).toBeNull();
  expect(pageQueries).toEqual([]);
});

test('database errors propagate from material lookups', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Errors' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1 });
  const readPolicy = policy(entry('mat-1', 1, [await wholePageSpan(1, PAGE1, 'mat-1', 'sha-1')]));
  const source = (await listAuthorizedKnowledgePassages(db, project.id, readPolicy))[0]!;
  const failingDb: SqlDriver = {
    ...db,
    async select(sql, params = []) {
      if (sql.includes('FROM pages')) throw new Error('database unavailable');
      return db.select(sql, params);
    },
  };
  await expect(listAuthorizedKnowledgePassages(failingDb, project.id, readPolicy)).rejects.toThrow('database unavailable');
  await expect(resolveKnowledgePassage(failingDb, project.id, source.ref, readPolicy)).rejects.toThrow('database unavailable');
});

test('resolve derives text from the current page slice', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Slice' });
  const text = `Prefix. The tenure was ${sampleCorrectedTenure}. Suffix.`;
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: text });
  const readPolicy = policy(entry('mat-1', 1, [await wholePageSpan(1, text, 'mat-1', 'sha-1')]));
  const source = (await listAuthorizedKnowledgePassages(db, project.id, readPolicy))[0]!;
  const start = text.indexOf('The tenure');
  const resolved = await resolveKnowledgePassage(db, project.id, {
    ...source.ref, span: { start, end: start + 'The tenure was about nine months.'.length },
  }, readPolicy);
  expect(resolved?.text).toBe('The tenure was about nine months.');
  expect(resolved?.role).toBe('material');
});
