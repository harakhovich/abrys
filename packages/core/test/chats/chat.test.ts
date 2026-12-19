import { suggestChatTitle } from '../../src/chats/chatTitle';
import { expect, test } from 'bun:test';
import {
  activateVersion,
  createChat,
  createProject,
  deleteProject,
  editUserMessage,
  getChat,
  updateChat,
  lastAssistantMessageId,
  messageVersions,
  regenerate,
  sendMessage,
} from '../../src/chats/chatService';
import { insertBlob, insertMaterial } from '../../src/db/repos/materialsRepo';
import { getMessage } from '../../src/db/repos/messagesRepo';
import { testCtx, testDb } from '../helpers';

test('send stores the reply, usage, and a context snapshot', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, { title: 'Demo' });
  let assistant = '';
  for await (const ev of sendMessage(ctx, { chatId: chat.id, text: 'What is a group?' })) {
    if (ev.type === 'done') assistant = ev.messageId;
  }
  const message = await getMessage(ctx.db, assistant);
  expect(message?.status).toBe('complete');
  expect(message?.content.startsWith('Echo:')).toBe(true);
  expect(message?.promptTokens).toBe(12);
  const snap = await ctx.db.select<{ message_id: string }>('SELECT message_id FROM context_snapshots');
  expect(snap).toHaveLength(1);
  expect(ctx.provider.calls.length).toBeGreaterThan(0);
});

test('abort keeps partial text with status stopped', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, {});
  const ctrl = new AbortController();
  let assistant = '';
  for await (const ev of sendMessage(ctx, { chatId: chat.id, text: '[[slow]] one two three four', signal: ctrl.signal })) {
    if (ev.type === 'started') assistant = ev.assistantMessageId;
    if (ev.type === 'delta') ctrl.abort();
  }
  const message = await getMessage(ctx.db, assistant);
  expect(message?.status).toBe('stopped');
  expect(message?.content.length).toBeGreaterThan(0);
  expect(message?.content.includes('four')).toBe(false);
});

test('regenerate creates a second version and edit starts a new branch', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, {});
  let userId = '';
  let assistantId = '';
  for await (const ev of sendMessage(ctx, { chatId: chat.id, text: 'First' })) {
    if (ev.type === 'started') userId = ev.userMessageId;
    if (ev.type === 'done') assistantId = ev.messageId;
  }
  let second = '';
  for await (const ev of regenerate(ctx, { messageId: assistantId })) {
    if (ev.type === 'done') second = ev.messageId;
  }
  const versions = await messageVersions(ctx, assistantId);
  expect(versions).toHaveLength(2);
  await activateVersion(ctx, second);
  const active = await getMessage(ctx.db, second);
  expect(active?.isActiveVersion).toBe(true);
  const old = await getMessage(ctx.db, assistantId);
  expect(old?.isActiveVersion).toBe(false);

  let edited = '';
  for await (const ev of editUserMessage(ctx, { messageId: userId, text: 'Edited question' })) {
    if (ev.type === 'started') edited = ev.userMessageId;
  }
  const editedMessage = await getMessage(ctx.db, edited);
  expect(editedMessage?.editOf).toBe(userId);
  expect(editedMessage?.content).toBe('Edited question');
  const originalUser = await getMessage(ctx.db, userId);
  expect(originalUser?.isActiveVersion).toBe(false);
});

test('deleting a project removes unused blobs and keeps shared ones', async () => {
  const ctx = testCtx(await testDb());
  const project = await createProject(ctx, { title: 'Algebra' });
  const other = await createProject(ctx, { title: 'Other' });
  const now = ctx.now().toISOString();
  await insertBlob(ctx.db, { sha256: 'aaa', size: 1, mime: 'text/plain', relPath: 'blobs/aa/aa', now });
  await insertBlob(ctx.db, { sha256: 'bbb', size: 1, mime: 'text/plain', relPath: 'blobs/bb/bb', now });
  await ctx.files.write('aaa', new Uint8Array([1]));
  await ctx.files.write('bbb', new Uint8Array([2]));
  await insertMaterial(ctx.db, { id: 'm1', projectId: project.id, kind: 'text', title: 'a', status: 'ready', blobSha256: 'aaa', now });
  await insertMaterial(ctx.db, { id: 'm2', projectId: other.id, kind: 'text', title: 'b', status: 'ready', blobSha256: 'bbb', now });
  await deleteProject(ctx, project.id);
  expect(await ctx.files.exists('aaa')).toBe(false);
  expect(await ctx.files.exists('bbb')).toBe(true);
  const chats = await ctx.db.select<{ n: number }>('SELECT COUNT(*) AS n FROM chats WHERE project_id = $1', [project.id]);
  expect(chats[0]?.n).toBe(0);
});

test('startup turns leftover streaming rows into stopped', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, {});
  const thread = chat.mainThreadId!;
  await ctx.db.execute(
    `INSERT INTO messages (id, thread_id, role, content, status, created_at) VALUES ('s',$1,'assistant','partial','streaming',$2)`,
    [thread, ctx.now().toISOString()],
  );
  const { recoverStreaming } = await import('../../src/chats/chatService');
  expect(await recoverStreaming(ctx.db)).toBe(1);
  const row = await getMessage(ctx.db, 's');
  expect(row?.status).toBe('stopped');
  expect(await lastAssistantMessageId(ctx, chat.id)).toBe('s');
});

test('the first completed exchange can get a topical title without overwriting a manual rename', async () => {
  const ctx = testCtx(await testDb());
  const chat = await createChat(ctx, {});
  const question = 'Can you help me figure out why people use substitution in this particular integral?';
  for await (const event of sendMessage(ctx, { chatId: chat.id, text: question })) {
    expect(event.type).not.toBe('error');
  }
  expect((await getChat(ctx.db, chat.id))?.title).toBe(question.slice(0, 48));
  const result = 'Why substitution simplifies integration';
  const ask = ctx.provider.chat.bind(ctx.provider);
  ctx.provider.chat = async function* (request) {
    if (request.metadata?.task !== 'title') {
      yield* ask(request);
      return;
    }
    const turn = JSON.parse(request.messages.at(-1)!.content);
    expect(turn.question).toBe(question);
    expect(turn.answer).toContain(question);
    yield { type: 'delta', text: result };
    yield { type: 'done', finishReason: 'stop' };
  };
  expect(await suggestChatTitle(ctx, chat.id)).toBe(true);
  expect((await getChat(ctx.db, chat.id))?.title).toBe(result);
  expect(await suggestChatTitle(ctx, chat.id)).toBe(false);

  await updateChat(ctx.db, chat.id, { title: question.slice(0, 48), titleSource: 'auto', now: ctx.now().toISOString() });
  const titleProvider = ctx.provider.chat.bind(ctx.provider);
  ctx.provider.chat = async function* (request) {
    await updateChat(ctx.db, chat.id, { title: 'My title', titleSource: 'user', now: ctx.now().toISOString() });
    yield* titleProvider(request);
  };
  expect(await suggestChatTitle(ctx, chat.id)).toBe(false);
  expect((await getChat(ctx.db, chat.id))?.title).toBe('My title');
});
