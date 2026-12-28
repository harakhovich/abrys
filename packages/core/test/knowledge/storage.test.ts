import { expect, test } from 'bun:test';
import { bunSqliteDriver } from '../../bun-sqlite/bunSqliteDriver';
import type { SqlDriver } from '../../src/db/sqlDriver';
import {
  commitKnowledgeBatch,
  getKnowledgeCard,
  getKnowledgeConnection,
  getKnowledgeGraphState,
  getKnowledgeNote,
  getKnowledgeStreamCheckpoint,
  KnowledgeCorruptDataError,
  KnowledgeScopeError,
  listKnowledgeCards,
  listKnowledgeConnections,
  writeKnowledgeCard,
  writeKnowledgeConnection,
  writeKnowledgeGraphState,
  writeKnowledgeNote,
  writeKnowledgeStreamCheckpoint,
  type KnowledgeBatchCommitInput,
} from '../../src/knowledge/storage';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeNote,
  KnowledgeSourceRef,
} from '../../src/knowledge/types';
import { testDb } from '../helpers';

const NOW = '2026-01-01T00:00:00.000Z';

const messageRef: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-1',
  threadId: 'thread-1',
  messageId: 'message-1',
  version: 'v1',
  span: { start: 2, end: 9 },
};
const passageRef: KnowledgeSourceRef = {
  kind: 'passage',
  materialId: 'material-1',
  version: 'v2',
  page: 3,
  span: { start: 0, end: 12 },
};

async function setup(): Promise<SqlDriver> {
  const db = await testDb();
  await db.execute("INSERT INTO projects(id,title,created_at,updated_at) VALUES('p1','One',$1,$1),('p2','Two',$1,$1)", [NOW]);
  return db;
}

async function inTx(db: SqlDriver, fn: (tx: SqlDriver) => Promise<void>): Promise<void> {
  await db.transaction(fn);
}

function card(overrides: Partial<KnowledgeCard> = {}): KnowledgeCard {
  return {
    id: 'group',
    parentId: null,
    title: 'Group',
    description: 'A group has an identity.',
    aliases: ['finite group'],
    discussions: [{ summary: 'Identity element.', sources: [messageRef, passageRef] }],
    revision: 1,
    ...overrides,
  };
}

function connection(overrides: Partial<KnowledgeConnection> = {}): KnowledgeConnection {
  return {
    id: 'link',
    fromId: 'group',
    toId: 'ring',
    directed: false,
    label: 'generalizes',
    explanation: 'A ring extends a group.',
    origin: 'discussion',
    fromSources: [messageRef],
    toSources: [passageRef],
    revision: 1,
    ...overrides,
  };
}

function note(overrides: Partial<KnowledgeNote> = {}): KnowledgeNote {
  return {
    scope: { kind: 'project' },
    sections: [
      {
        id: 'section-1',
        title: 'Groups',
        markdown: '# Groups',
        cards: { group: 2 },
        connections: { link: 1 },
        citations: { a: messageRef, b: passageRef },
      },
    ],
    revision: 1,
    generatedAt: NOW,
    ...overrides,
  };
}

test('card round trip stores only non-column fields in the payload', async () => {
  const db = await setup();
  const parent = card();
  const child = card({
    id: 'finite-group',
    parentId: 'group',
    title: 'Finite group',
    summary: {
      markdown: 'Finite groups have finitely many elements.',
      openQuestions: ['Is every finite group abelian?'],
      generatedFromRevision: 1,
      sources: [passageRef],
    },
    revision: 2,
  });
  await inTx(db, async (tx) => {
    await writeKnowledgeCard(tx, 'p1', parent);
    await writeKnowledgeCard(tx, 'p1', child);
  });

  expect(await getKnowledgeCard(db, 'p1', 'finite-group')).toEqual(child);
  expect(await getKnowledgeCard(db, 'p1', 'group')).toEqual(parent);

  const [row] = await db.select<{ payload_json: string }>(
    'SELECT payload_json FROM knowledge_cards WHERE project_id = $1 AND id = $2',
    ['p1', 'finite-group'],
  );
  const payload = JSON.parse(row!.payload_json) as Record<string, unknown>;
  expect(Object.keys(payload).sort()).toEqual(['aliases', 'description', 'discussions', 'schemaVersion', 'summary', 'title']);
  expect(payload).not.toHaveProperty('id');
  expect(payload).not.toHaveProperty('parentId');
  expect(payload).not.toHaveProperty('revision');
});

test('connection round trip uses SQL columns for endpoints and revision', async () => {
  const db = await setup();
  await inTx(db, async (tx) => {
    await writeKnowledgeCard(tx, 'p1', card());
    await writeKnowledgeCard(tx, 'p1', card({ id: 'ring', title: 'Ring' }));
    await writeKnowledgeConnection(tx, 'p1', connection());
  });

  expect(await getKnowledgeConnection(db, 'p1', 'link')).toEqual(connection());
  const [row] = await db.select<{ payload_json: string }>(
    'SELECT payload_json FROM knowledge_connections WHERE project_id = $1 AND id = $2',
    ['p1', 'link'],
  );
  const payload = JSON.parse(row!.payload_json) as Record<string, unknown>;
  expect(Object.keys(payload).sort()).toEqual(['directed', 'explanation', 'fromSources', 'label', 'origin', 'schemaVersion', 'toSources']);
  expect(payload).not.toHaveProperty('id');
  expect(payload).not.toHaveProperty('fromId');
  expect(payload).not.toHaveProperty('toId');
  expect(payload).not.toHaveProperty('revision');
});

test('note round trips for project and card scopes', async () => {
  const db = await setup();
  await inTx(db, async (tx) => {
    await writeKnowledgeCard(tx, 'p1', card());
    await writeKnowledgeNote(tx, 'p1', note());
    await writeKnowledgeNote(tx, 'p1', note({ scope: { kind: 'card', cardId: 'group' }, revision: 2 }));
  });

  expect(await getKnowledgeNote(db, 'p1', { kind: 'project' })).toEqual(note());
  expect(await getKnowledgeNote(db, 'p1', { kind: 'card', cardId: 'group' })).toEqual(
    note({ scope: { kind: 'card', cardId: 'group' }, revision: 2 }),
  );
  const [row] = await db.select<{ scope_key: string; publication_revision: number; payload_json: string }>(
    'SELECT scope_key, publication_revision, payload_json FROM knowledge_notes WHERE project_id = $1 AND scope_key = $2',
    ['p1', 'card/group'],
  );
  expect(row?.scope_key).toBe('card/group');
  expect(row?.publication_revision).toBe(2);
  const payload = JSON.parse(row!.payload_json) as Record<string, unknown>;
  expect(Object.keys(payload).sort()).toEqual(['generatedAt', 'schemaVersion', 'sections']);
  expect(payload).not.toHaveProperty('scope');
  expect(payload).not.toHaveProperty('revision');
});

test('missing and foreign project reads return null', async () => {
  const db = await setup();
  await inTx(db, async (tx) => {
    await writeKnowledgeCard(tx, 'p1', card());
    await writeKnowledgeCard(tx, 'p1', card({ id: 'ring', title: 'Ring' }));
    await writeKnowledgeConnection(tx, 'p1', connection());
    await writeKnowledgeNote(tx, 'p1', note());
    await writeKnowledgeNote(tx, 'p1', note({ scope: { kind: 'card', cardId: 'group' } }));
  });

  expect(await getKnowledgeCard(db, 'p1', 'missing')).toBeNull();
  expect(await getKnowledgeCard(db, 'p2', 'group')).toBeNull();
  expect(await getKnowledgeConnection(db, 'p1', 'missing')).toBeNull();
  expect(await getKnowledgeConnection(db, 'p2', 'link')).toBeNull();
  expect(await getKnowledgeNote(db, 'p1', { kind: 'card', cardId: 'missing' })).toBeNull();
  expect(await getKnowledgeNote(db, 'p2', { kind: 'project' })).toBeNull();
  expect(await getKnowledgeNote(db, 'p2', { kind: 'card', cardId: 'group' })).toBeNull();
  expect(await listKnowledgeCards(db, 'p2')).toEqual([]);
  expect(await listKnowledgeConnections(db, 'p2')).toEqual([]);
  expect((await listKnowledgeCards(db, 'p1')).map((item) => item.id)).toEqual(['group', 'ring']);
  expect((await listKnowledgeConnections(db, 'p1')).map((item) => item.id)).toEqual(['link']);
});

test('a stored note for a missing or foreign card scope reads as null', async () => {
  const db = await setup();
  await db.execute(
    'INSERT INTO knowledge_notes(project_id,scope_key,publication_revision,payload_json) VALUES($1,$2,1,$3)',
    ['p1', 'card/missing', JSON.stringify({ schemaVersion: 1, sections: [], generatedAt: NOW })],
  );
  await db.execute(
    'INSERT INTO knowledge_notes(project_id,scope_key,publication_revision,payload_json) VALUES($1,$2,1,$3)',
    ['p2', 'card/only-in-p1', JSON.stringify({ schemaVersion: 1, sections: [], generatedAt: NOW })],
  );
  await inTx(db, async (tx) => {
    await writeKnowledgeCard(tx, 'p1', card({ id: 'only-in-p1' }));
  });
  expect(await getKnowledgeNote(db, 'p1', { kind: 'card', cardId: 'missing' })).toBeNull();
  expect(await getKnowledgeNote(db, 'p2', { kind: 'card', cardId: 'only-in-p1' })).toBeNull();
});

test('writes enforce parent, endpoint, and note card ownership', async () => {
  const db = await setup();
  await inTx(db, async (tx) => {
    await writeKnowledgeCard(tx, 'p1', card());
    await writeKnowledgeCard(tx, 'p2', card({ id: 'foreign-parent' }));
  });

  await expect(
    db.transaction(async (tx) => writeKnowledgeCard(tx, 'p1', card({ id: 'child', parentId: 'foreign-parent' }))),
  ).rejects.toThrow();
  await expect(
    db.transaction(async (tx) => writeKnowledgeCard(tx, 'p1', card({ id: 'orphan', parentId: 'missing' }))),
  ).rejects.toThrow();
  await expect(
    db.transaction(async (tx) => writeKnowledgeConnection(tx, 'p1', connection({ toId: 'missing' }))),
  ).rejects.toThrow();
  await expect(
    db.transaction(async (tx) => writeKnowledgeConnection(tx, 'p2', connection({ fromId: 'group' }))),
  ).rejects.toThrow();
  await expect(
    db.transaction(async (tx) => writeKnowledgeNote(tx, 'p1', note({ scope: { kind: 'card', cardId: 'missing' } }))),
  ).rejects.toThrow(KnowledgeScopeError);
  await expect(
    db.transaction(async (tx) => writeKnowledgeNote(tx, 'p2', note({ scope: { kind: 'card', cardId: 'group' } }))),
  ).rejects.toThrow(KnowledgeScopeError);

  // A card written in the same transaction satisfies a later note write.
  await inTx(db, async (tx) => {
    await writeKnowledgeCard(tx, 'p1', card({ id: 'fresh' }));
    await writeKnowledgeNote(tx, 'p1', note({ scope: { kind: 'card', cardId: 'fresh' } }));
  });
  expect((await getKnowledgeNote(db, 'p1', { kind: 'card', cardId: 'fresh' }))?.scope).toEqual({
    kind: 'card',
    cardId: 'fresh',
  });
});

test('write primitives upsert without crossing projects', async () => {
  const db = await setup();
  await inTx(db, async (tx) => {
    await writeKnowledgeCard(tx, 'p1', card());
    await writeKnowledgeCard(tx, 'p1', card({ title: 'Group updated', revision: 2 }));
    await writeKnowledgeCard(tx, 'p2', card({ title: 'Group in two', revision: 3 }));
  });
  expect((await db.select<{ n: number }>("SELECT count(*) AS n FROM knowledge_cards WHERE project_id = 'p1'"))).toEqual([{ n: 1 }]);
  expect((await getKnowledgeCard(db, 'p1', 'group'))?.title).toBe('Group updated');
  expect((await getKnowledgeCard(db, 'p1', 'group'))?.revision).toBe(2);
  expect((await getKnowledgeCard(db, 'p2', 'group'))?.title).toBe('Group in two');
});

test('graph and stream state round trips and absence revision 0', async () => {
  const db = await setup();
  expect(await getKnowledgeGraphState(db, 'p1')).toEqual({ revision: 0 });
  expect(await getKnowledgeStreamCheckpoint(db, 'p1', 'chat-1')).toEqual({ revision: 0, sourceVersions: {} });

  await inTx(db, async (tx) => {
    await writeKnowledgeGraphState(tx, 'p1', { revision: 4 });
    await writeKnowledgeStreamCheckpoint(tx, 'p1', 'chat-1', { revision: 2, sourceVersions: { 'message-1': 'v1' } });
  });
  expect(await getKnowledgeGraphState(db, 'p1')).toEqual({ revision: 4 });
  expect(await getKnowledgeStreamCheckpoint(db, 'p1', 'chat-1')).toEqual({
    revision: 2,
    sourceVersions: { 'message-1': 'v1' },
  });
  const [graph] = await db.select<{ state_key: string; payload_json: string }>(
    'SELECT state_key, payload_json FROM knowledge_state WHERE project_id = $1 AND state_key = $2',
    ['p1', 'graph'],
  );
  expect(graph?.state_key).toBe('graph');
  expect(JSON.parse(graph!.payload_json)).toEqual({ schemaVersion: 1 });
  const [stream] = await db.select<{ state_key: string; payload_json: string }>(
    'SELECT state_key, payload_json FROM knowledge_state WHERE project_id = $1 AND state_key = $2',
    ['p1', 'stream/chat-1'],
  );
  expect(stream?.state_key).toBe('stream/chat-1');
  const streamPayload = JSON.parse(stream!.payload_json) as Record<string, unknown>;
  expect(Object.keys(streamPayload).sort()).toEqual(['schemaVersion', 'sourceVersions']);
  expect(streamPayload).not.toHaveProperty('revision');

  await inTx(db, async (tx) => {
    await writeKnowledgeStreamCheckpoint(tx, 'p1', 'chat-1', { revision: 3, sourceVersions: {} });
  });
  expect(await getKnowledgeStreamCheckpoint(db, 'p1', 'chat-1')).toEqual({ revision: 3, sourceVersions: {} });
  expect(await getKnowledgeGraphState(db, 'p2')).toEqual({ revision: 0 });
});

async function bareKnowledgeDb(): Promise<SqlDriver> {
  const db = bunSqliteDriver(':memory:');
  // The migration CHECK rejects invalid JSON, so corrupt payloads need
  // tables without that CHECK to reach the decoder.
  await db.execute(`CREATE TABLE knowledge_cards (
    project_id TEXT NOT NULL, id TEXT NOT NULL, parent_id TEXT,
    revision INTEGER NOT NULL, payload_json TEXT NOT NULL,
    PRIMARY KEY (project_id, id))`);
  await db.execute(`CREATE TABLE knowledge_state (
    project_id TEXT NOT NULL, state_key TEXT NOT NULL,
    revision INTEGER NOT NULL, payload_json TEXT NOT NULL,
    PRIMARY KEY (project_id, state_key))`);
  await db.execute(`CREATE TABLE knowledge_notes (
    project_id TEXT NOT NULL, scope_key TEXT NOT NULL,
    publication_revision INTEGER NOT NULL, payload_json TEXT NOT NULL,
    PRIMARY KEY (project_id, scope_key))`);
  return db;
}

async function expectCorrupt(promise: Promise<unknown>, secret: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(KnowledgeCorruptDataError);
  expect((error as KnowledgeCorruptDataError).code).toBe('corrupt-data');
  expect((error as Error).message).not.toContain(secret);
}

test('corrupt card JSON, version, and shape throw corrupt-data without payload text', async () => {
  const db = await bareKnowledgeDb();
  const insert = (id: string, payload: string) =>
    db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,NULL,1,$3)', [
      'p1',
      id,
      payload,
    ]);
  await insert('bad-json', '{SECRET_JSON');
  await insert('bad-version', JSON.stringify({ schemaVersion: 2, title: 'SECRET_VERSION', description: '', aliases: [], discussions: [] }));
  await insert('bad-shape', JSON.stringify({ schemaVersion: 1, title: 42, description: '', aliases: [], discussions: [] }));
  await insert('duplicated-id', JSON.stringify({ schemaVersion: 1, id: 'SECRET_DUPLICATE', title: 'T', description: '', aliases: [], discussions: [] }));
  await insert(
    'bad-span',
    JSON.stringify({
      schemaVersion: 1,
      title: 'T',
      description: '',
      aliases: [],
      discussions: [{ summary: 'S', sources: [{ kind: 'message', chatId: null, threadId: 't', messageId: 'm', version: 'v', span: { start: 9, end: 2 } }] }],
    }),
  );
  await insert(
    'bad-passage',
    JSON.stringify({
      schemaVersion: 1,
      title: 'T',
      description: '',
      aliases: [],
      discussions: [{ summary: 'S', sources: [{ kind: 'passage', materialId: 'm', version: 'v', page: 0, span: { start: 0, end: 1 } }] }],
    }),
  );

  await expectCorrupt(getKnowledgeCard(db, 'p1', 'bad-json'), 'SECRET_JSON');
  await expectCorrupt(getKnowledgeCard(db, 'p1', 'bad-version'), 'SECRET_VERSION');
  await expectCorrupt(getKnowledgeCard(db, 'p1', 'bad-shape'), '42');
  await expectCorrupt(getKnowledgeCard(db, 'p1', 'duplicated-id'), 'SECRET_DUPLICATE');
  await expectCorrupt(getKnowledgeCard(db, 'p1', 'bad-span'), 'bad-span');
  await expectCorrupt(getKnowledgeCard(db, 'p1', 'bad-passage'), 'bad-passage');
});

test('corrupt state and note payloads throw corrupt-data', async () => {
  const db = await bareKnowledgeDb();
  await db.execute(
    'INSERT INTO knowledge_state(project_id,state_key,revision,payload_json) VALUES($1,$2,1,$3)',
    ['p1', 'stream/chat-1', JSON.stringify({ schemaVersion: 1, sourceVersions: { 'm': 7 } })],
  );
  await expectCorrupt(getKnowledgeStreamCheckpoint(db, 'p1', 'chat-1'), 'sourceVersions');
  await db.execute(
    'INSERT INTO knowledge_state(project_id,state_key,revision,payload_json) VALUES($1,$2,1,$3)',
    ['p1', 'graph', JSON.stringify({ schemaVersion: 1, revision: 99 })],
  );
  await expectCorrupt(getKnowledgeGraphState(db, 'p1'), '99');
  await db.execute(
    'INSERT INTO knowledge_notes(project_id,scope_key,publication_revision,payload_json) VALUES($1,$2,1,$3)',
    ['p1', 'project', JSON.stringify({ schemaVersion: 1, sections: [{ id: 's', title: 'T', markdown: '', cards: { c: 0 }, connections: {}, citations: {} }], generatedAt: NOW })],
  );
  await expectCorrupt(getKnowledgeNote(db, 'p1', { kind: 'project' }), 'generatedAt');
  await db.execute(
    'INSERT INTO knowledge_notes(project_id,scope_key,publication_revision,payload_json) VALUES($1,$2,1,$3)',
    [
      'p1',
      'card/dangerous',
      '{"schemaVersion":1,"sections":[{"id":"s","title":"T","markdown":"","cards":{"__proto__":1},"connections":{},"citations":{}}],"generatedAt":"2026-01-01T00:00:00.000Z"}',
    ],
  );
  await db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,NULL,1,$3)', [
    'p1',
    'dangerous',
    JSON.stringify({ schemaVersion: 1, title: 'T', description: '', aliases: [], discussions: [] }),
  ]);
  await expectCorrupt(getKnowledgeNote(db, 'p1', { kind: 'card', cardId: 'dangerous' }), '__proto__');
});

function batchInput(overrides: Partial<KnowledgeBatchCommitInput> = {}): KnowledgeBatchCommitInput {
  return {
    projectId: 'p1',
    streamKey: 'chat-1',
    expectedGraphRevision: 0,
    expectedStreamRevision: 0,
    nextSourceVersions: { 'message-1': 'v1' },
    changedCards: [],
    changedConnections: [],
    ...overrides,
  };
}

const currentSources = async () => ({ status: 'current' as const });

test('commitKnowledgeBatch saves cards, connections, graph, and stream in one batch', async () => {
  const db = await setup();
  await inTx(db, async (tx) => {
    await writeKnowledgeStreamCheckpoint(tx, 'p1', 'chat-2', { revision: 5, sourceVersions: { other: 'v9' } });
  });
  let checks = 0;
  const result = await commitKnowledgeBatch(
    db,
    batchInput({
      changedCards: [card(), card({ id: 'finite-group', parentId: 'group', title: 'Finite group' })],
      changedConnections: [connection({ toId: 'finite-group' })],
    }),
    async (tx) => {
      checks += 1;
      expect(await getKnowledgeGraphState(tx, 'p1')).toEqual({ revision: 0 });
      return { status: 'current' as const };
    },
  );
  expect(checks).toBe(1);
  expect(result).toEqual({ status: 'committed', graphRevision: 1, streamRevision: 1 });
  expect((await getKnowledgeCard(db, 'p1', 'finite-group'))?.parentId).toBe('group');
  expect(await getKnowledgeConnection(db, 'p1', 'link')).toEqual(connection({ toId: 'finite-group' }));
  expect(await getKnowledgeGraphState(db, 'p1')).toEqual({ revision: 1 });
  expect(await getKnowledgeStreamCheckpoint(db, 'p1', 'chat-1')).toEqual({
    revision: 1,
    sourceVersions: { 'message-1': 'v1' },
  });
  expect(await getKnowledgeStreamCheckpoint(db, 'p1', 'chat-2')).toEqual({
    revision: 5,
    sourceVersions: { other: 'v9' },
  });
});

test('commitKnowledgeBatch advances only the stream revision for a valid empty patch', async () => {
  const db = await setup();
  let checks = 0;
  const result = await commitKnowledgeBatch(db, batchInput({ nextSourceVersions: {} }), async () => {
    checks += 1;
    return { status: 'current' as const };
  });
  expect(checks).toBe(1);
  expect(result).toEqual({ status: 'committed', graphRevision: 0, streamRevision: 1 });
  expect(await getKnowledgeGraphState(db, 'p1')).toEqual({ revision: 0 });
  expect(await getKnowledgeStreamCheckpoint(db, 'p1', 'chat-1')).toEqual({ revision: 1, sourceVersions: {} });
});

test('commitKnowledgeBatch returns a graph conflict without writes', async () => {
  const db = await setup();
  await inTx(db, async (tx) => {
    await writeKnowledgeGraphState(tx, 'p1', { revision: 2 });
  });
  const result = await commitKnowledgeBatch(db, batchInput({ changedCards: [card()] }), currentSources);
  expect(result).toEqual({ status: 'conflict', reason: 'graph-revision', graphRevision: 2, streamRevision: 0 });
  expect(await getKnowledgeCard(db, 'p1', 'group')).toBeNull();
  expect(await getKnowledgeStreamCheckpoint(db, 'p1', 'chat-1')).toEqual({ revision: 0, sourceVersions: {} });
});

test('commitKnowledgeBatch returns a stream conflict without writes', async () => {
  const db = await setup();
  await inTx(db, async (tx) => {
    await writeKnowledgeStreamCheckpoint(tx, 'p1', 'chat-1', { revision: 3, sourceVersions: {} });
  });
  const result = await commitKnowledgeBatch(db, batchInput({ changedCards: [card()] }), currentSources);
  expect(result).toEqual({ status: 'conflict', reason: 'stream-revision', graphRevision: 0, streamRevision: 3 });
  expect(await getKnowledgeCard(db, 'p1', 'group')).toBeNull();
  expect(await getKnowledgeGraphState(db, 'p1')).toEqual({ revision: 0 });
});

test('commitKnowledgeBatch returns a conflict when the source recheck changes', async () => {
  const db = await setup();
  const result = await commitKnowledgeBatch(db, batchInput({ changedCards: [card()] }), async () => ({
    status: 'changed' as const,
  }));
  expect(result).toEqual({ status: 'conflict', reason: 'sources-changed', graphRevision: 0, streamRevision: 0 });
  expect(await getKnowledgeCard(db, 'p1', 'group')).toBeNull();
  expect(await getKnowledgeStreamCheckpoint(db, 'p1', 'chat-1')).toEqual({ revision: 0, sourceVersions: {} });
});

test('commitKnowledgeBatch preserves a stored summary when map fields change', async () => {
  const db = await setup();
  const summary = {
    markdown: 'Groups have an identity element.',
    openQuestions: ['What is the identity?'],
    generatedFromRevision: 1,
    sources: [messageRef],
  };
  await inTx(db, async (tx) => {
    await writeKnowledgeCard(tx, 'p1', card({ summary }));
  });
  const result = await commitKnowledgeBatch(
    db,
    batchInput({
      changedCards: [
        card({
          title: 'Group updated',
          revision: 2,
          summary: { ...summary, markdown: 'Stale batch summary.' },
        }),
      ],
    }),
    currentSources,
  );
  expect(result).toEqual({ status: 'committed', graphRevision: 1, streamRevision: 1 });
  const read = await getKnowledgeCard(db, 'p1', 'group');
  expect(read?.title).toBe('Group updated');
  expect(read?.revision).toBe(2);
  expect(read?.summary).toEqual(summary);
});

test('commitKnowledgeBatch returns source-unavailable for a missing project', async () => {
  const db = await setup();
  const result = await commitKnowledgeBatch(db, batchInput({ projectId: 'missing' }), currentSources);
  expect(result).toEqual({ status: 'source-unavailable', reason: 'project-missing', graphRevision: 0, streamRevision: 0 });
});

test('commitKnowledgeBatch rejects child-first cards before any write', async () => {
  const db = await setup();
  await expect(
    commitKnowledgeBatch(
      db,
      batchInput({
        changedCards: [
          card({ id: 'finite-group', parentId: 'group', title: 'Finite group' }),
          card(),
        ],
      }),
      currentSources,
    ),
  ).rejects.toThrow('parent-first');
  expect(await listKnowledgeCards(db, 'p1')).toEqual([]);
  expect(await getKnowledgeStreamCheckpoint(db, 'p1', 'chat-1')).toEqual({ revision: 0, sourceVersions: {} });
});

test('a duplicate retry with old revisions returns a conflict', async () => {
  const db = await setup();
  const input = batchInput({ changedCards: [card()] });
  expect(await commitKnowledgeBatch(db, input, currentSources)).toEqual({
    status: 'committed',
    graphRevision: 1,
    streamRevision: 1,
  });
  expect(await commitKnowledgeBatch(db, input, currentSources)).toEqual({
    status: 'conflict',
    reason: 'graph-revision',
    graphRevision: 1,
    streamRevision: 1,
  });
  expect(await getKnowledgeStreamCheckpoint(db, 'p1', 'chat-1')).toEqual({
    revision: 1,
    sourceVersions: { 'message-1': 'v1' },
  });
});

test('a competing commit with stale revisions returns a conflict', async () => {
  const db = await setup();
  expect(
    await commitKnowledgeBatch(db, batchInput({ changedCards: [card()] }), currentSources),
  ).toEqual({ status: 'committed', graphRevision: 1, streamRevision: 1 });
  const competing = await commitKnowledgeBatch(
    db,
    batchInput({ changedCards: [card({ title: 'Competing', revision: 2 })] }),
    currentSources,
  );
  expect(competing).toEqual({ status: 'conflict', reason: 'graph-revision', graphRevision: 1, streamRevision: 1 });
  expect((await getKnowledgeCard(db, 'p1', 'group'))?.title).toBe('Group');
});

test('a failing SQLite statement after a card write rolls back the whole batch', async () => {
  const db = await setup();
  await expect(
    commitKnowledgeBatch(
      db,
      batchInput({
        changedCards: [card()],
        changedConnections: [connection({ toId: 'missing' })],
      }),
      currentSources,
    ),
  ).rejects.toThrow();
  expect(await getKnowledgeCard(db, 'p1', 'group')).toBeNull();
  expect(await getKnowledgeConnection(db, 'p1', 'link')).toBeNull();
  expect(await getKnowledgeGraphState(db, 'p1')).toEqual({ revision: 0 });
  expect(await getKnowledgeStreamCheckpoint(db, 'p1', 'chat-1')).toEqual({ revision: 0, sourceVersions: {} });
});
