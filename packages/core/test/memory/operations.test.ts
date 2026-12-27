import { expect, test } from 'bun:test';
import {
  changeMemory,
  createProject,
  getSetting,
  readMemory,
  setSetting,
  ulid,
  type MemoryOperation,
  type MemoryScope,
} from '../../src/index';
import { deleteSetting } from '../../src/db/repos/settingsRepo';
import { testCtx, testDb } from '../helpers';

const application: MemoryScope = { scope: 'application' };
const projectScope = (projectId: string): MemoryScope => ({ scope: 'project', projectId });

function bad<T>(value: unknown): T {
  return value as T;
}

async function storedApplication(ctx: ReturnType<typeof testCtx>): Promise<string | null> {
  const rows = await ctx.db.select<{ value_json: string }>(
    'SELECT value_json FROM settings WHERE key = $1', ['memory.application'],
  );
  return rows[0]?.value_json ?? null;
}

async function storedProject(ctx: ReturnType<typeof testCtx>, projectId: string): Promise<string | null> {
  const rows = await ctx.db.select<{ memory_json: string }>(
    'SELECT memory_json FROM projects WHERE id = $1', [projectId],
  );
  return rows[0]?.memory_json ?? null;
}

async function addOne(ctx: ReturnType<typeof testCtx>, scope: MemoryScope, operation: Extract<MemoryOperation, { operation: 'add' }>): Promise<string> {
  const result = await changeMemory(ctx, scope, [operation]);
  expect(result.status).toBe('applied');
  expect(result.ids).toHaveLength(1);
  return result.ids[0]!;
}

test('empty application and project scopes start at revision 0', async () => {
  const ctx = testCtx(await testDb());
  expect(await readMemory(ctx, application)).toEqual({ revision: 0, entries: [] });
  const project = await createProject(ctx, { title: 'Empty' });
  expect(await readMemory(ctx, projectScope(project.id))).toEqual({ revision: 0, entries: [] });
  await expect(readMemory(ctx, projectScope('missing-project'))).rejects.toThrow();
  await expect(changeMemory(ctx, projectScope('missing-project'), [
    { operation: 'add', context: 'Context.', content: 'Content.' },
  ])).rejects.toThrow();
});

test('adds apply to each scope separately and increase its revision once per batch', async () => {
  const ctx = testCtx(await testDb());
  const added = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Distances in examples.', content: 'Use metric units.', category: 'style' },
    { operation: 'add', context: 'Time zones.', content: 'Use UTC.' },
  ]);
  expect(added.status).toBe('applied');
  expect(added.revision).toBe(1);
  expect(added.ids).toHaveLength(2);
  expect(new Set(added.ids).size).toBe(2);

  const state = await readMemory(ctx, application, 'active');
  expect(state.revision).toBe(1);
  expect(state.entries).toHaveLength(2);
  expect(state.entries.find((entry) => entry.id === added.ids[0])).toMatchObject({
    context: 'Distances in examples.', content: 'Use metric units.', category: 'style', status: 'active',
  });
  expect(state.entries.find((entry) => entry.id === added.ids[1])).toMatchObject({
    context: 'Time zones.', content: 'Use UTC.', status: 'active',
  });
  expect(state.entries.find((entry) => entry.id === added.ids[1])).not.toHaveProperty('category');

  const first = await createProject(ctx, { title: 'First' });
  const second = await createProject(ctx, { title: 'Second' });
  const firstResult = await changeMemory(ctx, projectScope(first.id), [
    { operation: 'add', context: 'Minimum follow-up.', content: 'At least six months.' },
  ]);
  expect(firstResult.revision).toBe(1);
  expect((await readMemory(ctx, projectScope(second.id))).entries).toEqual([]);
  expect((await readMemory(ctx, application)).revision).toBe(1);
  expect((await readMemory(ctx, application)).entries).toHaveLength(2);
});

test('the same content stays separate under different contexts', async () => {
  const ctx = testCtx(await testDb());
  const added = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Minimum follow-up for inclusion.', content: 'At least twelve months.' },
    { operation: 'add', context: 'Minimum time in treatment.', content: 'At least twelve months.' },
  ]);
  expect(new Set(added.ids).size).toBe(2);
  expect((await readMemory(ctx, application, 'active')).entries).toHaveLength(2);

  const updated = await changeMemory(ctx, application, [
    { operation: 'update', targets: [added.ids[0]!], context: 'Minimum follow-up for inclusion.', content: 'At least nine months.' },
  ]);
  expect(updated.status).toBe('applied');
  expect(updated.revision).toBe(2);
  const active = (await readMemory(ctx, application, 'active')).entries;
  expect(active.find((entry) => entry.id === added.ids[0]!)).toMatchObject({ content: 'At least nine months.' });
  expect(active.find((entry) => entry.id === added.ids[1]!)).toMatchObject({ content: 'At least twelve months.' });
});

test('a trimmed duplicate add returns the existing id without a revision change', async () => {
  const ctx = testCtx(await testDb());
  const id = await addOne(ctx, application, {
    operation: 'add', context: '  Distances in examples.  ', content: '  Use metric units.  ',
  });
  expect((await readMemory(ctx, application, 'active')).entries[0]).toMatchObject({
    id, context: 'Distances in examples.', content: 'Use metric units.',
  });

  const duplicate = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Distances in examples.', content: 'Use metric units.' },
  ]);
  expect(duplicate).toEqual({ revision: 1, ids: [id], status: 'unchanged' });
  const padded = await changeMemory(ctx, application, [
    { operation: 'add', context: ' Distances in examples. ', content: ' Use metric units. ' },
  ]);
  expect(padded).toEqual({ revision: 1, ids: [id], status: 'unchanged' });
  expect((await readMemory(ctx, application, 'active')).entries).toHaveLength(1);
});

test('update preserves the id and a duplicate update rolls back', async () => {
  const ctx = testCtx(await testDb());
  const first = await addOne(ctx, application, { operation: 'add', context: 'First context.', content: 'First content.' });
  await addOne(ctx, application, { operation: 'add', context: 'Second context.', content: 'Second content.' });
  expect((await readMemory(ctx, application)).revision).toBe(2);

  const updated = await changeMemory(ctx, application, [
    { operation: 'update', targets: [first], context: ' First context. ', content: ' Revised content. ' },
  ]);
  expect(updated).toEqual({ revision: 3, ids: [first], status: 'applied' });
  expect((await readMemory(ctx, application, 'active')).entries.find((entry) => entry.id === first)).toMatchObject({
    context: 'First context.', content: 'Revised content.',
  });

  const unchanged = await changeMemory(ctx, application, [
    { operation: 'update', targets: [first], context: 'First context.', content: 'Revised content.' },
  ]);
  expect(unchanged).toEqual({ revision: 3, ids: [first], status: 'unchanged' });

  await expect(changeMemory(ctx, application, [
    { operation: 'update', targets: [first], context: 'Second context.', content: 'Second content.' },
  ])).rejects.toThrow();
  expect((await readMemory(ctx, application)).revision).toBe(3);
  expect((await readMemory(ctx, application, 'active')).entries.find((entry) => entry.id === first)).toMatchObject({
    content: 'Revised content.',
  });
});

test('archive retains text and restore returns an archived entry', async () => {
  const ctx = testCtx(await testDb());
  const added = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Archived context.', content: 'Archived content.' },
    { operation: 'add', context: 'Active context.', content: 'Active content.' },
  ]);
  const [archivedId, activeId] = added.ids as [string, string];

  const archived = await changeMemory(ctx, application, [{ operation: 'archive', targets: [archivedId] }]);
  expect(archived).toEqual({ revision: 2, ids: [archivedId], status: 'applied' });
  expect((await readMemory(ctx, application, 'active')).entries.map((entry) => entry.id)).toEqual([activeId]);
  expect((await readMemory(ctx, application, 'archived')).entries).toHaveLength(1);
  expect((await readMemory(ctx, application, 'archived')).entries[0]).toMatchObject({
    id: archivedId, context: 'Archived context.', content: 'Archived content.', status: 'archived',
  });

  await expect(changeMemory(ctx, application, [{ operation: 'archive', targets: [archivedId] }])).rejects.toThrow();
  await expect(changeMemory(ctx, application, [{ operation: 'restore', targets: [activeId] }])).rejects.toThrow();
  await expect(changeMemory(ctx, application, [{ operation: 'archive', targets: [ulid()] }])).rejects.toThrow();

  const restored = await changeMemory(ctx, application, [{ operation: 'restore', targets: [archivedId] }]);
  expect(restored.revision).toBe(3);
  expect((await readMemory(ctx, application, 'active')).entries).toHaveLength(2);
  expect((await readMemory(ctx, application, 'archived')).entries).toEqual([]);
});

test('delete requires confirmation and removes stored text in both scopes', async () => {
  const ctx = testCtx(await testDb());
  const appId = await addOne(ctx, application, {
    operation: 'add', context: 'DELETE-APP-CONTEXT', content: 'DELETE-APP-CONTENT', category: 'DELETE-APP-CATEGORY',
  });
  await expect(changeMemory(ctx, application, bad<MemoryOperation[]>([
    { operation: 'delete', targets: [appId] },
  ]))).rejects.toThrow();
  await expect(changeMemory(ctx, application, bad<MemoryOperation[]>([
    { operation: 'delete', targets: [appId], confirmed: false },
  ]))).rejects.toThrow();
  expect((await readMemory(ctx, application, 'active')).entries).toHaveLength(1);
  expect((await readMemory(ctx, application)).revision).toBe(1);

  const deleted = await changeMemory(ctx, application, [{ operation: 'delete', targets: [appId], confirmed: true }]);
  expect(deleted).toEqual({ revision: 2, ids: [appId], status: 'applied' });
  expect((await readMemory(ctx, application, 'active')).entries).toEqual([]);
  expect((await readMemory(ctx, application, 'archived')).entries).toEqual([]);
  expect((await readMemory(ctx, application, 'deleted')).entries).toEqual([{ id: appId, status: 'deleted' }]);
  const rawApplication = await storedApplication(ctx);
  expect(rawApplication).toContain(appId);
  expect(rawApplication).toContain('deleted');
  expect(rawApplication).not.toContain('DELETE-APP-CONTEXT');
  expect(rawApplication).not.toContain('DELETE-APP-CONTENT');
  expect(rawApplication).not.toContain('DELETE-APP-CATEGORY');
  await expect(changeMemory(ctx, application, [{ operation: 'delete', targets: [appId], confirmed: true }])).rejects.toThrow();
  await expect(changeMemory(ctx, application, [{ operation: 'restore', targets: [appId] }])).rejects.toThrow();

  const project = await createProject(ctx, { title: 'Delete scope' });
  const projectId = await addOne(ctx, projectScope(project.id), {
    operation: 'add', context: 'DELETE-PROJECT-CONTEXT', content: 'DELETE-PROJECT-CONTENT', category: 'DELETE-PROJECT-CATEGORY',
  });
  await changeMemory(ctx, projectScope(project.id), [{ operation: 'delete', targets: [projectId], confirmed: true }]);
  expect((await readMemory(ctx, projectScope(project.id), 'deleted')).entries).toEqual([{ id: projectId, status: 'deleted' }]);
  const rawProject = await storedProject(ctx, project.id);
  expect(rawProject).toContain(projectId);
  expect(rawProject).not.toContain('DELETE-PROJECT-CONTEXT');
  expect(rawProject).not.toContain('DELETE-PROJECT-CONTENT');
  expect(rawProject).not.toContain('DELETE-PROJECT-CATEGORY');
});

test('merge keeps the first entry and archives the others in one revision', async () => {
  const ctx = testCtx(await testDb());
  const added = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Eligibility context.', content: 'Include adults only.' },
    { operation: 'add', context: 'Follow-up context.', content: 'At least twelve months.' },
  ]);
  const [first, second] = added.ids as [string, string];

  await expect(changeMemory(ctx, application, [
    { operation: 'merge', targets: [first], context: 'Combined.', content: 'Combined content.' },
  ])).rejects.toThrow();
  await expect(changeMemory(ctx, application, [
    { operation: 'merge', targets: [first, ulid()], context: 'Combined.', content: 'Combined content.' },
  ])).rejects.toThrow();
  await expect(changeMemory(ctx, application, [
    { operation: 'merge', targets: [first, first], context: 'Combined.', content: 'Combined content.' },
  ])).rejects.toThrow();
  expect((await readMemory(ctx, application)).revision).toBe(1);

  const merged = await changeMemory(ctx, application, [
    { operation: 'merge', targets: [first, second], context: 'Eligibility for the review.', content: 'Include only adults with at least twelve months of follow-up.' },
  ]);
  expect(merged.status).toBe('applied');
  expect(merged.revision).toBe(2);
  expect([...merged.ids].sort()).toEqual([first, second].sort());
  expect((await readMemory(ctx, application, 'active')).entries).toEqual([
    expect.objectContaining({ id: first, context: 'Eligibility for the review.', status: 'active' }),
  ]);
  expect((await readMemory(ctx, application, 'archived')).entries).toEqual([
    expect.objectContaining({ id: second, context: 'Follow-up context.', content: 'At least twelve months.', status: 'archived' }),
  ]);
});

test('a stale expected revision rejects without writing', async () => {
  const ctx = testCtx(await testDb());
  await addOne(ctx, application, { operation: 'add', context: 'First.', content: 'First content.' });
  await addOne(ctx, application, { operation: 'add', context: 'Second.', content: 'Second content.' });

  await expect(changeMemory(ctx, application, [
    { operation: 'add', context: 'Stale.', content: 'Stale content.' },
  ], 1)).rejects.toThrow();
  expect((await readMemory(ctx, application)).revision).toBe(2);
  expect((await readMemory(ctx, application, 'active')).entries).toHaveLength(2);

  const applied = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Fresh.', content: 'Fresh content.' },
  ], 2);
  expect(applied).toEqual({ revision: 3, ids: expect.any(Array), status: 'applied' });
  expect(applied.ids).toHaveLength(1);
});

test('targets from another scope and malformed scopes reject without writing', async () => {
  const ctx = testCtx(await testDb());
  const first = await createProject(ctx, { title: 'First' });
  const second = await createProject(ctx, { title: 'Second' });
  const appId = await addOne(ctx, application, { operation: 'add', context: 'App.', content: 'App content.' });
  const firstId = await addOne(ctx, projectScope(first.id), { operation: 'add', context: 'First.', content: 'First content.' });
  const secondId = await addOne(ctx, projectScope(second.id), { operation: 'add', context: 'Second.', content: 'Second content.' });

  await expect(changeMemory(ctx, projectScope(first.id), [
    { operation: 'update', targets: [appId], context: 'Wrong.', content: 'Wrong content.' },
  ])).rejects.toThrow();
  await expect(changeMemory(ctx, application, [{ operation: 'archive', targets: [firstId] }])).rejects.toThrow();
  await expect(changeMemory(ctx, projectScope(first.id), [
    { operation: 'delete', targets: [secondId], confirmed: true },
  ])).rejects.toThrow();
  await expect(changeMemory(ctx, projectScope(second.id), [{ operation: 'restore', targets: [firstId] }])).rejects.toThrow();

  await expect(readMemory(ctx, bad<MemoryScope>({ scope: 'application', projectId: first.id }))).rejects.toThrow();
  await expect(readMemory(ctx, bad<MemoryScope>({ scope: 'project' }))).rejects.toThrow();
  await expect(readMemory(ctx, bad<MemoryScope>({ scope: 'project', projectId: '   ' }))).rejects.toThrow();
  await expect(readMemory(ctx, bad<MemoryScope>({ scope: 'application', extra: true }))).rejects.toThrow();
  await expect(changeMemory(ctx, bad<MemoryScope>({ scope: 'project', projectId: '' }), [
    { operation: 'add', context: 'Context.', content: 'Content.' },
  ])).rejects.toThrow();

  expect((await readMemory(ctx, application)).revision).toBe(1);
  expect((await readMemory(ctx, projectScope(first.id))).revision).toBe(1);
  expect((await readMemory(ctx, projectScope(second.id))).revision).toBe(1);
});

test('a failed batch applies nothing and a valid batch increases the revision once', async () => {
  const ctx = testCtx(await testDb());
  const added = await changeMemory(ctx, application, [
    { operation: 'add', context: 'First.', content: 'First content.' },
    { operation: 'add', context: 'Second.', content: 'Second content.' },
  ]);
  const [first, second] = added.ids as [string, string];

  await expect(changeMemory(ctx, application, [
    { operation: 'add', context: 'Partial.', content: 'Partial content.' },
    { operation: 'archive', targets: [ulid()] },
  ])).rejects.toThrow();
  await expect(changeMemory(ctx, application, bad<MemoryOperation[]>([
    { operation: 'update', targets: [first], context: 'Changed.', content: 'Changed content.' },
    { operation: 'delete', targets: [second] },
  ]))).rejects.toThrow();
  expect((await readMemory(ctx, application)).revision).toBe(1);
  expect((await readMemory(ctx, application, 'active')).entries).toHaveLength(2);

  const applied = await changeMemory(ctx, application, [
    { operation: 'update', targets: [first], context: 'First.', content: 'Updated content.' },
    { operation: 'add', context: 'Third.', content: 'Third content.' },
  ]);
  expect(applied.revision).toBe(2);
  expect(applied.status).toBe('applied');
  expect(applied.ids).toHaveLength(2);
  expect((await readMemory(ctx, application, 'active')).entries).toHaveLength(3);
});

test('malformed operations reject and leave the state unchanged', async () => {
  const ctx = testCtx(await testDb());
  const id = await addOne(ctx, application, { operation: 'add', context: 'Kept.', content: 'Kept content.' });

  const badBatches: unknown[] = [
    [],
    [{ operation: 'add', context: '   ', content: 'Content.' }],
    [{ operation: 'add', context: 'Context.', content: '' }],
    [{ operation: 'add', context: 'Context.' }],
    [{ operation: 'add', context: 'Context.', content: 'Content.', evidence: 'extra' }],
    [{ operation: 'merge', targets: [id], context: 'Context.', content: 'Content.' }],
    [{ operation: 'update', targets: [id, id], context: 'Context.', content: 'Content.' }],
    [{ operation: 'archive', targets: [] }],
    [{ operation: 'delete', targets: [id] }],
    [{ operation: 'delete', targets: [id], confirmed: false }],
    [{ operation: 'archive', targets: ['not-a-ulid'] }],
    [{ operation: 'archive', targets: [id] }, { operation: 'restore', targets: [id] }],
    [{ operation: 'unknown', targets: [id] }],
  ];
  for (const batch of badBatches) {
    await expect(changeMemory(ctx, application, bad<MemoryOperation[]>(batch))).rejects.toThrow();
  }
  await expect(changeMemory(ctx, application, bad<MemoryOperation[]>(null))).rejects.toThrow();
  await expect(changeMemory(ctx, application, bad<MemoryOperation[]>('add'))).rejects.toThrow();

  expect((await readMemory(ctx, application)).revision).toBe(1);
  expect((await readMemory(ctx, application, 'active')).entries).toEqual([
    expect.objectContaining({ id, context: 'Kept.', content: 'Kept content.' }),
  ]);
});

test('malformed runtime status and expected revision reject', async () => {
  const ctx = testCtx(await testDb());
  await addOne(ctx, application, { operation: 'add', context: 'Kept.', content: 'Kept content.' });

  await expect(readMemory(ctx, application, bad<'active'>('pending'))).rejects.toThrow();
  await expect(readMemory(ctx, application, bad<'active'>(''))).rejects.toThrow();
  for (const revision of [-1, 1.5, Number.NaN]) {
    await expect(changeMemory(ctx, application, [
      { operation: 'add', context: 'New.', content: 'New content.' },
    ], revision)).rejects.toThrow();
  }
  expect((await readMemory(ctx, application)).revision).toBe(1);
});

test('malformed stored application JSON rejects and is not overwritten', async () => {
  const ctx = testCtx(await testDb());
  const first = ulid();
  const second = ulid();
  const malformed = [
    'not json',
    '',
    '{"revision":0}',
    '{"revision":-1,"entries":[]}',
    '{"revision":0.5,"entries":[]}',
    '{"revision":0,"entries":[],"extra":1}',
    JSON.stringify({ revision: 0, entries: [{ id: first, context: ' Padded. ', content: 'Text.', status: 'active' }] }),
    JSON.stringify({ revision: 0, entries: [{ id: first, context: 'Context.', content: 'Text.', status: 'deleted' }] }),
    JSON.stringify({ revision: 0, entries: [
      { id: first, context: 'One.', content: 'One content.', status: 'active' },
      { id: first, context: 'Two.', content: 'Two content.', status: 'active' },
    ] }),
    JSON.stringify({ revision: 0, entries: [
      { id: first, context: 'Same.', content: 'Same content.', status: 'active' },
      { id: second, context: 'Same.', content: 'Same content.', status: 'active' },
    ] }),
    JSON.stringify({ revision: 0, entries: [{ id: first, context: 'Context.', content: 'Text.', status: 'pending' }] }),
  ];
  for (const value of malformed) {
    await ctx.db.execute(
      `INSERT INTO settings(key, value_json) VALUES('memory.application', $1)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      [value],
    );
    await expect(readMemory(ctx, application)).rejects.toThrow();
    await expect(changeMemory(ctx, application, [
      { operation: 'add', context: 'New.', content: 'New content.' },
    ])).rejects.toThrow();
    expect(await storedApplication(ctx)).toBe(value);
  }
});

test('malformed stored project JSON rejects and is not overwritten', async () => {
  const ctx = testCtx(await testDb());
  const project = await createProject(ctx, { title: 'Corrupt' });
  const first = ulid();
  const second = ulid();
  const malformed = [
    'not json',
    '{"revision":0}',
    '{"revision":-1,"entries":[]}',
    JSON.stringify({ revision: 0, entries: [{ id: first, context: ' Padded. ', content: 'Text.', status: 'active' }] }),
    JSON.stringify({ revision: 0, entries: [{ id: first, context: 'Context.', content: 'Text.', status: 'deleted' }] }),
    JSON.stringify({ revision: 0, entries: [
      { id: first, context: 'Same.', content: 'Same content.', status: 'active' },
      { id: second, context: 'Same.', content: 'Same content.', status: 'active' },
    ] }),
  ];
  for (const value of malformed) {
    await ctx.db.execute('UPDATE projects SET memory_json = $1 WHERE id = $2', [value, project.id]);
    await expect(readMemory(ctx, projectScope(project.id))).rejects.toThrow();
    await expect(changeMemory(ctx, projectScope(project.id), [
      { operation: 'add', context: 'New.', content: 'New content.' },
    ])).rejects.toThrow();
    expect(await storedProject(ctx, project.id)).toBe(value);
  }
});

test('reserved application memory setting rejects through the settings API without writing', async () => {
  const ctx = testCtx(await testDb());
  await setSetting(ctx.db, 'ui.locale', 'en');
  const id = await addOne(ctx, application, { operation: 'add', context: 'Kept.', content: 'Kept content.' });
  const before = await storedApplication(ctx);

  await expect(getSetting(ctx.db, 'memory.application')).rejects.toThrow();
  await expect(setSetting(ctx.db, 'memory.application', { revision: 99, entries: [] })).rejects.toThrow();
  await expect(deleteSetting(ctx.db, 'memory.application')).rejects.toThrow();

  expect(await storedApplication(ctx)).toBe(before);
  expect((await readMemory(ctx, application, 'active')).entries).toEqual([
    expect.objectContaining({ id, context: 'Kept.' }),
  ]);
  expect(await getSetting<string>(ctx.db, 'ui.locale')).toBe('en');

  const fresh = testCtx(await testDb());
  await expect(setSetting(fresh.db, 'memory.application', { revision: 0, entries: [] })).rejects.toThrow();
  expect(await storedApplication(fresh)).toBeNull();
});
