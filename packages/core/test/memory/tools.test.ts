import { expect, test } from 'bun:test';
import {
  PROJECT_MEMORY_WRITE_PROMPT,
  changeMemory,
  createChat,
  createProject,
  editUserMessage,
  ingestMaterial,
  listMessages,
  moveChat,
  readMemory,
  regenerate,
  readerFor,
  sendMessage,
  setSetting,
  type SendEvent,
  type ToolCall,
} from '../../src/index';
import { MOCK_CAPS } from '../../src/llm/mock';
import type { ChatRequest } from '../../src/llm/types';
import { memoryToolDefinitionFor } from '../../src/memory/writePrompt';
import { testCtx, testDb } from '../helpers';

const application = { scope: 'application' } as const;
const projectScope = (projectId: string) => ({ scope: 'project', projectId }) as const;
const TEST_APPLICATION_PROMPT = 'TEST APPLICATION WRITE PROMPT: Save cross-project preferences.';

type Step =
  | { calls: ToolCall[]; effect?: () => Promise<void> }
  | { text: string; effect?: () => Promise<void> };

function toolResult(id: string, name: string, args: unknown): ToolCall {
  return { id, name, arguments: JSON.stringify(args) };
}

function scriptProvider(ctx: ReturnType<typeof testCtx>, steps: Step[], options?: { contextWindow?: number }) {
  const requests: ChatRequest[] = [];
  let index = 0;
  ctx.provider.capabilities = () => ({ ...MOCK_CAPS, tools: true, ...(options?.contextWindow ? { contextWindow: options.contextWindow } : {}) });
  ctx.provider.chat = async function* (request: ChatRequest) {
    requests.push(request);
    const step = steps[index++] ?? { text: 'Answer' };
    if (step.effect) await step.effect();
    if ('calls' in step) {
      for (const call of step.calls) yield { type: 'tool_call', call };
      yield { type: 'done', finishReason: 'tool_calls' };
    } else {
      yield { type: 'delta', text: step.text };
      yield { type: 'done', finishReason: 'stop' };
    }
  };
  return requests;
}

async function drain(stream: AsyncIterable<SendEvent>): Promise<SendEvent[]> {
  const events: SendEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

async function run(stream: AsyncIterable<SendEvent>) {
  const events = await drain(stream);
  const error = events.find((event): event is Extract<SendEvent, { type: 'error' }> => event.type === 'error');
  if (error) throw new Error(`turn failed: ${error.error.code} ${error.error.message}`);
  const started = events.find((event): event is Extract<SendEvent, { type: 'started' }> => event.type === 'started');
  const done = events.find((event): event is Extract<SendEvent, { type: 'done' }> => event.type === 'done');
  return { events, userId: started?.userMessageId ?? '', assistantId: done?.messageId ?? started?.assistantMessageId ?? '' };
}

function toolMessages(request: ChatRequest) {
  return request.messages.filter((message) => message.role === 'tool');
}

test('the model schema requires evidence and states target cardinality', () => {
  const definition = memoryToolDefinitionFor('project');
  const operations = (definition.parameters as { properties: { operations: { items: { anyOf: Array<Record<string, unknown>> } } } }).properties.operations;
  const byName = new Map(operations.items.anyOf.map((schema) => [((schema.properties as Record<string, { enum: string[] }>).operation!).enum[0]!, schema]));
  expect(byName.get('add')?.required).toEqual(['operation', 'context', 'content', 'evidence']);
  expect(byName.get('update')?.required).toEqual(['operation', 'targets', 'context', 'content', 'evidence']);
  const updateTargets = (byName.get('update')?.properties as Record<string, { minItems?: number; maxItems?: number }>).targets;
  expect(updateTargets).toMatchObject({ minItems: 1, maxItems: 1 });
  const mergeTargets = (byName.get('merge')?.properties as Record<string, { minItems?: number; maxItems?: number }>).targets;
  expect(mergeTargets).toMatchObject({ minItems: 2 });
  expect(byName.get('archive')?.required).toEqual(['operation', 'targets', 'evidence']);
  expect(byName.get('restore')).toBeUndefined();
  expect(byName.get('delete')).toBeUndefined();
});

test('an edit rejects evidence retained from the previous version and accepts only new evidence', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Edit retained evidence' });
  const chat = await createChat(ctx, { projectId: project.id });
  scriptProvider(ctx, [{ text: 'First answer' }]);
  const first = await run(sendMessage(ctx, { chatId: chat.id, text: 'Minimum follow-up is six months. Include adults only.' }));

  const retained = scriptProvider(ctx, [{
    calls: [toolResult('retained', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Minimum follow-up.', content: 'At least six months.', evidence: 'Minimum follow-up is six months.' }],
    })],
  }, { text: 'Not saved.' }]);
  await run(editUserMessage(ctx, { messageId: first.userId, text: 'Minimum follow-up is six months. Include adults only. Use metric units.' }));
  expect(JSON.parse(toolMessages(retained[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });
  expect(await readMemory(ctx, projectScope(project.id))).toEqual({ revision: 0, entries: [] });

  const fresh = scriptProvider(ctx, [{
    calls: [toolResult('fresh', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Distances.', content: 'Use metric units.', evidence: 'Use metric units.' }],
    })],
  }, { text: 'Saved.' }]);
  const edited = await run(editUserMessage(ctx, { messageId: first.userId, text: 'Minimum follow-up is six months. Include adults only. Use metric units.' }));
  expect(JSON.parse(toolMessages(fresh[1]!)[0]!.content)).toMatchObject({ status: 'applied', revision: 1 });
  expect((await readMemory(ctx, projectScope(project.id), 'active')).entries[0]).toMatchObject({ sourceMessageId: edited.userId });
});

test('a move landing at commit transaction entry conflicts and writes nothing', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Race entry' });
  const other = await createProject(ctx, { title: 'Race target' });
  const chat = await createChat(ctx, { projectId: project.id });
  let armed = false;
  const originalTransaction = ctx.db.transaction.bind(ctx.db);
  ctx.db.transaction = async (fn) => {
    if (armed) {
      armed = false;
      await moveChat(ctx, chat.id, other.id);
    }
    return originalTransaction(fn);
  };
  const requests = scriptProvider(ctx, [{
    effect: async () => { armed = true; },
    calls: [toolResult('race-entry', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Race.', content: 'Race content.', evidence: 'Save the race rule.' }],
    })],
  }, { text: 'Moved.' }]);
  const events = await drain(sendMessage(ctx, { chatId: chat.id, text: 'Save the race rule.' }));
  expect(armed).toBe(false);
  expect(requests).toHaveLength(1);
  expect(events.at(-1)).toMatchObject({ type: 'done', finishReason: 'abort' });
  expect(await readMemory(ctx, projectScope(project.id))).toEqual({ revision: 0, entries: [] });
  expect(await readMemory(ctx, projectScope(other.id))).toEqual({ revision: 0, entries: [] });
});

test('cancellation after the write rolls the transaction back', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Cancel rollback' });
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
    calls: [toolResult('cancel-1', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Cancel.', content: 'Cancel content.', evidence: 'Save the cancel rule.' }],
    })],
  }, { text: 'Cancelled.' }]);
  const events = await drain(sendMessage(ctx, { chatId: chat.id, text: 'Save the cancel rule.', signal: controller.signal }));
  expect(abortedAfterWrite).toBe(true);
  expect(events.at(-1)).toMatchObject({ type: 'done', finishReason: 'abort' });
  expect(await readMemory(ctx, projectScope(project.id))).toEqual({ revision: 0, entries: [] });
});

test('a storage failure after the row update rolls back before the model receives not_saved', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Rollback' });
  const chat = await createChat(ctx, { projectId: project.id });
  // SQLite FAIL keeps previous row changes until the caller rolls back.
  await ctx.db.execute(`CREATE TRIGGER fail_write AFTER UPDATE OF memory_json ON projects
    BEGIN SELECT RAISE(FAIL, 'Write failed'); END`);
  const requests = scriptProvider(ctx, [{
    calls: [toolResult('failed', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Units.', content: 'Use metric units.', evidence: 'Use metric units.' }],
    })],
  }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Use metric units.' }));
  expect(JSON.parse(toolMessages(requests[1]!)[0]!.content)).toEqual({ status: 'not_saved' });
  expect(await readMemory(ctx, projectScope(project.id))).toEqual({ revision: 0, entries: [] });
});

test('removing the write prompt stops a forced write while memory still loads', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Prompt removal' });
  await changeMemory(ctx, projectScope(project.id), [{ operation: 'add', context: 'Units.', content: 'Use metric units.' }]);
  const chat = await createChat(ctx, { projectId: project.id });
  const first = scriptProvider(ctx, [{ text: 'Loaded answer' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Units?' }));
  expect(first[0]?.messages.map((message) => message.content).join('\n')).toContain('Use metric units.');

  ctx.projectMemoryWritePrompt = undefined;
  const requests = scriptProvider(ctx, [{
    calls: [toolResult('prompt-removed', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'New.', content: 'New content.', evidence: 'Save the new rule.' }],
    })],
  }, { text: 'Not saved.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Save the new rule.' }));
  expect(requests[0]?.tools).toBeUndefined();
  expect(requests[0]?.messages.map((message) => message.content).join('\n')).toContain('Use metric units.');
  expect(requests[0]?.messages.map((message) => message.content).join('\n')).not.toContain('Decide what to save in the project.');
  expect(JSON.parse(toolMessages(requests[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(1);
});

test('dropped write guidance withholds the tool and preserves loaded entries', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Guidance dropped' });
  await changeMemory(ctx, projectScope(project.id), [{ operation: 'add', context: 'KEEP context.', content: 'KEEP value.' }]);
  const chat = await createChat(ctx, { projectId: project.id });
  const requests = scriptProvider(ctx, [{
    calls: [toolResult('guidance-dropped', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'New.', content: 'New content.', evidence: 'Save the new rule.' }],
    })],
  }, { text: 'Not saved.' }], { contextWindow: 1200 });
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Save the new rule.' }));
  expect(requests[0]?.tools).toBeUndefined();
  const firstText = requests[0]?.messages.map((message) => message.content).join('\n') ?? '';
  expect(firstText).toContain('KEEP value.');
  expect(firstText).not.toContain('Decide what to save in the project.');
  expect(firstText).not.toContain('MEMORY INCOMPLETE');
  expect(JSON.parse(toolMessages(requests[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(1);
});

test('a project batch updates and adds in one call and one revision', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Cohort review' });
  const existing = await changeMemory(ctx, projectScope(project.id), [
    { operation: 'add', context: 'Minimum follow-up for inclusion in the cohort review.', content: 'At least six months.' },
  ]);
  const chat = await createChat(ctx, { projectId: project.id });
  const requests = scriptProvider(ctx, [{
    calls: [toolResult('mem-1', 'change_project_memory', {
      operations: [
        { operation: 'update', targets: [existing.ids[0]], context: 'Minimum follow-up for inclusion in the cohort review.', content: 'At least twelve months.', evidence: 'Our minimum follow-up is now twelve months.' },
        { operation: 'add', context: 'Eligible participants in the cohort review.', content: 'Include adults only.', evidence: 'Include adults only.' },
      ],
    })],
  }, { text: 'Saved.' }]);
  const result = await run(sendMessage(ctx, { chatId: chat.id, text: 'Our minimum follow-up is now twelve months. Include adults only.' }));
  expect(requests[0]?.tools?.map((tool) => tool.name)).toContain('change_project_memory');
  expect(requests[0]?.messages.map((message) => message.content).join('\n')).toContain('Decide what to save in the project.');
  expect(toolMessages(requests[1]!)).toHaveLength(1);
  const toolResultContent = JSON.parse(toolMessages(requests[1]!)[0]!.content) as { status: string; ids: string[]; revision: number };
  expect(toolResultContent).toMatchObject({ status: 'applied', revision: 2 });
  expect(toolResultContent.ids).toHaveLength(2);
  const state = await readMemory(ctx, projectScope(project.id), 'active');
  expect(state.revision).toBe(2);
  expect(state.entries).toHaveLength(2);
  expect(state.entries.find((entry) => entry.id === existing.ids[0])).toMatchObject({ content: 'At least twelve months.' });
  const added = state.entries.find((entry) => entry.content === 'Include adults only.');
  expect(added).toMatchObject({ sourceMessageId: result.userId });
});

test('a test application prompt enables the application tool in a general chat', async () => {
  const ctx = testCtx(await testDb());
  ctx.applicationMemoryWritePrompt = TEST_APPLICATION_PROMPT;
  const chat = await createChat(ctx, {});
  const requests = scriptProvider(ctx, [{
    calls: [toolResult('app-1', 'change_application_memory', {
      operations: [{ operation: 'add', context: 'Distances in examples.', content: 'Use metric units.', evidence: 'Use metric units in all projects.' }],
    })],
  }, { text: 'Saved.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Use metric units in all projects.' }));
  expect(requests[0]?.tools?.map((tool) => tool.name)).toEqual(['change_application_memory']);
  expect(requests[0]?.messages.map((message) => message.content).join('\n')).toContain(TEST_APPLICATION_PROMPT);
  expect(JSON.parse(toolMessages(requests[1]!)[0]!.content)).toMatchObject({ status: 'applied', revision: 1 });
  expect((await readMemory(ctx, application, 'active')).entries).toHaveLength(1);

  const project = await createProject(ctx, { title: 'Later project' });
  const projectChat = await createChat(ctx, { projectId: project.id });
  ctx.applicationMemoryWritePrompt = undefined;
  const later = scriptProvider(ctx, [{
    calls: [toolResult('app-2', 'change_application_memory', {
      operations: [{ operation: 'add', context: 'Language.', content: 'Use English.', evidence: 'Use English everywhere.' }],
    })],
  }]);
  await run(sendMessage(ctx, { chatId: projectChat.id, text: 'Use English everywhere.' }));
  expect(later[0]?.tools).toBeUndefined();
  expect(later[0]?.messages.map((message) => message.content).join('\n')).toContain('Use metric units.');
  expect(JSON.parse(toolMessages(later[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });
  expect((await readMemory(ctx, application)).revision).toBe(1);
});

test('forced application and project calls are rejected when no prompt is set', async () => {
  const ctx = testCtx(await testDb());
  const general = await createChat(ctx, {});
  const generalRequests = scriptProvider(ctx, [{
    calls: [toolResult('forced-app', 'change_application_memory', {
      operations: [{ operation: 'add', context: 'Distances.', content: 'Use metric units.', evidence: 'Use metric units in all projects.' }],
    })],
  }, { text: 'Not saved.' }]);
  await run(sendMessage(ctx, { chatId: general.id, text: 'Use metric units in all projects.' }));
  expect(generalRequests[0]?.tools).toBeUndefined();
  expect(JSON.parse(toolMessages(generalRequests[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });
  expect(await readMemory(ctx, application)).toEqual({ revision: 0, entries: [] });

  const project = await createProject(ctx, { title: 'No prompt' });
  const chat = await createChat(ctx, { projectId: project.id });
  const requests = scriptProvider(ctx, [{
    calls: [toolResult('forced-project', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Context.', content: 'Content.', evidence: 'Save this decision.' }],
    })],
  }, { text: 'Not saved.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Save this decision.' }));
  expect(requests[0]?.tools).toBeUndefined();
  expect(JSON.parse(toolMessages(requests[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });
  expect(await readMemory(ctx, projectScope(project.id))).toEqual({ revision: 0, entries: [] });
});

test('regeneration offers no memory tool and a forced call writes nothing', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Regenerate' });
  const chat = await createChat(ctx, { projectId: project.id });
  scriptProvider(ctx, [{ text: 'First answer' }]);
  const first = await run(sendMessage(ctx, { chatId: chat.id, text: 'Our minimum follow-up is twelve months.' }));
  const requests = scriptProvider(ctx, [{
    calls: [toolResult('regen-1', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Minimum follow-up.', content: 'At least twelve months.', evidence: 'Our minimum follow-up is twelve months.' }],
    })],
  }, { text: 'Regenerated answer' }]);
  await run(regenerate(ctx, { messageId: first.assistantId }));
  expect(requests[0]?.tools).toBeUndefined();
  expect(requests[0]?.messages.map((message) => message.content).join('\n')).not.toContain('Decide what to save in the project.');
  expect(JSON.parse(toolMessages(requests[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });
  expect(await readMemory(ctx, projectScope(project.id))).toEqual({ revision: 0, entries: [] });
});

test('an edit rejects evidence from the previous version and accepts new evidence', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Edit evidence' });
  const chat = await createChat(ctx, { projectId: project.id });
  scriptProvider(ctx, [{ text: 'First answer' }]);
  const first = await run(sendMessage(ctx, { chatId: chat.id, text: 'Minimum follow-up is six months.' }));

  const oldRequests = scriptProvider(ctx, [{
    calls: [toolResult('old-evidence', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Minimum follow-up.', content: 'At least six months.', evidence: 'Minimum follow-up is six months.' }],
    })],
  }, { text: 'Not saved.' }]);
  await run(editUserMessage(ctx, { messageId: first.userId, text: 'Minimum follow-up is twelve months.' }));
  expect(JSON.parse(toolMessages(oldRequests[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });
  expect(await readMemory(ctx, projectScope(project.id))).toEqual({ revision: 0, entries: [] });

  const newRequests = scriptProvider(ctx, [{
    calls: [toolResult('new-evidence', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Minimum follow-up.', content: 'At least twelve months.', evidence: 'Minimum follow-up is twelve months.' }],
    })],
  }, { text: 'Saved.' }]);
  const edited = await run(editUserMessage(ctx, { messageId: first.userId, text: 'Minimum follow-up is twelve months.' }));
  expect(JSON.parse(toolMessages(newRequests[1]!)[0]!.content)).toMatchObject({ status: 'applied', revision: 1 });
  expect((await readMemory(ctx, projectScope(project.id), 'active')).entries[0]).toMatchObject({ sourceMessageId: edited.userId });
});

test('evidence outside the current user message, cross-scope targets, and forbidden fields reject', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Evidence' });
  const appEntry = await changeMemory(ctx, application, [{ operation: 'add', context: 'App.', content: 'App content.' }]);
  await changeMemory(ctx, projectScope(project.id), [{ operation: 'add', context: 'Project.', content: 'Project content.' }]);
  const chat = await createChat(ctx, { projectId: project.id });

  const badEvidence = scriptProvider(ctx, [{
    calls: [toolResult('bad-evidence', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Rule.', content: 'Every project.', evidence: 'Remember this rule for every project.' }],
    })],
  }, { text: 'Not saved.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Does this study qualify?' }));
  expect(JSON.parse(toolMessages(badEvidence[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });

  const crossScope = scriptProvider(ctx, [{
    calls: [toolResult('cross-scope', 'change_project_memory', {
      operations: [{ operation: 'update', targets: [appEntry.ids[0]], context: 'Wrong.', content: 'Wrong content.', evidence: 'Change that rule.' }],
    })],
  }, { text: 'Not saved.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Change that rule.' }));
  expect(JSON.parse(toolMessages(crossScope[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });

  const extraFields = scriptProvider(ctx, [{
    calls: [toolResult('extra-fields', 'change_project_memory', {
      scope: 'project', projectId: project.id,
      operations: [{ operation: 'add', context: 'Rule.', content: 'Content.', evidence: 'Save this rule.' }],
    })],
  }, { text: 'Not saved.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Save this rule.' }));
  expect(JSON.parse(toolMessages(extraFields[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });

  const forbidden = scriptProvider(ctx, [{
    calls: [toolResult('forbidden', 'change_project_memory', {
      operations: [{ operation: 'delete', targets: [appEntry.ids[0]], confirmed: true, evidence: 'Delete it.' }],
    })],
  }, { text: 'Not saved.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Delete it.' }));
  expect(JSON.parse(toolMessages(forbidden[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });

  expect((await readMemory(ctx, application)).revision).toBe(1);
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(1);
});

test('multiple memory calls in one response and a second call in a later round reject', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Multiple' });
  const chat = await createChat(ctx, { projectId: project.id });
  const multi = scriptProvider(ctx, [{
    calls: [
      toolResult('multi-1', 'change_project_memory', { operations: [{ operation: 'add', context: 'One.', content: 'One content.', evidence: 'Save one.' }] }),
      toolResult('multi-2', 'change_project_memory', { operations: [{ operation: 'add', context: 'Two.', content: 'Two content.', evidence: 'Save two.' }] }),
    ],
  }, { text: 'Not saved.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Save one. Save two.' }));
  expect(toolMessages(multi[1]!).map((message) => JSON.parse(message.content))).toEqual([
    { status: 'invalid_call' }, { status: 'invalid_call' },
  ]);
  expect(await readMemory(ctx, projectScope(project.id))).toEqual({ revision: 0, entries: [] });

  const second = scriptProvider(ctx, [
    { calls: [toolResult('first-call', 'change_project_memory', { operations: [{ operation: 'add', context: 'First.', content: 'First content.', evidence: 'Save the first rule.' }] })] },
    { calls: [toolResult('second-call', 'change_project_memory', { operations: [{ operation: 'add', context: 'Second.', content: 'Second content.', evidence: 'Save the second rule.' }] })] },
    { text: 'Done.' },
  ]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Save the first rule. Save the second rule.' }));
  expect(JSON.parse(toolMessages(second[1]!)[0]!.content)).toMatchObject({ status: 'applied', revision: 1 });
  expect(JSON.parse(toolMessages(second[2]!).at(-1)!.content)).toEqual({ status: 'invalid_call' });
  expect((await readMemory(ctx, projectScope(project.id), 'active')).entries).toHaveLength(1);
});

test('a stale revision returns conflict and a move during the turn writes nothing', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Stale revision' });
  const existing = await changeMemory(ctx, projectScope(project.id), [
    { operation: 'add', context: 'Minimum follow-up.', content: 'At least six months.' },
  ]);
  const chat = await createChat(ctx, { projectId: project.id });
  const requests = scriptProvider(ctx, [{
    effect: async () => {
      await changeMemory(ctx, projectScope(project.id), [
        { operation: 'update', targets: [existing.ids[0]!], context: 'Minimum follow-up.', content: 'At least nine months.' },
      ]);
    },
    calls: [toolResult('stale-revision', 'change_project_memory', {
      operations: [{ operation: 'update', targets: [existing.ids[0]], context: 'Minimum follow-up.', content: 'At least twelve months.', evidence: 'Our minimum follow-up is now twelve months.' }],
    })],
  }, { text: 'Data changed.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Our minimum follow-up is now twelve months.' }));
  expect(JSON.parse(toolMessages(requests[1]!)[0]!.content)).toEqual({ status: 'conflict' });
  expect((await readMemory(ctx, projectScope(project.id), 'active')).entries[0]).toMatchObject({ content: 'At least nine months.' });
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(2);

  const other = await createProject(ctx, { title: 'Moved to' });
  const movedChat = await createChat(ctx, { projectId: project.id });
  const moveRequests = scriptProvider(ctx, [{
    effect: async () => { await moveChat(ctx, movedChat.id, other.id); },
    calls: [toolResult('stale-scope', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Moved.', content: 'Moved content.', evidence: 'Save the moved rule.' }],
    })],
  }, { text: 'Moved.' }]);
  const events = await drain(sendMessage(ctx, { chatId: movedChat.id, text: 'Save the moved rule.' }));
  expect(events.at(-1)).toMatchObject({ type: 'done', finishReason: 'abort' });
  // The move guard stops the next provider round, so the conflict result is
  // not sent to the model. The commit check is proven by zero writes.
  expect(moveRequests).toHaveLength(1);
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(2);
  expect((await readMemory(ctx, projectScope(other.id))).entries).toEqual([]);
});

test('an incomplete scope withholds the tool and a forced call writes nothing', async () => {
  const ctx = testCtx(await testDb());
  ctx.applicationMemoryWritePrompt = TEST_APPLICATION_PROMPT;
  const project = await createProject(ctx, { title: 'Incomplete' });
  for (let i = 1; i <= 3; i++) {
    await changeMemory(ctx, application, [{ operation: 'add', context: `APP${i} context ` + 'a'.repeat(300), content: `APP${i} value ` + 'b'.repeat(900) }]);
  }
  await changeMemory(ctx, projectScope(project.id), [{ operation: 'add', context: 'PROJ context.', content: 'PROJ value.' }]);
  const chat = await createChat(ctx, { projectId: project.id });
  const requests = scriptProvider(ctx, [{
    calls: [toolResult('incomplete', 'change_application_memory', {
      operations: [{ operation: 'add', context: 'New.', content: 'New content.', evidence: 'Save the new rule.' }],
    })],
  }, { text: 'Not saved.' }], { contextWindow: 1200 });
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Save the new rule.' }));
  expect(requests[0]?.tools?.map((tool) => tool.name) ?? []).not.toContain('change_application_memory');
  expect(requests[0]?.messages.map((message) => message.content).join('\n')).not.toContain(TEST_APPLICATION_PROMPT);
  expect(requests[0]?.messages.map((message) => message.content).join('\n')).toContain('PROJ value.');
  expect(JSON.parse(toolMessages(requests[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });
  expect((await readMemory(ctx, application)).revision).toBe(3);
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(1);
});

test('the project tool is absent in a general chat and the application tool works in a project chat', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const general = await createChat(ctx, {});
  const generalRequests = scriptProvider(ctx, [{
    calls: [toolResult('general-project', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Context.', content: 'Content.', evidence: 'Save this decision.' }],
    })],
  }, { text: 'Not saved.' }]);
  await run(sendMessage(ctx, { chatId: general.id, text: 'Save this decision.' }));
  expect(generalRequests[0]?.tools).toBeUndefined();
  expect(JSON.parse(toolMessages(generalRequests[1]!)[0]!.content)).toEqual({ status: 'invalid_call' });

  ctx.projectMemoryWritePrompt = undefined;
  ctx.applicationMemoryWritePrompt = TEST_APPLICATION_PROMPT;
  const project = await createProject(ctx, { title: 'App in project' });
  const chat = await createChat(ctx, { projectId: project.id });
  const requests = scriptProvider(ctx, [{
    calls: [toolResult('app-in-project', 'change_application_memory', {
      operations: [{ operation: 'add', context: 'Distances.', content: 'Use metric units.', evidence: 'Use metric units everywhere.' }],
    })],
  }, { text: 'Saved.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Use metric units everywhere.' }));
  expect(requests[0]?.tools?.map((tool) => tool.name)).toEqual(['change_application_memory']);
  expect((await readMemory(ctx, application)).revision).toBe(1);
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(0);
});

test('a duplicate add reports unchanged without a revision change', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Duplicate' });
  const existing = await changeMemory(ctx, projectScope(project.id), [
    { operation: 'add', context: 'Distances.', content: 'Use metric units.' },
  ]);
  const chat = await createChat(ctx, { projectId: project.id });
  const requests = scriptProvider(ctx, [{
    calls: [toolResult('duplicate', 'change_project_memory', {
      operations: [{ operation: 'add', context: 'Distances.', content: 'Use metric units.', evidence: 'Use metric units.' }],
    })],
  }, { text: 'Already saved.' }]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Use metric units.' }));
  expect(JSON.parse(toolMessages(requests[1]!)[0]!.content)).toEqual({ status: 'unchanged', ids: [existing.ids[0]], revision: 1 });
});

test('a model without tool support loads memory and offers no tool', async () => {
  const ctx = testCtx(await testDb());
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'No tools' });
  await changeMemory(ctx, projectScope(project.id), [{ operation: 'add', context: 'Loaded.', content: 'Loaded content.' }]);
  const chat = await createChat(ctx, { projectId: project.id });
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Loaded?' }));
  expect(ctx.provider.calls.at(-1)?.tools).toBeUndefined();
  expect(ctx.provider.calls.at(-1)?.messages.map((message) => message.content).join('\n')).toContain('Loaded content.');
  expect((await readMemory(ctx, projectScope(project.id))).revision).toBe(1);
});

test('a memory call can run in the same response as a web search', async () => {
  const ctx = testCtx(await testDb(), { tools: true });
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Web and memory' });
  const chat = await createChat(ctx, { projectId: project.id });
  const queries: string[] = [];
  ctx.webSearch = { async search(query: string) {
    queries.push(query);
    return { results: [{ title: 'Docs', url: 'https://example.com/docs', snippet: 'Current docs' }] };
  } };
  await setSetting(ctx.db, 'search.enabled', true);
  const requests = scriptProvider(ctx, [
    { calls: [
      toolResult('web-1', 'web_search', { query: 'latest docs' }),
      toolResult('mem-1', 'change_project_memory', { operations: [{ operation: 'add', context: 'Web decision.', content: 'Check current docs.', evidence: 'Check the current docs.' }] }),
    ] },
    { text: 'Answer with source.' },
  ]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Check the current docs.' }));
  expect(requests[0]?.tools?.map((tool) => tool.name)).toEqual(['web_search', 'change_project_memory']);
  expect(queries).toEqual(['latest docs']);
  const results = toolMessages(requests[1]!);
  expect(JSON.parse(results[0]!.content)).toMatchObject({ results: [{ url: 'https://example.com/docs' }] });
  expect(JSON.parse(results[1]!.content)).toMatchObject({ status: 'applied' });
  const answer = (await listMessages(ctx.db, chat.mainThreadId!)).at(-1)!;
  expect(answer.metadata.webSources).toEqual([{ title: 'Docs', url: 'https://example.com/docs', snippet: 'Current docs' }]);
});

test('a memory call can run in a book chat alongside a book search', async () => {
  const ctx = testCtx(await testDb(), { tools: true });
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  const project = await createProject(ctx, { title: 'Book and memory' });
  const { id: materialId } = await ingestMaterial(ctx, {
    projectId: project.id,
    source: { kind: 'file', name: 'cohort.md', bytes: new TextEncoder().encode('A cohort of volunteers completed the study.') },
  });
  const chat = await readerFor(ctx, project.id, materialId).startChat();
  const requests = scriptProvider(ctx, [
    { calls: [
      toolResult('book-1', 'search_document', { query: 'cohort', mode: 'keyword' }),
      toolResult('mem-1', 'change_project_memory', { operations: [{ operation: 'add', context: 'Cohort.', content: 'Use the cohort study.', evidence: 'Use the cohort study.' }] }),
    ] },
    { text: 'Book answer.' },
  ]);
  await run(sendMessage(ctx, { chatId: chat.id, text: 'Use the cohort study.' }));
  expect(requests[0]?.tools?.map((tool) => tool.name)).toEqual(['read_pages', 'search_document', 'change_project_memory']);
  const results = toolMessages(requests[1]!);
  expect(results[0]!.content).toContain('cohort of volunteers');
  expect(JSON.parse(results[1]!.content)).toMatchObject({ status: 'applied' });
  expect((await readMemory(ctx, projectScope(project.id), 'active')).entries).toHaveLength(1);
});
