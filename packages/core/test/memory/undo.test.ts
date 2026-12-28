import { expect, test } from 'bun:test';
import {
  MemoryConflict,
  PROJECT_MEMORY_WRITE_PROMPT,
  changeMemory,
  createChat,
  createProject,
  deleteProject,
  readMemory,
  sendMessage,
  undoAvailability,
  undoMemory,
  ulid,
  type MemoryOperation,
  type MemoryScope,
} from '../../src/index';
import { drain, run, scriptProvider, toolMessages, toolResult } from './helpers';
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

test('undo restores a correction in one revision and preserves an unaffected entry', async () => {
  const ctx = testCtx(await testDb());
  const added = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Unaffected context.', content: 'Unaffected content.' },
    { operation: 'add', context: 'Minimum follow-up.', content: 'At least six months.' },
  ]);
  const [unaffected, followUp] = added.ids as [string, string];
  const updated = await changeMemory(ctx, application, [
    { operation: 'update', targets: [followUp], context: 'Minimum follow-up.', content: 'At least twelve months.' },
  ]);
  expect(updated.revision).toBe(2);
  expect(await undoAvailability(ctx, application)).toBe(2);

  const undone = await undoMemory(ctx, application, updated.revision);
  expect(undone).toEqual({ revision: 3, ids: [followUp], status: 'applied' });
  const state = await readMemory(ctx, application, 'active');
  expect(state.revision).toBe(3);
  expect(state.entries.map((entry) => entry.id)).toEqual([unaffected, followUp]);
  expect(state.entries.find((entry) => entry.id === followUp)).toMatchObject({ content: 'At least six months.' });
  expect(state.entries.find((entry) => entry.id === unaffected)).toMatchObject({ content: 'Unaffected content.' });
  expect(await undoAvailability(ctx, application)).toBeNull();
  await expect(undoMemory(ctx, application, 3)).rejects.toThrow('No memory undo available');
});

test('undo of an update and add batch reverses both changes', async () => {
  const ctx = testCtx(await testDb());
  const existing = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Minimum follow-up.', content: 'At least six months.' },
  ]);
  const batch = await changeMemory(ctx, application, [
    { operation: 'update', targets: [existing.ids[0]!], context: 'Minimum follow-up.', content: 'At least twelve months.' },
    { operation: 'add', context: 'Eligible participants.', content: 'Include adults only.' },
  ]);
  expect(batch.revision).toBe(2);
  expect((await readMemory(ctx, application, 'active')).entries).toHaveLength(2);

  const undone = await undoMemory(ctx, application, batch.revision);
  expect(undone.revision).toBe(3);
  expect([...undone.ids].sort()).toEqual([...batch.ids].sort());
  const active = (await readMemory(ctx, application, 'active')).entries;
  expect(active).toHaveLength(1);
  expect(active[0]).toMatchObject({ id: existing.ids[0], content: 'At least six months.' });
});

test('undo of a merge restores both entries as active', async () => {
  const ctx = testCtx(await testDb());
  const added = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Eligibility context.', content: 'Include adults only.' },
    { operation: 'add', context: 'Follow-up context.', content: 'At least twelve months.' },
  ]);
  const [first, second] = added.ids as [string, string];
  const merged = await changeMemory(ctx, application, [
    { operation: 'merge', targets: [first, second], context: 'Eligibility for the review.', content: 'Include only adults with at least twelve months of follow-up.' },
  ]);
  expect((await readMemory(ctx, application, 'archived')).entries.map((entry) => entry.id)).toEqual([second]);

  await undoMemory(ctx, application, merged.revision);
  const active = (await readMemory(ctx, application, 'active')).entries;
  expect(active).toEqual([
    expect.objectContaining({ id: first, context: 'Eligibility context.', content: 'Include adults only.' }),
    expect.objectContaining({ id: second, context: 'Follow-up context.', content: 'At least twelve months.' }),
  ]);
  expect((await readMemory(ctx, application, 'archived')).entries).toEqual([]);
});

test('undo of archive restores an entry and undo of restore returns it to archive', async () => {
  const ctx = testCtx(await testDb());
  const added = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Rule context.', content: 'Rule content.' },
  ]);
  const id = added.ids[0]!;
  const archived = await changeMemory(ctx, application, [{ operation: 'archive', targets: [id] }]);
  expect((await readMemory(ctx, application, 'active')).entries).toEqual([]);

  await undoMemory(ctx, application, archived.revision);
  expect((await readMemory(ctx, application, 'active')).entries).toEqual([
    expect.objectContaining({ id, content: 'Rule content.' }),
  ]);

  await changeMemory(ctx, application, [{ operation: 'archive', targets: [id] }]);
  const restored = await changeMemory(ctx, application, [{ operation: 'restore', targets: [id] }]);
  expect(restored.revision).toBe(5);
  await undoMemory(ctx, application, restored.revision);
  expect((await readMemory(ctx, application)).revision).toBe(6);
  expect((await readMemory(ctx, application, 'active')).entries).toEqual([]);
  expect((await readMemory(ctx, application, 'archived')).entries).toEqual([
    expect.objectContaining({ id, content: 'Rule content.' }),
  ]);
});

test('only the last changed batch in a scope can be undone', async () => {
  const ctx = testCtx(await testDb());
  const first = await changeMemory(ctx, application, [{ operation: 'add', context: 'First.', content: 'First content.' }]);
  const second = await changeMemory(ctx, application, [{ operation: 'add', context: 'Second.', content: 'Second content.' }]);

  const undone = await undoMemory(ctx, application, second.revision);
  expect(undone.revision).toBe(3);
  expect((await readMemory(ctx, application, 'active')).entries).toEqual([
    expect.objectContaining({ id: first.ids[0] }),
  ]);
  await expect(undoMemory(ctx, application, 3)).rejects.toThrow('No memory undo available');
});

test('undo in one scope does not affect another scope', async () => {
  const ctx = testCtx(await testDb());
  const project = await createProject(ctx, { title: 'Scopes' });
  const other = await createProject(ctx, { title: 'Other' });
  const app = await changeMemory(ctx, application, [{ operation: 'add', context: 'App.', content: 'App content.' }]);
  const projectChange = await changeMemory(ctx, projectScope(project.id), [{ operation: 'add', context: 'Project.', content: 'Project content.' }]);

  await expect(undoMemory(ctx, projectScope(other.id), 0)).rejects.toThrow('No memory undo available');

  await undoMemory(ctx, application, app.revision);
  expect((await readMemory(ctx, application, 'active')).entries).toEqual([]);
  expect((await readMemory(ctx, projectScope(project.id), 'active')).entries).toHaveLength(1);
  await undoMemory(ctx, projectScope(project.id), projectChange.revision);
  expect((await readMemory(ctx, projectScope(project.id), 'active')).entries).toEqual([]);
});

test('undo does not cross context instances and a stale database revision clears only that record', async () => {
  const db = await testDb();
  const first = testCtx(db);
  const second = testCtx(db);
  const added = await changeMemory(first, application, [{ operation: 'add', context: 'First.', content: 'First content.' }]);

  await expect(undoMemory(second, application, 1)).rejects.toThrow('No memory undo available');
  expect(await undoAvailability(second, application)).toBeNull();
  expect((await readMemory(first, application)).revision).toBe(1);

  const secondChange = await changeMemory(second, application, [{ operation: 'add', context: 'Second.', content: 'Second content.' }]);
  await expect(undoMemory(first, application, 1)).rejects.toThrow(MemoryConflict);
  expect(await undoAvailability(first, application)).toBeNull();
  await expect(undoMemory(first, application, 1)).rejects.toThrow('No memory undo available');
  expect((await readMemory(first, application)).revision).toBe(2);
  expect((await readMemory(first, application, 'active')).entries).toHaveLength(2);
  expect(await undoAvailability(second, application)).toBe(secondChange.revision);

  await undoMemory(second, application, secondChange.revision);
  expect((await readMemory(first, application, 'active')).entries).toEqual([
    expect.objectContaining({ id: added.ids[0] }),
  ]);
});

test('a stale click in the same context fails and a fresh action still succeeds', async () => {
  const ctx = testCtx(await testDb());
  const first = await changeMemory(ctx, application, [{ operation: 'add', context: 'First.', content: 'First content.' }]);
  const second = await changeMemory(ctx, application, [{ operation: 'add', context: 'Second.', content: 'Second content.' }]);

  await expect(undoMemory(ctx, application, first.revision)).rejects.toThrow(MemoryConflict);
  expect((await readMemory(ctx, application)).revision).toBe(2);
  expect((await readMemory(ctx, application, 'active')).entries).toHaveLength(2);
  expect(await undoAvailability(ctx, application)).toBe(second.revision);

  const undone = await undoMemory(ctx, application, second.revision);
  expect(undone.revision).toBe(3);
  expect((await readMemory(ctx, application, 'active')).entries).toEqual([
    expect.objectContaining({ id: first.ids[0] }),
  ]);
});

test('invalid expected revisions reject without consuming the undo record', async () => {
  const ctx = testCtx(await testDb());
  const added = await changeMemory(ctx, application, [{ operation: 'add', context: 'Kept.', content: 'Kept content.' }]);
  for (const revision of [-1, 1.5, Number.NaN]) {
    await expect(undoMemory(ctx, application, bad<number>(revision))).rejects.toThrow('Invalid memory revision');
  }
  expect(await undoAvailability(ctx, application)).toBe(added.revision);
  await undoMemory(ctx, application, added.revision);
  expect((await readMemory(ctx, application))).toEqual({ revision: 2, entries: [] });
});

test('retries, unchanged batches, and failed batches keep the previous undo', async () => {
  const ctx = testCtx(await testDb());
  const added = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Kept.', content: 'Kept content.' },
  ], 0);
  const id = added.ids[0]!;

  await expect(changeMemory(ctx, application, [
    { operation: 'add', context: 'Kept.', content: 'Kept content.' },
  ], 0)).rejects.toThrow(MemoryConflict);
  const duplicate = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Kept.', content: 'Kept content.' },
  ]);
  expect(duplicate).toEqual({ revision: 1, ids: [id], status: 'unchanged' });
  await expect(changeMemory(ctx, application, [{ operation: 'archive', targets: [ulid()] }])).rejects.toThrow();
  await expect(changeMemory(ctx, application, [
    { operation: 'add', context: 'Partial.', content: 'Partial content.' },
    { operation: 'archive', targets: [ulid()] },
  ])).rejects.toThrow();
  await expect(changeMemory(ctx, application, [
    { operation: 'add', context: 'Stale.', content: 'Stale content.' },
  ], 99)).rejects.toThrow(MemoryConflict);
  expect((await readMemory(ctx, application)).revision).toBe(1);

  await undoMemory(ctx, application, added.revision);
  expect((await readMemory(ctx, application))).toEqual({ revision: 2, entries: [] });
});

test('a mixed duplicate add and real change retains only the changed entry for undo', async () => {
  const ctx = testCtx(await testDb());
  const seeded = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Existing.', content: 'Existing content.' },
    { operation: 'add', context: 'Other.', content: 'Other content.' },
  ]);
  const [existing, other] = seeded.ids as [string, string];
  const batch = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Existing.', content: 'Existing content.' },
    { operation: 'add', context: 'New.', content: 'New content.' },
  ]);
  expect(batch.ids).toHaveLength(2);
  const undone = await undoMemory(ctx, application, batch.revision);
  expect(undone.ids).toHaveLength(1);
  expect(undone.ids[0]).not.toBe(existing);
  expect((await readMemory(ctx, application, 'active')).entries.map((entry) => entry.id)).toEqual([existing, other]);

  const updateBatch = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Existing.', content: 'Existing content.' },
    { operation: 'update', targets: [other], context: 'Other.', content: 'Updated content.' },
  ]);
  const undoneUpdate = await undoMemory(ctx, application, updateBatch.revision);
  expect(undoneUpdate.ids).toEqual([other]);
  expect((await readMemory(ctx, application, 'active')).entries.find((entry) => entry.id === other)).toMatchObject({ content: 'Other content.' });
});

test('undo availability returns the undoable revision or null without text', async () => {
  const ctx = testCtx(await testDb());
  expect(await undoAvailability(ctx, application)).toBeNull();
  const added = await changeMemory(ctx, application, [{ operation: 'add', context: 'Kept.', content: 'Kept content.' }]);
  expect(await undoAvailability(ctx, application)).toBe(added.revision);
  await undoMemory(ctx, application, added.revision);
  expect(await undoAvailability(ctx, application)).toBeNull();
});

test('delete creates no undo, discards the previous undo, and removes stored text', async () => {
  const ctx = testCtx(await testDb());
  const added = await changeMemory(ctx, application, [
    { operation: 'add', context: 'DELETE-CONTEXT', content: 'DELETE-CONTENT', category: 'DELETE-CATEGORY' },
  ]);
  const id = added.ids[0]!;
  const deleted = await changeMemory(ctx, application, [{ operation: 'delete', targets: [id], confirmed: true }]);

  await expect(undoMemory(ctx, application, deleted.revision)).rejects.toThrow('No memory undo available');
  expect(await undoAvailability(ctx, application)).toBeNull();
  const raw = await storedApplication(ctx);
  expect(raw).toContain(id);
  expect(raw).not.toContain('DELETE-CONTEXT');
  expect(raw).not.toContain('DELETE-CONTENT');
  expect(raw).not.toContain('DELETE-CATEGORY');

  const replacement = await changeMemory(ctx, application, [
    { operation: 'add', context: 'Replacement.', content: 'Replacement content.' },
  ]);
  await undoMemory(ctx, application, replacement.revision);
  expect((await readMemory(ctx, application, 'active')).entries).toEqual([]);
  expect((await readMemory(ctx, application, 'deleted')).entries).toEqual([{ id, status: 'deleted' }]);
});

test('undo of a model batch restores the correction and removes the added entry', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Undo model batch' });
  const existing = await changeMemory(ctx, projectScope(project.id), [
    { operation: 'add', context: 'Minimum follow-up for inclusion in the cohort review.', content: 'At least six months.' },
  ]);
  const chat = await createChat(ctx, { projectId: project.id });
  const requests = scriptProvider(ctx, [{
    calls: [toolResult('undo-batch', 'change_project_memory', {
      operations: [
        { operation: 'update', targets: [existing.ids[0]], context: 'Minimum follow-up for inclusion in the cohort review.', content: 'At least twelve months.', evidence: 'Our minimum follow-up is now twelve months.' },
        { operation: 'add', context: 'Eligible participants in the cohort review.', content: 'Include adults only.', evidence: 'Include adults only.' },
      ],
    })],
  }, { text: 'Saved.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Our minimum follow-up is now twelve months. Include adults only.' }));
  expect(JSON.parse(toolMessages(requests[1]!)[0]!.content)).toMatchObject({ status: 'applied', revision: 2 });
  expect(await undoAvailability(ctx, projectScope(project.id))).toBe(2);

  await undoMemory(ctx, projectScope(project.id), 2);
  const active = (await readMemory(ctx, projectScope(project.id), 'active')).entries;
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(3);
  expect(active).toEqual([
    expect.objectContaining({ id: existing.ids[0], content: 'At least six months.' }),
  ]);
  await expect(undoMemory(ctx, projectScope(project.id), 3)).rejects.toThrow('No memory undo available');
});

test('undo restores a model merge and a model archive', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Undo model merge' });
  const added = await changeMemory(ctx, projectScope(project.id), [
    { operation: 'add', context: 'Eligibility context.', content: 'Include adults only.' },
    { operation: 'add', context: 'Follow-up context.', content: 'At least twelve months.' },
  ]);
  const [first, second] = added.ids as [string, string];
  const chat = await createChat(ctx, { projectId: project.id });
  scriptProvider(ctx, [{
    calls: [toolResult('undo-merge', 'change_project_memory', {
      operations: [{ operation: 'merge', targets: [first, second], context: 'Eligibility for the review.', content: 'Include only adults with at least twelve months of follow-up.', evidence: 'Combine our two screening rules.' }],
    })],
  }, { text: 'Merged.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Combine our two screening rules.' }));
  expect((await readMemory(ctx, projectScope(project.id), 'active')).entries).toHaveLength(1);

  await undoMemory(ctx, projectScope(project.id), 2);
  expect((await readMemory(ctx, projectScope(project.id), 'active')).entries).toEqual([
    expect.objectContaining({ id: first, content: 'Include adults only.' }),
    expect.objectContaining({ id: second, content: 'At least twelve months.' }),
  ]);

  scriptProvider(ctx, [{
    calls: [toolResult('undo-archive', 'change_project_memory', {
      operations: [{ operation: 'archive', targets: [first], evidence: 'Stop using the eligibility rule.' }],
    })],
  }, { text: 'Archived.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Stop using the eligibility rule.' }));
  expect((await readMemory(ctx, projectScope(project.id), 'active')).entries.map((entry) => entry.id)).toEqual([second]);

  await undoMemory(ctx, projectScope(project.id), 4);
  expect((await readMemory(ctx, projectScope(project.id), 'active')).entries.map((entry) => entry.id)).toEqual([first, second]);
});

test('undo remains available after a later provider error', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Undo after provider error' });
  const chat = await createChat(ctx, { projectId: project.id });
  scriptProvider(ctx, [
    { calls: [toolResult('error-after-commit', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Units.', content: 'Use metric units.', evidence: 'Use metric units.' }],
    })] },
    { error: { code: 'server', message: 'Provider failed.', retryable: true } },
  ]);
  const events = await drain(sendMessage(ctx, { chatId: chat.id, text: 'Use metric units.' }));
  expect(events.at(-1)).toMatchObject({ type: 'error', error: { code: 'server' } });
  expect((await readMemory(ctx, projectScope(project.id), 'active')).entries).toHaveLength(1);

  await undoMemory(ctx, projectScope(project.id), 1);
  expect((await readMemory(ctx, projectScope(project.id)))).toEqual({ revision: 2, entries: [] });
});

test('cancellation after a model write keeps the previous undo', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Undo after cancellation' });
  const previous = await changeMemory(ctx, projectScope(project.id), [
    { operation: 'add', context: 'Previous.', content: 'Previous content.' },
  ]);
  const chat = await createChat(ctx, { projectId: project.id });
  const controller = new AbortController();
  let armed = false;
  let abortedAfterWrite = false;
  const originalTransaction = ctx.db.transaction.bind(ctx.db);
  ctx.db.transaction = async (fn) => {
    if (!armed) return originalTransaction(fn);
    armed = false;
    return originalTransaction(async (tx) => fn({
      ...tx,
      async execute(sql, params) {
        const result = await tx.execute(sql, params);
        if (sql.includes('memory_json') && !abortedAfterWrite) {
          abortedAfterWrite = true;
          controller.abort();
        }
        return result;
      },
    }));
  };
  scriptProvider(ctx, [{
    effect: async () => { armed = true; },
    calls: [toolResult('cancel-undo', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Cancelled.', content: 'Cancelled content.', evidence: 'Save the cancelled rule.' }],
    })],
  }, { text: 'Cancelled.' }]);
  const events = await drain(sendMessage(ctx, { chatId: chat.id, text: 'Save the cancelled rule.', signal: controller.signal }));
  expect(abortedAfterWrite).toBe(true);
  expect(events.at(-1)).toMatchObject({ type: 'done', finishReason: 'abort' });
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(1);

  await undoMemory(ctx, projectScope(project.id), previous.revision);
  expect((await readMemory(ctx, projectScope(project.id)))).toEqual({ revision: 2, entries: [] });
});

test('a failed model save does not replace the previous undo', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Undo after failed save' });
  const previous = await changeMemory(ctx, projectScope(project.id), [
    { operation: 'add', context: 'Previous.', content: 'Previous content.' },
  ]);
  const chat = await createChat(ctx, { projectId: project.id });
  await ctx.db.execute(`CREATE TRIGGER fail_write AFTER UPDATE OF memory_json ON projects
    BEGIN SELECT RAISE(FAIL, 'Write failed'); END`);
  const requests = scriptProvider(ctx, [{
    calls: [toolResult('failed-undo', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Failed.', content: 'Failed content.', evidence: 'Save the failed rule.' }],
    })],
  }, { text: 'Not saved.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Save the failed rule.' }));
  expect(JSON.parse(toolMessages(requests[1]!)[0]!.content)).toEqual({ status: 'not_saved' });
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(1);

  await ctx.db.execute('DROP TRIGGER fail_write');
  await undoMemory(ctx, projectScope(project.id), previous.revision);
  expect((await readMemory(ctx, projectScope(project.id)))).toEqual({ revision: 2, entries: [] });
});

test('a failed undo preserves the record for a retry', async () => {
  const ctx = testCtx(await testDb());
  const project = await createProject(ctx, { title: 'Undo retry' });
  const added = await changeMemory(ctx, projectScope(project.id), [
    { operation: 'add', context: 'Kept.', content: 'Kept content.' },
  ]);
  await ctx.db.execute(`CREATE TRIGGER fail_undo AFTER UPDATE OF memory_json ON projects
    BEGIN SELECT RAISE(FAIL, 'Undo write failed'); END`);
  await expect(undoMemory(ctx, projectScope(project.id), added.revision)).rejects.toThrow('Undo write failed');
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(1);
  expect(await undoAvailability(ctx, projectScope(project.id))).toBe(added.revision);

  await ctx.db.execute('DROP TRIGGER fail_undo');
  await undoMemory(ctx, projectScope(project.id), added.revision);
  expect((await readMemory(ctx, projectScope(project.id)))).toEqual({ revision: 2, entries: [] });
});

test('undo is not available to models', async () => {
  const ctx = testCtx(await testDb());
  await expect(changeMemory(ctx, application, bad<MemoryOperation[]>([
    { operation: 'undo', targets: [ulid()] },
  ]))).rejects.toThrow();

  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'No model undo' });
  const added = await changeMemory(ctx, projectScope(project.id), [
    { operation: 'add', context: 'Kept.', content: 'Kept content.' },
  ]);
  const chat = await createChat(ctx, { projectId: project.id });
  const requests = scriptProvider(ctx, [{
    calls: [toolResult('model-undo', 'change_project_memory', {
      operations: [{ operation: 'undo', targets: [added.ids[0]], evidence: 'Undo that rule.' }],
    })],
  }, { text: 'Not undone.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Undo that rule.' }));
  expect(JSON.parse(toolMessages(requests[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(1);

  await undoMemory(ctx, projectScope(project.id), added.revision);
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(2);
});

test('removing a project discards its undo', async () => {
  const ctx = testCtx(await testDb());
  const project = await createProject(ctx, { title: 'Removed' });
  const added = await changeMemory(ctx, projectScope(project.id), [
    { operation: 'add', context: 'Gone.', content: 'Gone content.' },
  ]);
  await deleteProject(ctx, project.id);
  await expect(undoMemory(ctx, projectScope(project.id), added.revision)).rejects.toThrow('No memory undo available');
  expect(await undoAvailability(ctx, projectScope(project.id))).toBeNull();
});
