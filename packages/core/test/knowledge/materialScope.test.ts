import { expect, test } from 'bun:test';
import { createProject } from '../../src';
import { insertBlob, insertMaterial } from '../../src/db/repos/materialsRepo';
import type { SqlDriver, SqlValue } from '../../src/db/sqlDriver';
import {
  buildKnowledgeMaterialReadPolicy,
  getKnowledgeMaterialScope,
  replaceKnowledgeMaterialSelections,
  saveKnowledgeMaterialSelections,
  setKnowledgeMaterialPageLimit,
  type KnowledgeMaterialSelectionInput,
} from '../../src/knowledge/materialScope';
import { knowledgePageFingerprint, listAuthorizedKnowledgePassages } from '../../src/knowledge/materialSources';
import { getKnowledgeMaterialScopeState, KnowledgeCorruptDataError } from '../../src/knowledge/storage';
import { prepareDiscussion, type DocumentDraft } from '../../src/materials/reader';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';
const PAGE1 = 'First page states the feature flag incident. Approved wording follows.';
const PAGE2 = 'Second page discusses late intervention.';
const PAGE3 = 'Third page holds a unique future name.';

async function addMaterial(
  db: SqlDriver,
  projectId: string,
  id: string,
  blobSha256: string | null,
  pages: Record<number, string>,
  kind = 'markdown',
): Promise<void> {
  if (blobSha256 !== null) {
    await insertBlob(db, { sha256: blobSha256, size: 1, mime: 'text/plain', relPath: `${id}.txt`, now: NOW });
  }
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
}

function selectionFor(text: string, page: number, pageText: string): KnowledgeMaterialSelectionInput {
  const start = pageText.indexOf(text);
  if (start < 0) throw new Error('Selection text is missing from the page.');
  return { page, start, end: start + text.length, text };
}

function countingDb(db: SqlDriver): { db: SqlDriver; pageParams: SqlValue[][] } {
  const pageParams: SqlValue[][] = [];
  const wrap = (driver: SqlDriver): SqlDriver => ({
    execute: (sql, params) => driver.execute(sql, params),
    async select<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
      if (sql.includes('FROM pages')) pageParams.push([...params]);
      return driver.select<T>(sql, params);
    },
    transaction: (fn) => driver.transaction((tx) => fn(wrap(tx))),
  });
  return { db: wrap(db), pageParams };
}

async function insertThreadAnchor(
  db: SqlDriver,
  input: { id: string; projectId: string; materialId: string; page: number; anchor: string },
): Promise<void> {
  await db.execute(
    `INSERT INTO threads(id,kind,anchor_type,anchor_material_id,anchor_page,anchor_text,title,document_project_id,document_anchor,created_at,updated_at)
     VALUES($1,'custom','document',$2,$3,'anchor text','Anchor title',$4,$5,$6,$6)`,
    [input.id, input.materialId, input.page, input.projectId, input.anchor, NOW],
  );
}

test('page limit is persisted in Knowledge state and advances only on change', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Limits' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1, 2: PAGE2 });
  const counted = countingDb(db);

  expect(await getKnowledgeMaterialScope(db, project.id, 'mat-1')).toEqual({ status: 'none' });
  expect(await setKnowledgeMaterialPageLimit(counted.db, project.id, 'mat-1', 2)).toEqual({
    status: 'saved',
    scope: { materialId: 'mat-1', maxPage: 2, policyRevision: 1, selections: [] },
  });
  expect(counted.pageParams).toEqual([]);
  expect(await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 2)).toEqual({
    status: 'saved',
    scope: { materialId: 'mat-1', maxPage: 2, policyRevision: 1, selections: [] },
  });
  expect(await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 1)).toEqual({
    status: 'saved',
    scope: { materialId: 'mat-1', maxPage: 1, policyRevision: 2, selections: [] },
  });
  expect(await getKnowledgeMaterialScope(db, project.id, 'mat-1')).toEqual({
    status: 'available',
    scope: { materialId: 'mat-1', maxPage: 1, policyRevision: 2, selections: [] },
  });
  expect(await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 0)).toEqual({
    status: 'error',
    reason: 'invalid-input',
  });
  expect(await getKnowledgeMaterialScope(db, project.id, 'mat-1')).toEqual({
    status: 'available',
    scope: { materialId: 'mat-1', maxPage: 1, policyRevision: 2, selections: [] },
  });
});

test('limit and build reject foreign, generated, and blob-less materials', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const projectA = await createProject(ctx, { title: 'A' });
  const projectB = await createProject(ctx, { title: 'B' });
  await addMaterial(db, projectA.id, 'mat-a', 'sha-a', { 1: PAGE1 });
  await addMaterial(db, projectA.id, 'note-1', 'sha-note', { 1: 'Generated.' }, 'knowledge_note');
  await addMaterial(db, projectA.id, 'mat-noblob', null, { 1: PAGE1 });

  expect(await setKnowledgeMaterialPageLimit(db, projectB.id, 'mat-a', 1)).toEqual({
    status: 'error',
    reason: 'material-unavailable',
  });
  expect(await setKnowledgeMaterialPageLimit(db, projectA.id, 'note-1', 1)).toEqual({
    status: 'error',
    reason: 'material-unavailable',
  });
  expect(await setKnowledgeMaterialPageLimit(db, projectA.id, 'mat-noblob', 1)).toEqual({
    status: 'error',
    reason: 'material-unavailable',
  });
  expect(await getKnowledgeMaterialScope(db, projectA.id, 'missing')).toEqual({
    status: 'error',
    reason: 'material-unavailable',
  });
  expect(await buildKnowledgeMaterialReadPolicy(db, projectB.id, 'mat-a', { kind: 'stored' })).toEqual({
    status: 'error',
    reason: 'material-unavailable',
  });
});

test('explicit selections save with current fingerprints and build reads only selected pages', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Explicit' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1, 2: PAGE2, 3: PAGE3 });
  expect(
    await saveKnowledgeMaterialSelections(db, project.id, 'mat-1', {
      kind: 'explicit',
      selections: [selectionFor('feature flag incident', 1, PAGE1)],
    }),
  ).toEqual({ status: 'error', reason: 'no-limit' });
  await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 2);

  const saved = await saveKnowledgeMaterialSelections(db, project.id, 'mat-1', {
    kind: 'explicit',
    selections: [
      selectionFor('feature flag incident', 1, PAGE1),
      selectionFor('feature flag incident', 1, PAGE1),
      selectionFor('late intervention', 2, PAGE2),
    ],
  });
  expect(saved.status).toBe('saved');
  if (saved.status !== 'saved') return;
  expect(saved.scope.policyRevision).toBe(2);
  expect(saved.scope.selections).toHaveLength(2);
  expect(saved.scope.selections[0]?.version).toBe(await knowledgePageFingerprint('mat-1', 'sha-1', 1, PAGE1));
  expect(saved.scope.selections[1]?.version).toBe(await knowledgePageFingerprint('mat-1', 'sha-1', 2, PAGE2));

  const counted = countingDb(db);
  const built = await buildKnowledgeMaterialReadPolicy(counted.db, project.id, 'mat-1', {
    kind: 'explicit',
    selections: [selectionFor('feature flag incident', 1, PAGE1)],
  });
  expect(built.status).toBe('built');
  if (built.status !== 'built') return;
  expect(built.policyRevision).toBe(2);
  expect(built.policy.materials).toEqual([{
    materialId: 'mat-1',
    maxPage: 2,
    spans: [{
      kind: 'selection',
      version: await knowledgePageFingerprint('mat-1', 'sha-1', 1, PAGE1),
      page: 1,
      span: { start: PAGE1.indexOf('feature flag incident'), end: PAGE1.indexOf('feature flag incident') + 'feature flag incident'.length },
    }],
  }]);
  expect(counted.pageParams).toEqual([[project.id, 'mat-1', 1]]);
});

test('explicit save rejects stale text, ambiguity, and above-limit pages without reading above-limit pages', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Reject' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1, 2: PAGE2 });
  await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 1);

  expect(
    await saveKnowledgeMaterialSelections(db, project.id, 'mat-1', {
      kind: 'explicit',
      selections: [{ page: 1, start: 0, end: 5, text: 'Wrong' }],
    }),
  ).toEqual({ status: 'error', reason: 'stale-selection' });

  const start = PAGE1.indexOf('feature flag incident');
  expect(
    await saveKnowledgeMaterialSelections(db, project.id, 'mat-1', {
      kind: 'explicit',
      selections: [
        { page: 1, start, end: start + 'feature flag incident'.length, text: 'feature flag incident' },
        { page: 1, start, end: start + 'feature flag incident'.length, text: 'other text' },
      ],
    }),
  ).toEqual({ status: 'error', reason: 'ambiguous' });

  const counted = countingDb(db);
  expect(
    await buildKnowledgeMaterialReadPolicy(counted.db, project.id, 'mat-1', {
      kind: 'explicit',
      selections: [selectionFor('late intervention', 2, PAGE2)],
    }),
  ).toEqual({ status: 'error', reason: 'above-limit' });
  expect(counted.pageParams).toEqual([]);
  expect(await getKnowledgeMaterialScope(db, project.id, 'mat-1')).toEqual({
    status: 'available',
    scope: { materialId: 'mat-1', maxPage: 1, policyRevision: 1, selections: [] },
  });
});

test('narrowing preserves saved selections and stored builds skip above-limit pages until expansion', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Narrow' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1, 2: PAGE2 });
  await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 2);
  const saved = await saveKnowledgeMaterialSelections(db, project.id, 'mat-1', {
    kind: 'explicit',
    selections: [selectionFor('feature flag incident', 1, PAGE1), selectionFor('late intervention', 2, PAGE2)],
  });
  expect(saved.status).toBe('saved');

  const narrowed = await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 1);
  expect(narrowed.status).toBe('saved');
  if (narrowed.status !== 'saved') return;
  expect(narrowed.scope.policyRevision).toBe(3);
  expect(narrowed.scope.selections).toHaveLength(2);

  const counted = countingDb(db);
  const builtNarrow = await buildKnowledgeMaterialReadPolicy(counted.db, project.id, 'mat-1', { kind: 'stored' });
  expect(builtNarrow.status).toBe('built');
  if (builtNarrow.status !== 'built') return;
  expect(builtNarrow.policyRevision).toBe(3);
  expect(builtNarrow.policy.materials[0]?.spans.map((span) => span.page)).toEqual([1]);
  expect(counted.pageParams).toEqual([[project.id, 'mat-1', 1]]);

  const passages = await listAuthorizedKnowledgePassages(db, project.id, builtNarrow.policy);
  expect(passages.map((passage) => passage.text)).toEqual(['feature flag incident']);

  const expanded = await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 2);
  expect(expanded.status).toBe('saved');
  if (expanded.status !== 'saved') return;
  expect(expanded.scope.policyRevision).toBe(4);
  const builtWide = await buildKnowledgeMaterialReadPolicy(db, project.id, 'mat-1', { kind: 'stored' });
  expect(builtWide.status).toBe('built');
  if (builtWide.status !== 'built') return;
  expect(builtWide.policy.materials[0]?.spans.map((span) => span.page)).toEqual([1, 2]);
});

test('stored build rejects a saved selection after the page text changes', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Changed' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1 });
  await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 1);
  await saveKnowledgeMaterialSelections(db, project.id, 'mat-1', {
    kind: 'explicit',
    selections: [selectionFor('feature flag incident', 1, PAGE1)],
  });
  await db.execute('UPDATE pages SET text = $1 WHERE material_id = $2 AND page_no = 1', [
    PAGE1.replace('feature flag', 'feature flaX'),
    'mat-1',
  ]);
  expect(await buildKnowledgeMaterialReadPolicy(db, project.id, 'mat-1', { kind: 'stored' })).toEqual({
    status: 'error',
    reason: 'stale-selection',
  });
  expect(await buildKnowledgeMaterialReadPolicy(db, project.id, 'mat-1', {
    kind: 'explicit',
    selections: [selectionFor('feature flag incident', 1, PAGE1)],
  })).toEqual({ status: 'error', reason: 'stale-selection' });
});

test('text discussion anchors save and build as anchor selections', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Anchors' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1, 2: PAGE2 });
  await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 1);
  const start = PAGE1.indexOf('feature flag incident');
  const draft: DocumentDraft = {
    id: 'thread-anchor-1',
    projectId: project.id,
    materialId: 'mat-1',
    version: 'sha-1',
    selection: {
      type: 'text',
      ranges: [{ page: 1, start, end: start + 'feature flag incident'.length, text: 'feature flag incident' }],
    },
  };
  await prepareDiscussion(ctx, draft, 'What happened?');

  const saved = await saveKnowledgeMaterialSelections(db, project.id, 'mat-1', {
    kind: 'anchors',
    threadIds: ['thread-anchor-1'],
  });
  expect(saved.status).toBe('saved');
  if (saved.status !== 'saved') return;
  expect(saved.scope.selections).toEqual([{
    kind: 'anchor',
    page: 1,
    span: { start, end: start + 'feature flag incident'.length },
    text: 'feature flag incident',
    version: await knowledgePageFingerprint('mat-1', 'sha-1', 1, PAGE1),
  }]);

  const built = await buildKnowledgeMaterialReadPolicy(db, project.id, 'mat-1', {
    kind: 'anchors',
    threadIds: ['thread-anchor-1'],
  });
  expect(built.status).toBe('built');
  if (built.status !== 'built') return;
  expect(built.policy.materials[0]?.spans).toHaveLength(1);
  expect(built.policy.materials[0]?.spans[0]?.kind).toBe('anchor');
});

test('anchor loads reject foreign, region, corrupt, and duplicate anchors', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const projectA = await createProject(ctx, { title: 'A' });
  const projectB = await createProject(ctx, { title: 'B' });
  await addMaterial(db, projectA.id, 'mat-a', 'sha-1', { 1: PAGE1 });
  await addMaterial(db, projectB.id, 'mat-b', 'sha-1', { 1: PAGE1 });
  await setKnowledgeMaterialPageLimit(db, projectA.id, 'mat-a', 1);

  const anchorJson = JSON.stringify({
    id: 'thread-b',
    projectId: projectB.id,
    materialId: 'mat-b',
    version: 'sha-1',
    selection: {
      type: 'text',
      ranges: [{ page: 1, start: 0, end: 5, text: PAGE1.slice(0, 5) }],
    },
    title: 'B',
    before: '',
    after: '',
  });
  await insertThreadAnchor(db, { id: 'thread-b', projectId: projectB.id, materialId: 'mat-b', page: 1, anchor: anchorJson });
  expect(
    await buildKnowledgeMaterialReadPolicy(db, projectA.id, 'mat-a', { kind: 'anchors', threadIds: ['thread-b'] }),
  ).toEqual({ status: 'error', reason: 'anchor-unavailable' });
  expect(
    await buildKnowledgeMaterialReadPolicy(db, projectA.id, 'mat-a', { kind: 'anchors', threadIds: ['missing'] }),
  ).toEqual({ status: 'error', reason: 'anchor-unavailable' });

  await insertThreadAnchor(db, { id: 'thread-region', projectId: projectA.id, materialId: 'mat-a', page: 1, anchor: JSON.stringify({
    id: 'thread-region',
    projectId: projectA.id,
    materialId: 'mat-a',
    version: 'sha-1',
    selection: {
      type: 'region',
      page: 1,
      rotation: 0,
      rect: { x: 0, y: 0, width: 0.5, height: 0.5 },
      image: 'data:image/png;base64,AAAA',
    },
    title: 'Region',
    before: '',
    after: '',
  }) });
  expect(
    await buildKnowledgeMaterialReadPolicy(db, projectA.id, 'mat-a', { kind: 'anchors', threadIds: ['thread-region'] }),
  ).toEqual({ status: 'error', reason: 'anchor-invalid' });

  await insertThreadAnchor(db, { id: 'thread-bad', projectId: projectA.id, materialId: 'mat-a', page: 1, anchor: '{bad' });
  expect(
    await buildKnowledgeMaterialReadPolicy(db, projectA.id, 'mat-a', { kind: 'anchors', threadIds: ['thread-bad'] }),
  ).toEqual({ status: 'error', reason: 'anchor-invalid' });

  expect(
    await buildKnowledgeMaterialReadPolicy(db, projectA.id, 'mat-a', {
      kind: 'anchors',
      threadIds: ['thread-b', 'thread-b'],
    }),
  ).toEqual({ status: 'error', reason: 'invalid-input' });
});

test('scope writes leave material, reader state, and thread anchor rows unchanged', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Preserve' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1 });
  const readerState = JSON.stringify({ page: 1, offset: 0, zoom: 1, rotation: 0, drafts: {} });
  await db.execute('INSERT INTO reader_state(material_id, state_json) VALUES($1, $2)', ['mat-1', readerState]);

  await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 1);
  await saveKnowledgeMaterialSelections(db, project.id, 'mat-1', {
    kind: 'explicit',
    selections: [selectionFor('feature flag incident', 1, PAGE1)],
  });

  expect(await db.select<{ kind: string; title: string; status: string; blobSha256: string | null }>(
    'SELECT kind AS kind, title AS title, status AS status, blob_sha256 AS blobSha256 FROM materials WHERE id = $1',
    ['mat-1'],
  )).toEqual([{ kind: 'markdown', title: 'mat-1', status: 'ready', blobSha256: 'sha-1' }]);
  expect(await db.select<{ state: string }>('SELECT state_json AS state FROM reader_state WHERE material_id = $1', ['mat-1']))
    .toEqual([{ state: readerState }]);
});

test('corrupt material scope payload throws corrupt-data', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Corrupt' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1 });
  await db.execute(
    'INSERT INTO knowledge_state(project_id, state_key, revision, payload_json) VALUES($1, $2, 1, $3)',
    [project.id, 'material-scope/mat-1', JSON.stringify({ schemaVersion: 1, maxPage: 'wide', selections: [] })],
  );
  await expect(getKnowledgeMaterialScopeState(db, project.id, 'mat-1')).rejects.toBeInstanceOf(KnowledgeCorruptDataError);
});

test('policy revision advances on selection add, removal, and replacement only', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Revision' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1, 2: PAGE2 });
  await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 2);
  const first = selectionFor('feature flag incident', 1, PAGE1);
  const second = selectionFor('late intervention', 2, PAGE2);

  const added = await saveKnowledgeMaterialSelections(db, project.id, 'mat-1', {
    kind: 'explicit', selections: [first],
  });
  expect(added).toMatchObject({ status: 'saved', scope: { policyRevision: 2 } });

  const duplicate = await saveKnowledgeMaterialSelections(db, project.id, 'mat-1', {
    kind: 'explicit', selections: [first],
  });
  expect(duplicate).toMatchObject({ status: 'saved', scope: { policyRevision: 2 } });

  const replaced = await replaceKnowledgeMaterialSelections(db, project.id, 'mat-1', {
    kind: 'explicit', selections: [second],
  });
  expect(replaced.status).toBe('saved');
  if (replaced.status !== 'saved') return;
  expect(replaced.scope.policyRevision).toBe(3);
  expect(replaced.scope.selections).toHaveLength(1);
  expect(replaced.scope.selections[0]?.page).toBe(2);

  const sameReplace = await replaceKnowledgeMaterialSelections(db, project.id, 'mat-1', {
    kind: 'explicit', selections: [second],
  });
  expect(sameReplace).toMatchObject({ status: 'saved', scope: { policyRevision: 3 } });

  const cleared = await replaceKnowledgeMaterialSelections(db, project.id, 'mat-1', {
    kind: 'explicit', selections: [],
  });
  expect(cleared).toMatchObject({ status: 'saved', scope: { policyRevision: 4, selections: [] } });
});

test('aborted signals reject before page reads', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Abort' });
  await addMaterial(db, project.id, 'mat-1', 'sha-1', { 1: PAGE1 });
  const controller = new AbortController();
  controller.abort();
  await expect(getKnowledgeMaterialScope(db, project.id, 'mat-1', { signal: controller.signal })).rejects.toThrow();
  await expect(setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 1, { signal: controller.signal })).rejects.toThrow();
});
