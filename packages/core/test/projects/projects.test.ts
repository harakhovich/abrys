import { expect, test } from 'bun:test';
import { activeMessages, createChat, createProject, getChat, moveChat, sendMessage, updateChat } from '../../src/chats/chatService';
import { buildTurnContext } from '../../src/context/buildTurn';
import { MOCK_CAPS } from '../../src/llm/mock';
import { testCtx, testDb } from '../helpers';
import { confirmMemory, extractMemory } from '../../src/projects/memory';

test('projects require only a nonblank title', async () => {
  const ctx = testCtx(await testDb());
  await expect(createProject(ctx, { title: '   ' })).rejects.toThrow('title');
  const project = await createProject(ctx, { title: '  Algebra  ' });
  expect(project.title).toBe('Algebra');
  expect(project.icon).toBe('');
  expect(project.instructions).toBe('');
});

test('moving a chat preserves messages and its explicit model while changing project context', async () => {
  const ctx = testCtx(await testDb());
  const first = await createProject(ctx, { title: 'First' });
  const second = await createProject(ctx, { title: 'Second' });
  for (const [projectId, marker] of [[first.id, 'FIRST PROJECT MEMORY'], [second.id, 'SECOND PROJECT MEMORY']]) {
    const [memory] = await extractMemory(ctx, { projectId: projectId!, transcript: `Remember that ${marker}.` });
    await confirmMemory(ctx, memory!.id);
  }
  const chat = await createChat(ctx, { projectId: first.id });
  const override = JSON.stringify({ ref: { providerId: 'mock', modelId: 'mock-chat' } });
  await updateChat(ctx.db, chat.id, { modelOverride: override, now: ctx.now().toISOString() });
  for await (const event of sendMessage(ctx, { chatId: chat.id, text: 'Explain a group.' })) {
    if (event.type === 'error') throw new Error(event.error.message);
  }
  expect(ctx.provider.calls.at(-1)?.messages.map((message) => message.content).join('\n')).toContain('FIRST PROJECT MEMORY');
  const before = await activeMessages(ctx, chat.mainThreadId!);
  const moved = await moveChat(ctx, chat.id, second.id);
  expect(moved.projectId).toBe(second.id);
  expect(moved.modelOverride).toBe(override);
  expect(await activeMessages(ctx, chat.mainThreadId!)).toEqual(before);
  const assembled = await buildTurnContext(ctx, { threadId: chat.mainThreadId!, userText: 'Continue.', caps: MOCK_CAPS, maxOutputTokens: 200, pathStartId: before.at(-1)!.id });
  expect(assembled.messages.map((message) => message.content).join('\n')).toContain('SECOND PROJECT MEMORY');
  expect(assembled.messages.map((message) => message.content).join('\n')).not.toContain('FIRST PROJECT MEMORY');
  await expect(moveChat(ctx, chat.id, 'missing-project')).rejects.toThrow('project not found');
  expect((await getChat(ctx.db, chat.id))?.projectId).toBe(second.id);
  await moveChat(ctx, chat.id, null);
  expect((await getChat(ctx.db, chat.id))?.projectId).toBeNull();
  expect(await activeMessages(ctx, chat.mainThreadId!)).toEqual(before);
});
