import { expect, test } from 'bun:test';
import { createProject, loadVisibleGraph, reconcileKnowledgeProject } from '../../src';
import { insertBlob, insertMaterial } from '../../src/db/repos/materialsRepo';
import type { SqlDriver, SqlValue } from '../../src/db/sqlDriver';
import type {
  KnowledgeBuildMapInput,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeGraphPatch,
} from '../../src/knowledge/types';
import {
  updateKnowledgeMap,
  type KnowledgeBuildMapFunction,
} from '../../src/knowledge/updateKnowledgeMap';
import {
  replaceKnowledgeMaterialSelections,
  saveKnowledgeMaterialSelections,
  setKnowledgeMaterialPageLimit,
  type KnowledgeMaterialSelectionInput,
} from '../../src/knowledge/materialScope';
import { getKnowledgeStreamCheckpoint, listKnowledgeCards } from '../../src/knowledge/storage';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';
const PAGE1 = 'First page states the feature flag incident. Approved wording follows.';
const PAGE2 = 'Second page discusses late intervention.';
const PAGE3 = 'Third page holds the unique future name ZqxFutureMarker.';
const FUTURE_NAME = 'ZqxFutureMarker';

const BUDGETS: KnowledgeEngineBudgets = {
  inputTokens: 10000,
  outputTokens: 256,
  maxReadCalls: 20,
  maxReadTextChars: 100000,
};

const unusedComplete = async (): Promise<string> => 'unused';

async function addMaterial(db: SqlDriver, projectId: string, id: string, pages: Record<number, string>): Promise<void> {
  await insertBlob(db, { sha256: 'sha-1', size: 1, mime: 'text/plain', relPath: `${id}.txt`, now: NOW });
  await insertMaterial(db, {
    id, projectId, kind: 'markdown', title: id, status: 'ready', blobSha256: 'sha-1', now: NOW,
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

type FakeHandler = (
  ctx: KnowledgeEngineContext,
  input: KnowledgeBuildMapInput,
) => Promise<KnowledgeGraphPatch> | KnowledgeGraphPatch;

function trackedFake(handler: FakeHandler): { buildMap: KnowledgeBuildMapFunction; calls: KnowledgeBuildMapInput[] } {
  const calls: KnowledgeBuildMapInput[] = [];
  const buildMap: KnowledgeBuildMapFunction = async (ctx, input) => {
    calls.push(input);
    return handler(ctx, input);
  };
  return { buildMap, calls };
}

function allNewPatch(input: KnowledgeBuildMapInput, title: string): KnowledgeGraphPatch {
  const handles = input.batch.filter((source) => source.usage === 'new').map((source) => source.handle);
  return {
    createCards: [{
      tempId: 't1',
      parent: null,
      title,
      description: `${title} description.`,
      aliases: [],
      discussion: {
        summary: `Discussion of ${title}.`,
        sources: handles.map((handle) => ({ handle })),
      },
    }],
    updateCards: [],
    createConnections: [],
    updateConnections: [],
  };
}

async function authorizeTwoPages(db: SqlDriver, projectId: string): Promise<void> {
  await addMaterial(db, projectId, 'mat-1', { 1: PAGE1, 2: PAGE2, 3: PAGE3 });
  await setKnowledgeMaterialPageLimit(db, projectId, 'mat-1', 2);
  const saved = await saveKnowledgeMaterialSelections(db, projectId, 'mat-1', {
    kind: 'explicit',
    selections: [
      selectionFor('feature flag incident', 1, PAGE1),
      selectionFor('late intervention', 2, PAGE2),
    ],
  });
  expect(saved.status).toBe('saved');
}

test('A11 Map input carries only authorized passages and never reads the unselected page', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'A11 authorized' });
  await authorizeTwoPages(db, project.id);
  const counted = countingDb(db);
  const fake = trackedFake((_ctx, input) => allNewPatch(input, 'Material topic'));

  expect(await updateKnowledgeMap({
    db: counted.db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
  expect(fake.calls).toHaveLength(1);
  expect(fake.calls[0]!.batch.map((source) => [source.role, source.usage, source.text])).toEqual([
    ['material', 'new', 'feature flag incident'],
    ['material', 'new', 'late intervention'],
  ]);
  expect(JSON.stringify(fake.calls)).not.toContain(FUTURE_NAME);
  expect(counted.pageParams.every((params) => params[2] !== 3)).toBe(true);
  const checkpoint = await getKnowledgeStreamCheckpoint(db, project.id, 'mat-1');
  expect(checkpoint.revision).toBe(1);
  expect(Object.keys(checkpoint.sourceVersions).sort()).toEqual([
    'mat-1:1:22:43', 'mat-1:2:22:39',
  ].sort());
  const cards = await listKnowledgeCards(db, project.id);
  expect(cards).toHaveLength(1);
  expect(cards[0]!.discussions[0]!.sources.map((source) => source.kind)).toEqual(['passage', 'passage']);
});

test('A11 narrowed scope before the run excludes the above-limit passage and its page read', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'A11 narrowed' });
  await authorizeTwoPages(db, project.id);
  expect((await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 1)).status).toBe('saved');
  const counted = countingDb(db);
  const fake = trackedFake((_ctx, input) => allNewPatch(input, 'Narrowed topic'));

  expect(await updateKnowledgeMap({
    db: counted.db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
  expect(fake.calls[0]!.batch.map((source) => source.text)).toEqual(['feature flag incident']);
  expect(counted.pageParams.every((params) => params[2] !== 2 && params[2] !== 3)).toBe(true);
  expect(Object.keys((await getKnowledgeStreamCheckpoint(db, project.id, 'mat-1')).sourceVersions))
    .toEqual(['mat-1:1:22:43']);
  const cards = await listKnowledgeCards(db, project.id);
  expect(cards).toHaveLength(1);
  expect(cards[0]!.discussions[0]!.sources).toHaveLength(1);
});

test('A11 removal of a selection excludes that passage from Map input', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'A11 removal' });
  await authorizeTwoPages(db, project.id);
  const replaced = await replaceKnowledgeMaterialSelections(db, project.id, 'mat-1', {
    kind: 'explicit', selections: [selectionFor('feature flag incident', 1, PAGE1)],
  });
  expect(replaced.status).toBe('saved');
  if (replaced.status === 'saved') expect(replaced.scope.policyRevision).toBe(3);
  const fake = trackedFake((_ctx, input) => allNewPatch(input, 'Removed topic'));

  expect(await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
  expect(fake.calls[0]!.batch.map((source) => source.text)).toEqual(['feature flag incident']);
  expect(JSON.stringify(fake.calls)).not.toContain('late intervention');
});

test('A11 late response after narrowing is rejected and rebuilt from the narrowed scope', async () => {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'A11 late' });
  await authorizeTwoPages(db, project.id);

  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const startedPromise = new Promise<void>((resolve) => { started = resolve; });
  let calls = 0;
  const fake = trackedFake(async (_ctx, input) => {
    calls += 1;
    if (calls === 1) {
      started();
      await gate;
    }
    return allNewPatch(input, `Late topic ${calls}`);
  });

  const pending = updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  });
  await startedPromise;
  expect(fake.calls[0]!.batch.map((source) => source.text)).toEqual([
    'feature flag incident', 'late intervention',
  ]);
  await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 1);
  release();

  expect(await pending).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
  expect(fake.calls).toHaveLength(2);
  expect(fake.calls[1]!.batch.map((source) => source.text)).toEqual(['feature flag incident']);
  const cards = await listKnowledgeCards(db, project.id);
  expect(cards).toHaveLength(1);
  expect(cards[0]!.title).toBe('Late topic 2');
  expect(cards[0]!.discussions[0]!.sources).toHaveLength(1);
  expect(Object.keys((await getKnowledgeStreamCheckpoint(db, project.id, 'mat-1')).sourceVersions))
    .toEqual(['mat-1:1:22:43']);
});

test('A11 Map hides and purges material-derived text when the model omits its citation', async () => {
  const db = await testDb();
  const project = await createProject(testCtx(db), { title: 'Uncited material evidence' });
  await authorizeTwoPages(db, project.id);
  const fake = trackedFake((_ctx, input) => {
    const patch = allNewPatch(input, 'Late intervention');
    const card = patch.createCards[0];
    const first = card?.discussion.sources[0];
    if (!card || !first) throw new Error('Missing fixture evidence.');
    return { ...patch, createCards: [{ ...card, discussion: { ...card.discussion, sources: [first] } }] };
  });
  const result = await updateKnowledgeMap({
    db, engine: fake.buildMap, complete: unusedComplete, budgets: BUDGETS, projectId: project.id,
  });
  expect(result.status).toBe('committed');
  expect((await loadVisibleGraph(db, project.id, undefined)).cards).toHaveLength(1);
  await setKnowledgeMaterialPageLimit(db, project.id, 'mat-1', 1);
  expect((await loadVisibleGraph(db, project.id, undefined)).cards).toHaveLength(0);
  await reconcileKnowledgeProject({ db, projectId: project.id });
  expect(await listKnowledgeCards(db, project.id)).toHaveLength(0);
  expect((await getKnowledgeStreamCheckpoint(db, project.id, 'mat-1')).sourceVersions).toEqual({});
});
