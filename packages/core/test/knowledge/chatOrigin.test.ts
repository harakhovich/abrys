import { expect, test } from 'bun:test';
import {
  createChat,
  createProject,
  deleteChat,
  getChat,
  getKnowledgeChatOrigin,
  listMessages,
  moveChat,
  startKnowledgeDiscussion,
  type KnowledgeCard,
  type KnowledgeConnection,
  type KnowledgeSourceRef,
} from '../../src';
import type { CoreCtx } from '../../src/ctx';
import type { SqlDriver, SqlValue } from '../../src/db/sqlDriver';
import { createChat as createChatRepo } from '../../src/db/repos/chatsRepo';
import { insertMessage } from '../../src/db/repos/messagesRepo';
import {
  decodeStoredKnowledgeChatOrigin,
  encodeKnowledgeChatOrigin,
} from '../../src/knowledge/chatOrigin';
import { listChatKnowledgeSources } from '../../src/knowledge/sources';
import {
  deleteKnowledgeCard,
  writeKnowledgeCard,
  writeKnowledgeConnection,
} from '../../src/knowledge/storage';
import { testCtx, testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';

type Setup = {
  db: SqlDriver;
  ctx: CoreCtx;
  projectId: string;
  foreignProjectId: string;
  ref: KnowledgeSourceRef;
  answerRef: KnowledgeSourceRef;
  passageRef: KnowledgeSourceRef;
};

async function refFor(db: SqlDriver, projectId: string, messageId: string): Promise<KnowledgeSourceRef> {
  const sources = await listChatKnowledgeSources(db, projectId);
  const found = sources.find((source) => source.ref.kind === 'message' && source.ref.messageId === messageId);
  if (!found) throw new Error(`No source for ${messageId}.`);
  return found.ref;
}

async function setup(): Promise<Setup> {
  const db = await testDb();
  const ctx = testCtx(db);
  const project = await createProject(ctx, { title: 'Origin' });
  const foreign = await createProject(ctx, { title: 'Foreign' });
  const chat = await createChatRepo(db, { projectId: project.id, title: 'Chat', now: NOW });
  if (!chat.mainThreadId) throw new Error('Chat has no main thread.');
  await insertMessage(db, { id: 'seed', threadId: chat.mainThreadId, parentId: null, role: 'user', content: 'Seed discussion text.', now: NOW });
  await insertMessage(db, { id: 'seed-a', threadId: chat.mainThreadId, parentId: 'seed', role: 'assistant', content: 'Seed answer text.', now: NOW });
  return {
    db,
    ctx,
    projectId: project.id,
    foreignProjectId: foreign.id,
    ref: await refFor(db, project.id, 'seed'),
    answerRef: await refFor(db, project.id, 'seed-a'),
    passageRef: { kind: 'passage', materialId: 'material-1', version: 'v1', page: 1, span: { start: 0, end: 3 } },
  };
}

function visibleCard(id: string, ref: KnowledgeSourceRef): KnowledgeCard {
  return {
    id,
    parentId: null,
    title: `Card ${id}`,
    description: `Description ${id}.`,
    aliases: [],
    discussions: [{ summary: 'Discussion.', sources: [ref] }],
    revision: 1,
  };
}

async function writeCard(db: SqlDriver, projectId: string, card: KnowledgeCard): Promise<void> {
  await db.transaction(async (tx) => {
    await writeKnowledgeCard(tx, projectId, card);
  });
}

async function writeConnection(
  db: SqlDriver,
  projectId: string,
  connection: KnowledgeConnection,
): Promise<void> {
  await db.transaction(async (tx) => {
    await writeKnowledgeConnection(tx, projectId, connection);
  });
}

async function rawOrigin(db: SqlDriver, chatId: string): Promise<string | null> {
  const rows = await db.select<{ knowledge_origin_json: string | null }>(
    'SELECT knowledge_origin_json FROM chats WHERE id = $1',
    [chatId],
  );
  return rows[0]?.knowledge_origin_json ?? null;
}

async function chatCount(db: SqlDriver): Promise<number> {
  const rows = await db.select<{ n: number }>('SELECT count(*) AS n FROM chats');
  return rows[0]?.n ?? 0;
}

function failOriginWrites(db: SqlDriver): SqlDriver {
  const wrapped: SqlDriver = {
    async execute(sql: string, params: SqlValue[] = []): Promise<{ rowsAffected: number; lastInsertId?: number }> {
      if (sql.includes('knowledge_origin_json')) throw new Error('origin write failed');
      return db.execute(sql, params);
    },
    async select<T>(sql: string, params?: SqlValue[]): Promise<T[]> {
      return db.select<T>(sql, params);
    },
    async transaction<R>(fn: (tx: SqlDriver) => Promise<R>): Promise<R> {
      return db.transaction(async (tx) => fn(failOriginWrites(tx)));
    },
  };
  return wrapped;
}

test('startKnowledgeDiscussion creates an ordinary chat and thread with a durable card origin', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, visibleCard('card-1', s.ref));

  const result = await startKnowledgeDiscussion(s.ctx, {
    projectId: s.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
    title: 'Discuss the card',
  });

  expect(result.chatId.length).toBeGreaterThan(0);
  expect(result.mainThreadId.length).toBeGreaterThan(0);
  const chat = await getChat(s.db, result.chatId);
  expect(chat?.projectId).toBe(s.projectId);
  expect(chat?.title).toBe('Discuss the card');
  expect(chat?.mainThreadId).toBeUndefined();
  expect(await s.db.select<{ kind: string; chat_id: string }>(
    'SELECT kind, chat_id FROM threads WHERE id = $1',
    [result.mainThreadId],
  )).toEqual([{ kind: 'main', chat_id: result.chatId }]);
  expect(await rawOrigin(s.db, result.chatId)).toBe('{"schemaVersion":1,"kind":"card","cardId":"card-1"}');
  expect(await getKnowledgeChatOrigin(s.db, result.chatId)).toEqual({
    status: 'available',
    origin: { kind: 'card', cardId: 'card-1' },
  });
});

test('startKnowledgeDiscussion stores a durable connection origin', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, visibleCard('from-card', s.ref));
  await writeCard(s.db, s.projectId, visibleCard('to-card', s.ref));
  await writeConnection(s.db, s.projectId, {
    id: 'link-1',
    fromId: 'from-card',
    toId: 'to-card',
    directed: true,
    label: 'relates',
    explanation: 'The cards relate.',
    origin: 'discussion',
    fromSources: [s.ref],
    toSources: [s.answerRef],
    revision: 1,
  });

  const result = await startKnowledgeDiscussion(s.ctx, {
    projectId: s.projectId,
    origin: { kind: 'connection', connectionId: 'link-1' },
  });

  expect(await rawOrigin(s.db, result.chatId)).toBe(
    '{"schemaVersion":1,"kind":"connection","connectionId":"link-1"}',
  );
  expect(await getKnowledgeChatOrigin(s.db, result.chatId)).toEqual({
    status: 'available',
    origin: { kind: 'connection', connectionId: 'link-1' },
  });
});

test('startKnowledgeDiscussion rejects missing, invalid, and foreign origins without creating a chat', async () => {
  const s = await setup();
  await writeCard(s.db, s.foreignProjectId, visibleCard('foreign-card', s.ref));
  const before = await chatCount(s.db);

  await expect(startKnowledgeDiscussion(s.ctx, {
    projectId: s.projectId,
    origin: { kind: 'card', cardId: 'missing' },
  })).rejects.toThrow('origin is unavailable');
  await expect(startKnowledgeDiscussion(s.ctx, {
    projectId: s.projectId,
    origin: { kind: 'card', cardId: 'foreign-card' },
  })).rejects.toThrow('origin is unavailable');
  await expect(startKnowledgeDiscussion(s.ctx, {
    projectId: s.projectId,
    origin: { kind: 'card', cardId: '' },
  })).rejects.toThrow('origin is invalid');

  expect(await chatCount(s.db)).toBe(before);
});

test('startKnowledgeDiscussion rejects hidden cards and suppressed connections', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, visibleCard('from-card', s.ref));
  await writeCard(s.db, s.projectId, visibleCard('to-card', s.ref));
  await writeCard(s.db, s.projectId, {
    ...visibleCard('hidden-card', s.ref),
    discussions: [{ summary: 'Hidden discussion.', sources: [s.passageRef] }],
  });
  await writeConnection(s.db, s.projectId, {
    id: 'suppressed-link',
    fromId: 'from-card',
    toId: 'to-card',
    directed: true,
    label: 'relates',
    explanation: 'The cards relate.',
    origin: 'discussion',
    fromSources: [s.passageRef],
    toSources: [s.answerRef],
    revision: 1,
  });
  const before = await chatCount(s.db);

  await expect(startKnowledgeDiscussion(s.ctx, {
    projectId: s.projectId,
    origin: { kind: 'card', cardId: 'hidden-card' },
  })).rejects.toThrow('origin is unavailable');
  await expect(startKnowledgeDiscussion(s.ctx, {
    projectId: s.projectId,
    origin: { kind: 'connection', connectionId: 'suppressed-link' },
  })).rejects.toThrow('origin is unavailable');

  expect(await chatCount(s.db)).toBe(before);
});

test('a failed origin write rolls back the chat and thread', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, visibleCard('card-1', s.ref));
  const failingCtx: CoreCtx = { ...s.ctx, db: failOriginWrites(s.db) };

  await expect(startKnowledgeDiscussion(failingCtx, {
    projectId: s.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  })).rejects.toThrow('origin write failed');

  expect(await chatCount(s.db)).toBe(1);
  expect(await s.db.select<{ n: number }>('SELECT count(*) AS n FROM threads')).toEqual([{ n: 1 }]);
  expect(await rawOrigin(s.db, 'missing')).toBeNull();
});

test('ordinary chats have no origin', async () => {
  const s = await setup();
  const chat = await createChat(s.ctx, { projectId: s.projectId, title: 'Ordinary' });

  expect(await rawOrigin(s.db, chat.id)).toBeNull();
  expect(await getKnowledgeChatOrigin(s.db, chat.id)).toEqual({ status: 'none' });
});

test('origin reads return unavailable for corrupt, foreign, and inaccessible targets', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, visibleCard('card-1', s.ref));
  await writeCard(s.db, s.projectId, visibleCard('card-2', s.ref));
  const first = await startKnowledgeDiscussion(s.ctx, {
    projectId: s.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  });
  const second = await startKnowledgeDiscussion(s.ctx, {
    projectId: s.projectId,
    origin: { kind: 'card', cardId: 'card-2' },
  });

  for (const corrupt of [
    '{"schemaVersion":2,"kind":"card","cardId":"card-1"}',
    '{"schemaVersion":1,"kind":"bogus","cardId":"card-1"}',
    '{"schemaVersion":1,"kind":"card"}',
    '{"schemaVersion":1,"kind":"card","cardId":"card-1","extra":1}',
  ]) {
    await s.db.execute('UPDATE chats SET knowledge_origin_json = $2 WHERE id = $1', [first.chatId, corrupt]);
    expect(await getKnowledgeChatOrigin(s.db, first.chatId)).toEqual({ status: 'unavailable' });
    expect((await getChat(s.db, first.chatId))?.id).toBe(first.chatId);
  }

  await s.db.execute(
    'UPDATE chats SET knowledge_origin_json = $2 WHERE id = $1',
    [first.chatId, '{"schemaVersion":1,"kind":"card","cardId":"card-1"}'],
  );
  await s.db.execute('UPDATE chats SET project_id = $2 WHERE id = $1', [first.chatId, s.foreignProjectId]);
  expect(await getKnowledgeChatOrigin(s.db, first.chatId)).toEqual({ status: 'unavailable' });

  await s.db.transaction(async (tx) => {
    await deleteKnowledgeCard(tx, s.projectId, 'card-2');
  });
  expect(await getKnowledgeChatOrigin(s.db, second.chatId)).toEqual({ status: 'unavailable' });
  expect((await getChat(s.db, second.chatId))?.id).toBe(second.chatId);
});

test('moving a chat away clears its origin, and moving to the same project keeps it', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, visibleCard('card-1', s.ref));
  const started = await startKnowledgeDiscussion(s.ctx, {
    projectId: s.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  });
  await insertMessage(s.db, {
    id: 'kept-message',
    threadId: started.mainThreadId,
    parentId: null,
    role: 'user',
    content: 'Keep this conversation.',
    now: NOW,
  });

  const same = await moveChat(s.ctx, started.chatId, s.projectId);
  expect(same.projectId).toBe(s.projectId);
  expect(await rawOrigin(s.db, started.chatId)).toBe(
    '{"schemaVersion":1,"kind":"card","cardId":"card-1"}',
  );

  const moved = await moveChat(s.ctx, started.chatId, s.foreignProjectId);
  expect(moved.projectId).toBe(s.foreignProjectId);
  expect(await rawOrigin(s.db, started.chatId)).toBeNull();
  expect(await getKnowledgeChatOrigin(s.db, started.chatId)).toEqual({ status: 'none' });
  expect((await listMessages(s.db, started.mainThreadId)).map((message) => message.content)).toEqual([
    'Keep this conversation.',
  ]);

  const unassigned = await startKnowledgeDiscussion(s.ctx, {
    projectId: s.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  });
  await moveChat(s.ctx, unassigned.chatId, null);
  expect(await rawOrigin(s.db, unassigned.chatId)).toBeNull();
});

test('deleting a chat removes its origin', async () => {
  const s = await setup();
  await writeCard(s.db, s.projectId, visibleCard('card-1', s.ref));
  const started = await startKnowledgeDiscussion(s.ctx, {
    projectId: s.projectId,
    origin: { kind: 'card', cardId: 'card-1' },
  });

  await deleteChat(s.ctx, started.chatId);

  expect(await s.db.select<{ n: number }>('SELECT count(*) AS n FROM chats WHERE id = $1', [started.chatId])).toEqual([{ n: 0 }]);
  expect(await s.db.select<{ n: number }>('SELECT count(*) AS n FROM threads WHERE chat_id = $1', [started.chatId])).toEqual([{ n: 0 }]);
  expect(await getChat(s.db, started.chatId)).toBeNull();
  expect(await getKnowledgeChatOrigin(s.db, started.chatId)).toEqual({ status: 'unavailable' });
});

test('origin encode and decode are strict and versioned', () => {
  expect(encodeKnowledgeChatOrigin({ kind: 'card', cardId: 'card-1' })).toBe(
    '{"schemaVersion":1,"kind":"card","cardId":"card-1"}',
  );
  expect(encodeKnowledgeChatOrigin({ kind: 'connection', connectionId: 'link-1' })).toBe(
    '{"schemaVersion":1,"kind":"connection","connectionId":"link-1"}',
  );
  expect(() => encodeKnowledgeChatOrigin({ kind: 'card', cardId: '' })).toThrow('origin is invalid');

  expect(decodeStoredKnowledgeChatOrigin('{"schemaVersion":1,"kind":"card","cardId":"card-1"}')).toEqual({
    kind: 'card',
    cardId: 'card-1',
  });
  expect(decodeStoredKnowledgeChatOrigin('{"schemaVersion":1,"kind":"connection","connectionId":"link-1"}')).toEqual({
    kind: 'connection',
    connectionId: 'link-1',
  });
  for (const corrupt of [
    'not-json',
    '[]',
    '42',
    '{"schemaVersion":2,"kind":"card","cardId":"card-1"}',
    '{"schemaVersion":1,"kind":"bogus","cardId":"card-1"}',
    '{"schemaVersion":1,"kind":"card"}',
    '{"schemaVersion":1,"kind":"card","cardId":""}',
    '{"schemaVersion":1,"kind":"card","cardId":"card-1","extra":1}',
  ]) {
    expect(decodeStoredKnowledgeChatOrigin(corrupt)).toBeNull();
  }
});
