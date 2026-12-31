import { expect, test } from 'bun:test';
import { migrate } from '../../src/db/migrate';
import { loadMigrations, testCtx, testDb } from '../helpers';
import { bunSqliteDriver } from '../../bun-sqlite/bunSqliteDriver';
import { buildTurnContext } from '../../src/context/buildTurn';
import { MOCK_CAPS } from '../../src/llm/mock';
import { getMessage, insertMessage, listMessages } from '../../src/db/repos/messagesRepo';
import { openThread } from '../../src/chats/threads';
import { ingestMaterial } from '../../src/materials/ingest';
import { readerFor } from '../../src/materials/reader';
import { deleteMessage, setMessageExcluded } from '../../src/chats/messageControls';
import { activeMessages, createChat, createProject, editUserMessage, regenerate, sendMessage } from '../../src/chats/chatService';

test('a client without consent cannot drop legacy entries, and the upgrade never imports them', async () => {
  const db = bunSqliteDriver();
  const steps = await loadMigrations();
  await migrate(db, steps.filter(s => s.version <= 12));
  const ctx = testCtx(db, { tools: true });
  const project = await createProject(ctx, { title: 'Algebra', instructions: 'PRIVATE_FIELD' });
  const chat = await createChat(ctx, { projectId: project.id });
  const previous = await createChat(ctx, { projectId: project.id });
  await insertMessage(db, { id: 'prior', threadId: previous.mainThreadId!, parentId: null,
    role: 'assistant', content: 'A neutral element.', now: ctx.now().toISOString() });
  const side = await openThread(ctx, { chatId: previous.id,
    anchor: { type: 'fragment', messageId: 'prior', start: 2, end: 9, text: 'neutral' } });
  const book = await ingestMaterial(ctx, { projectId: project.id, source: {
    kind: 'file', name: 'groups.txt', bytes: new TextEncoder().encode('A group has an identity element.'),
  } });
  const reader = readerFor(ctx, project.id, book.id);
  const original = await reader.open();
  for (const status of ['suggested', 'active', 'archived']) {
    await db.execute(`INSERT INTO project_memory (id,project_id,kind,content,origin,status,created_at,updated_at)
      VALUES ($1,$2,'fact','PRIVATE_MEMORY','user',$1,'now','now')`, [status, project.id]);
  }
  await expect(migrate(db, steps)).rejects.toThrow(/CHECK/i);
  expect(await db.select('SELECT count(*) AS n FROM project_memory')).toEqual([{ n: 3 }]);
  await db.execute('DELETE FROM project_memory');
  await migrate(db, steps);
  expect(await db.select("SELECT name FROM sqlite_master WHERE name IN ('project_memory','idx_memory_project')")).toEqual([]);
  expect(await db.select('SELECT instructions FROM project_instructions_history')).toEqual([{ instructions: 'PRIVATE_FIELD' }]);

  async function run(turn: ReturnType<typeof sendMessage>) {
    const start = ctx.provider.calls.length;
    for await (const event of turn) if (event.type === 'error') throw new Error(event.error.message);
    const calls = ctx.provider.calls.slice(start);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(JSON.stringify(call.messages)).not.toMatch(/PRIVATE_MEMORY|PRIVATE_FIELD/);
      expect(JSON.stringify(call.tools ?? [])).not.toContain('propose_memory');
    }
    return activeMessages(ctx, chat.mainThreadId!);
  }
  const messages = await run(sendMessage(ctx, { chatId: chat.id, text: 'Define a group.' }));
  const edited = await run(editUserMessage(ctx, { messageId: messages[0]!.id, text: 'Define a ring.' }));
  await run(regenerate(ctx, { messageId: edited.at(-1)!.id }));
  expect(ctx.provider.calls.at(-1)?.messages.at(-1)?.content).toContain('Define a ring.');
  await run(sendMessage(ctx, { chatId: previous.id, threadId: side.id, text: 'Explain the selection.' }));
  expect(ctx.provider.calls.at(-1)?.messages.map(m => m.content).join('\n')).toContain('SELECTED TEXT:\nneutral');
  expect(await reader.open()).toEqual(original);
});

test('migrations apply to an empty database and are idempotent', async () => {
  const db = bunSqliteDriver(':memory:');
  const steps = await loadMigrations();
  await migrate(db, steps);
  await migrate(db, steps);
  const versions = await db.select<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version');
  expect(versions.map((v) => v.version)).toEqual(steps.map((s) => s.version));
  expect(versions.at(-1)?.version).toBe(18);
  expect(await db.select("SELECT name FROM sqlite_master WHERE name IN ('concept_maps','concepts','concept_edges','concept_sources','thread_concepts')")).toEqual([]);
  expect((await db.select<{ name: string }>('PRAGMA table_info(chats)')).some((c) => c.name === 'concept_id')).toBe(false);
  const profileCols = await db.select<{ name: string }>('PRAGMA table_info(learner_profile)');
  expect(profileCols.some((c) => c.name === 'remote_account_id')).toBe(true);
  await db.execute(
    `INSERT INTO learner_profile (id, display_name, created_at, updated_at) VALUES ('default','Ada','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`,
  );
  const row = await db.select<{ remote_account_id: string | null }>('SELECT remote_account_id FROM learner_profile');
  expect(row[0]?.remote_account_id).toBeNull();
});

test('a pre-history database upgrades and a legacy branch keeps its original parent prefix', async () => {
  const db = bunSqliteDriver(':memory:');
  const steps = await loadMigrations();
  await migrate(db, steps.filter((step) => step.version <= 3));
  const now = '2026-01-01T00:00:00.000Z';
  await db.execute("INSERT INTO chats(id,title,last_activity_at,created_at,updated_at) VALUES('chat','old chat',$1,$1,$1)", [now]);
  await db.execute("INSERT INTO threads(id,chat_id,kind,created_at,updated_at) VALUES('main','chat','main',$1,$1)", [now]);
  await db.execute("INSERT INTO messages(id,thread_id,parent_id,role,content,created_at) VALUES('m1','main',NULL,'user','original condition',$1)", [now]);
  await db.execute("INSERT INTO messages(id,thread_id,parent_id,role,content,created_at) VALUES('m2','main','m1','assistant','original source',$1)", [now]);
  await db.execute("INSERT INTO threads(id,chat_id,parent_thread_id,kind,anchor_type,anchor_message_id,fork_message_id,created_at,updated_at) VALUES('side','chat','main','custom','message','m2','m2',$1,$1)", [now]);
  await db.execute("INSERT INTO messages(id,thread_id,parent_id,role,content,created_at) VALUES('side-user','side','m2','user','old clarification',$1)", [now]);
  await db.execute("INSERT INTO messages(id,thread_id,parent_id,role,content,created_at) VALUES('side-reply','side','side-user','assistant','old reply',$1)", [now]);
  await db.execute("INSERT INTO messages(id,thread_id,parent_id,role,content,created_at) VALUES('m3','main','m2','user','LATER_MAIN_TOPIC',$1)", [now]);
  await migrate(db, steps);
  const ctx = testCtx(db);
  ctx.config = { recentMessages: 1 };
  await setMessageExcluded(ctx, 'm1', true);
  await deleteMessage(ctx, 'm2');
  const context = await buildTurnContext(ctx, { threadId: 'side', pathStartId: 'side-reply', userText: 'continue', caps: MOCK_CAPS, maxOutputTokens: 100 });
  const text = context.messages.map((m) => m.content).join('\n');
  expect(text).toContain('original condition');
  expect(text).toContain('original source');
  expect(text).toContain('old clarification');
  expect(text).not.toContain('LATER_MAIN_TOPIC');
  expect((await getMessage(db, 'side-user'))?.parentId).toBeNull();
  expect((await listMessages(db, 'main')).map((m) => m.kind)).toEqual(['dialogue', 'dialogue', 'dialogue']);
  expect((await listMessages(db, 'side')).filter((m) => m.kind === 'compact_context')).toHaveLength(1);
});

test('FTS tracks chunk insert and delete', async () => {
  const db = await testDb();
  const now = '2026-01-01T00:00:00.000Z';
  await db.execute(`INSERT INTO projects (id, title, created_at, updated_at) VALUES ('p','P','${now}','${now}')`);
  await db.execute(
    `INSERT INTO materials (id, project_id, kind, title, status, created_at, updated_at) VALUES ('m','p','text','note','ready','${now}','${now}')`,
  );
  await db.execute(
    `INSERT INTO chunks (material_id, project_id, ord, page_start, page_end, char_start, char_end, heading_path, text, token_count)
     VALUES ('m','p',0,1,1,0,5,'intro','abelian group',2)`,
  );
  const found = await db.select<{ text: string }>(`SELECT text FROM chunks_fts WHERE chunks_fts MATCH 'abelian'`);
  expect(found.map((r) => r.text)).toContain('abelian group');
  await db.execute(`DELETE FROM chunks WHERE material_id = 'm'`);
  const after = await db.select<{ text: string }>(`SELECT text FROM chunks_fts WHERE chunks_fts MATCH 'abelian'`);
  expect(after).toHaveLength(0);
});

test('deleting a project cascades chats, threads, messages, materials, chunks, and vectors', async () => {
  const db = await testDb();
  const now = '2026-01-01T00:00:00.000Z';
  await db.execute(`INSERT INTO projects (id, title, created_at, updated_at) VALUES ('p','P','${now}','${now}')`);
  await db.execute(
    `INSERT INTO embedding_spaces (id, provider_id, model_id, dim, created_at) VALUES ('sp','prov','m',4,'${now}')`,
  );
  await db.execute(
    `INSERT INTO materials (id, project_id, kind, title, status, created_at, updated_at) VALUES ('m','p','text','note','ready','${now}','${now}')`,
  );
  const inserted = await db.execute(
    `INSERT INTO chunks (material_id, project_id, ord, page_start, page_end, char_start, char_end, text, token_count)
     VALUES ('m','p',0,1,1,0,1,'x',1)`,
  );
  await db.execute(`INSERT INTO chunk_vectors (chunk_id, space_id, vec) VALUES ($1,'sp','AAAA')`, [inserted.lastInsertId ?? 1]);
  await db.execute(
    `INSERT INTO chats (id, project_id, last_activity_at, created_at, updated_at) VALUES ('c','p','${now}','${now}','${now}')`,
  );
  await db.execute(
    `INSERT INTO threads (id, chat_id, kind, created_at, updated_at) VALUES ('t','c','main','${now}','${now}')`,
  );
  await db.execute(
    `INSERT INTO messages (id, thread_id, role, content, created_at) VALUES ('msg','t','user','hi','${now}')`,
  );
  await db.execute(`DELETE FROM projects WHERE id = 'p'`);
  for (const table of ['chats', 'threads', 'messages', 'materials', 'chunks', 'chunk_vectors']) {
    const rows = await db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
    expect(rows[0]?.n).toBe(0);
  }
});

test('version 7 preserves original PDF citations and thread history through the reader migration',async()=>{
  const db=bunSqliteDriver(':memory:');
  const steps=await loadMigrations();
  await migrate(db,steps.filter(s=>s.version<=7));
  const now='2026-01-01T00:00:00.000Z';
  await db.execute("INSERT INTO projects(id,title,created_at,updated_at) VALUES('p','project',$1,$1)",[now]);
  await db.execute("INSERT INTO materials(id,project_id,kind,title,status,created_at,updated_at) VALUES('book','p','pdf','old.pdf','ready',$1,$1)",[now]);
  await db.execute("INSERT INTO chats(id,project_id,title,last_activity_at,created_at,updated_at) VALUES('c','p','chat',$1,$1,$1)",[now]);
  await db.execute("INSERT INTO threads(id,chat_id,kind,created_at,updated_at) VALUES('t','c','main',$1,$1)",[now]);
  await db.execute("INSERT INTO messages(id,thread_id,role,content,created_at) VALUES('m','t','assistant','[S2]',$1)",[now]);
  await db.execute("INSERT INTO chunks(id,material_id,project_id,ord,page_start,page_end,char_start,char_end,text,token_count) VALUES(1,'book','p',0,8,8,0,5,'proof',2)");
  await db.execute("INSERT INTO citations(message_id,chunk_id,marker) VALUES('m',1,2)");
  await migrate(db,steps);
  expect(await db.select('PRAGMA foreign_key_check')).toEqual([]);
  expect(await db.select('SELECT reader_version FROM materials')).toEqual([{reader_version:0}]);
  expect((await getMessage(db,'m'))?.content).toBe('[S2]');
  await db.execute('DELETE FROM chunks');
  expect(await db.select('SELECT marker,page,excerpt FROM source_links')).toEqual([{marker:2,page:8,excerpt:'proof'}]);
});

test('book title migration refreshes recognizable defaults and retains custom titles', async () => {
  const db = bunSqliteDriver(':memory:');
  const steps = await loadMigrations();
  await migrate(db, steps.filter((step) => step.version <= 10));
  const now = '2026-01-01T00:00:00.000Z';
  await db.execute("INSERT INTO projects(id,title,created_at,updated_at) VALUES('p','project',$1,$1)", [now]);
  await db.execute("INSERT INTO materials(id,project_id,kind,title,status,source_filename,created_at,updated_at) VALUES('book','p','pdf','A book','ready','upload.pdf',$1,$1)", [now]);
  await db.execute(`INSERT INTO chats(id,project_id,title,title_source,source_material_id,last_activity_at,created_at,updated_at) VALUES
    ('auto','p','upload','user','book',$1,$1,$1),('custom','p','My question','user','book',$1,$1,$1)`, [now]);
  await migrate(db, steps);
  expect(await db.select('SELECT title,title_source FROM chats ORDER BY id')).toEqual([
    { title: 'A book', title_source: 'auto' }, { title: 'My question', title_source: 'user' },
  ]);
});

test('knowledge map removal blocks on user-created linked data, then preserves chats, threads, and messages', async () => {
  const db = bunSqliteDriver(':memory:');
  const steps = await loadMigrations();
  // This test covers migration 16 only. Keep its input bounded to version 16.
  const stepsThrough16 = steps.filter((step) => step.version <= 16);
  await migrate(db, steps.filter((step) => step.version <= 15));
  const now = '2026-01-01T00:00:00.000Z';
  await db.execute("INSERT INTO projects(id,title,created_at,updated_at) VALUES('p','project',$1,$1)", [now]);
  await db.execute("INSERT INTO materials(id,project_id,kind,title,status,created_at,updated_at) VALUES('book','p','text','notes','ready',$1,$1)", [now]);
  await db.execute("INSERT INTO chunks(id,material_id,project_id,ord,page_start,page_end,char_start,char_end,text,token_count) VALUES(1,'book','p',0,1,1,0,5,'group',1)");
  await db.execute("INSERT INTO concept_maps(id,title,domain,source,created_at) VALUES('seed-map','Algebra','algebra','seed',$1),('extracted-map','Extracted','general','extracted',$1)", [now]);
  await db.execute(`INSERT INTO concepts(id,map_id,slug,label_json,verification,created_at) VALUES
    ('seed-group','seed-map','group','{"en":"Group"}','seed',$1),
    ('seed-ring','seed-map','ring','{"en":"Ring"}','seed',$1),
    ('homo','extracted-map','homomorphism','{"en":"Homomorphism"}','unverified',$1),
    ('verified-con','extracted-map','verified-con','{"en":"Verified"}','verified',$1)`, [now]);
  await db.execute(`INSERT INTO concept_edges(id,map_id,src_id,dst_id,type,verification,created_at) VALUES
    ('seed-edge','seed-map','seed-group','seed-ring','prerequisite_of','seed',$1),
    ('user-edge','extracted-map','homo','seed-ring','used_in','unverified',$1)`, [now]);
  await db.execute("INSERT INTO chats(id,project_id,title,concept_id,last_activity_at,created_at,updated_at) VALUES('c','p','Chat','homo',$1,$1,$1)", [now]);
  await db.execute("INSERT INTO threads(id,chat_id,kind,created_at,updated_at) VALUES('t','c','main',$1,$1)", [now]);
  await db.execute("INSERT INTO messages(id,thread_id,role,content,created_at) VALUES('m1','t','user','Define a group.',$1),('m2','t','assistant','A group has an identity.',$1)", [now]);
  await db.execute("INSERT INTO concept_sources(concept_id,chunk_id) VALUES('homo',1)");
  await db.execute("INSERT INTO thread_concepts(thread_id,concept_id) VALUES('t','homo')");

  await expect(migrate(db, stepsThrough16)).rejects.toThrow(/CHECK/i);
  expect(await db.select<{ n: number }>('SELECT count(*) AS n FROM concepts')).toEqual([{ n: 4 }]);
  expect(await db.select<{ concept_id: string | null }>('SELECT concept_id FROM chats')).toEqual([{ concept_id: 'homo' }]);
  expect(await db.select<{ content: string }>('SELECT content FROM messages ORDER BY id')).toEqual([
    { content: 'Define a group.' }, { content: 'A group has an identity.' },
  ]);

  // Simulate a client that obtained consent and cleared only non-seed and linked rows.
  await db.execute('DELETE FROM thread_concepts');
  await db.execute('DELETE FROM concept_sources');
  await db.execute("DELETE FROM concept_edges WHERE verification <> 'seed'");
  await db.execute("DELETE FROM concepts WHERE verification <> 'seed'");
  await db.execute("DELETE FROM concept_maps WHERE source <> 'seed'");
  await db.execute('UPDATE chats SET concept_id = NULL');
  await migrate(db, stepsThrough16);
  await migrate(db, stepsThrough16);

  expect(await db.select("SELECT name FROM sqlite_master WHERE name IN ('concept_maps','concepts','concept_edges','concept_sources','thread_concepts')")).toEqual([]);
  expect((await db.select<{ name: string }>('PRAGMA table_info(chats)')).some((c) => c.name === 'concept_id')).toBe(false);
  expect(await db.select('PRAGMA foreign_key_check')).toEqual([]);
  expect(await db.select<{ id: string; title: string }>('SELECT id, title FROM chats')).toEqual([{ id: 'c', title: 'Chat' }]);
  expect(await db.select<{ id: string; chat_id: string }>('SELECT id, chat_id FROM threads')).toEqual([{ id: 't', chat_id: 'c' }]);
  expect(await db.select<{ content: string }>('SELECT content FROM messages ORDER BY id')).toEqual([
    { content: 'Define a group.' }, { content: 'A group has an identity.' },
  ]);
  expect(await db.select<{ id: number }>('SELECT id FROM chunks')).toEqual([{ id: 1 }]);
  expect(await db.select<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version').then((rows) => rows.at(-1))).toEqual({ version: 16 });
});

test('knowledge map removal upgrades untouched seed data without clearing it first', async () => {
  const db = bunSqliteDriver(':memory:');
  const steps = await loadMigrations();
  await migrate(db, steps.filter((step) => step.version <= 15));
  const now = '2026-01-01T00:00:00.000Z';
  await db.execute("INSERT INTO concept_maps(id,title,domain,source,created_at) VALUES('seed-map','Algebra','algebra','seed',$1)", [now]);
  await db.execute(`INSERT INTO concepts(id,map_id,slug,label_json,verification,created_at) VALUES
    ('seed-group','seed-map','group','{"en":"Group"}','seed',$1),
    ('seed-ring','seed-map','ring','{"en":"Ring"}','seed',$1)`, [now]);
  await db.execute("INSERT INTO concept_edges(id,map_id,src_id,dst_id,type,verification,created_at) VALUES('seed-edge','seed-map','seed-group','seed-ring','prerequisite_of','seed',$1)", [now]);
  await db.execute("INSERT INTO chats(id,title,last_activity_at,created_at,updated_at) VALUES('c','Chat',$1,$1,$1)", [now]);
  await db.execute("INSERT INTO threads(id,chat_id,kind,created_at,updated_at) VALUES('t','c','main',$1,$1)", [now]);
  await db.execute("INSERT INTO messages(id,thread_id,role,content,created_at) VALUES('m1','t','user','Hello',$1)", [now]);

  await migrate(db, steps);

  expect(await db.select("SELECT name FROM sqlite_master WHERE name IN ('concept_maps','concepts','concept_edges','concept_sources','thread_concepts')")).toEqual([]);
  expect(await db.select('PRAGMA foreign_key_check')).toEqual([]);
  expect(await db.select<{ content: string }>('SELECT content FROM messages')).toEqual([{ content: 'Hello' }]);
});

test('knowledge v1 upgrade from a populated v16 database creates empty stores and preserves messages', async () => {
  const db = bunSqliteDriver(':memory:');
  const steps = await loadMigrations();
  await migrate(db, steps.filter((step) => step.version <= 16));
  const now = '2026-01-01T00:00:00.000Z';
  await db.execute("INSERT INTO projects(id,title,created_at,updated_at) VALUES('p','project',$1,$1)", [now]);
  await db.execute("INSERT INTO chats(id,project_id,title,last_activity_at,created_at,updated_at) VALUES('c','p','Chat',$1,$1,$1)", [now]);
  await db.execute("INSERT INTO threads(id,chat_id,kind,created_at,updated_at) VALUES('t','c','main',$1,$1)", [now]);
  await db.execute("INSERT INTO messages(id,thread_id,role,content,created_at) VALUES('m1','t','user','Define a group.',$1),('m2','t','assistant','A group has an identity.',$1)", [now]);

  await migrate(db, steps);
  await migrate(db, steps);

  expect(await db.select<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version').then((rows) => rows.at(-1))).toEqual({ version: 18 });
  const tables = await db.select<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('knowledge_cards','knowledge_connections','knowledge_notes','knowledge_state') ORDER BY name",
  );
  expect(tables.map((row) => row.name)).toEqual(['knowledge_cards', 'knowledge_connections', 'knowledge_notes', 'knowledge_state']);
  const indexes = await db.select<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('idx_knowledge_cards_parent','idx_knowledge_connections_from','idx_knowledge_connections_to') ORDER BY name",
  );
  expect(indexes.map((row) => row.name)).toEqual([
    'idx_knowledge_cards_parent', 'idx_knowledge_connections_from', 'idx_knowledge_connections_to',
  ]);
  for (const table of ['knowledge_cards', 'knowledge_connections', 'knowledge_notes', 'knowledge_state']) {
    expect(await db.select<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).toEqual([{ n: 0 }]);
  }
  expect(await db.select<{ content: string }>('SELECT content FROM messages ORDER BY id')).toEqual([
    { content: 'Define a group.' }, { content: 'A group has an identity.' },
  ]);
  expect(await db.select('PRAGMA foreign_key_check')).toEqual([]);
});

test('knowledge v1 enforces composite keys, revisions, JSON objects, and scope keys', async () => {
  const db = await testDb();
  const now = '2026-01-01T00:00:00.000Z';
  await db.execute("INSERT INTO projects(id,title,created_at,updated_at) VALUES('p1','one',$1,$1),('p2','two',$1,$1)", [now]);
  const payload = '{"schemaVersion":1}';
  await db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,NULL,1,$3)', ['p1', 'shared', payload]);
  // The same card ID is allowed in a different project.
  await db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,NULL,1,$3)', ['p2', 'shared', payload]);
  await db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,NULL,1,$3)', ['p1', 'only-p1', payload]);
  await db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,$3,2,$4)', ['p1', 'child', 'shared', payload]);

  // A parent that exists only in another project must not satisfy the composite key.
  await expect(
    db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,$3,1,$4)', ['p2', 'cross-child', 'only-p1', payload]),
  ).rejects.toThrow();
  // A parent with a child cannot be deleted under the default NO ACTION action.
  await expect(db.execute("DELETE FROM knowledge_cards WHERE project_id = 'p1' AND id = 'shared'")).rejects.toThrow();

  await db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,NULL,1,$3)', ['p1', 'other', payload]);
  await db.execute('INSERT INTO knowledge_connections(project_id,id,from_id,to_id,revision,payload_json) VALUES($1,$2,$3,$4,1,$5)', ['p1', 'link', 'shared', 'other', payload]);
  await expect(
    db.execute('INSERT INTO knowledge_connections(project_id,id,from_id,to_id,revision,payload_json) VALUES($1,$2,$3,$4,1,$5)', ['p2', 'cross-link', 'shared', 'only-p1', payload]),
  ).rejects.toThrow();
  await expect(
    db.execute('INSERT INTO knowledge_connections(project_id,id,from_id,to_id,revision,payload_json) VALUES($1,$2,$3,$4,1,$5)', ['p1', 'missing-link', 'shared', 'missing', payload]),
  ).rejects.toThrow();

  await expect(
    db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,NULL,0,$3)', ['p1', 'bad-revision', payload]),
  ).rejects.toThrow();
  await expect(
    db.execute('INSERT INTO knowledge_connections(project_id,id,from_id,to_id,revision,payload_json) VALUES($1,$2,$3,$4,0,$5)', ['p1', 'bad-link', 'shared', 'other', payload]),
  ).rejects.toThrow();
  await expect(
    db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,NULL,1.5,$3)', ['p1', 'fractional-revision', payload]),
  ).rejects.toThrow();
  await expect(
    db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,NULL,1,$3)', ['p1', 'array-payload', '[]']),
  ).rejects.toThrow();
  await expect(
    db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,NULL,1,$3)', ['p1', 'invalid-payload', 'not-json']),
  ).rejects.toThrow();

  await db.execute('INSERT INTO knowledge_notes(project_id,scope_key,publication_revision,payload_json) VALUES($1,$2,1,$3)', ['p1', 'project', payload]);
  await expect(
    db.execute('INSERT INTO knowledge_notes(project_id,scope_key,publication_revision,payload_json) VALUES($1,$2,1,$3)', ['p1', 'card/shared', payload]),
  ).rejects.toThrow();
  await expect(
    db.execute('INSERT INTO knowledge_notes(project_id,scope_key,publication_revision,payload_json) VALUES($1,$2,1,$3)', ['p1', 'card/', payload]),
  ).rejects.toThrow();
  await expect(
    db.execute('INSERT INTO knowledge_notes(project_id,scope_key,publication_revision,payload_json) VALUES($1,$2,1,$3)', ['p1', 'other', payload]),
  ).rejects.toThrow();
  await expect(
    db.execute('INSERT INTO knowledge_notes(project_id,scope_key,publication_revision,payload_json) VALUES($1,$2,0,$3)', ['p1', 'project', payload]),
  ).rejects.toThrow();
  await expect(
    db.execute('INSERT INTO knowledge_notes(project_id,scope_key,publication_revision,payload_json) VALUES($1,$2,1,$3)', ['p1', 'project', '[]']),
  ).rejects.toThrow();

  await db.execute('INSERT INTO knowledge_state(project_id,state_key,revision,payload_json) VALUES($1,$2,0,$3)', ['p1', 'overview', payload]);
  await expect(
    db.execute('INSERT INTO knowledge_state(project_id,state_key,revision,payload_json) VALUES($1,$2,-1,$3)', ['p1', 'negative', payload]),
  ).rejects.toThrow();
  await expect(
    db.execute('INSERT INTO knowledge_state(project_id,state_key,revision,payload_json) VALUES($1,$2,0,$3)', ['p1', 'scalar', '1']),
  ).rejects.toThrow();

  expect(await db.select('PRAGMA foreign_key_check')).toEqual([]);
});

test('knowledge v1 deletes connections with their cards and all stores with their project', async () => {
  const db = await testDb();
  const now = '2026-01-01T00:00:00.000Z';
  await db.execute("INSERT INTO projects(id,title,created_at,updated_at) VALUES('p','project',$1,$1)", [now]);
  const payload = '{"schemaVersion":1}';
  await db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,NULL,1,$3)', ['p', 'from', payload]);
  await db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,NULL,1,$3)', ['p', 'to', payload]);
  await db.execute('INSERT INTO knowledge_connections(project_id,id,from_id,to_id,revision,payload_json) VALUES($1,$2,$3,$4,1,$5)', ['p', 'link', 'from', 'to', payload]);
  await db.execute('INSERT INTO knowledge_notes(project_id,scope_key,publication_revision,payload_json) VALUES($1,$2,1,$3)', ['p', 'project', payload]);
  await db.execute('INSERT INTO knowledge_state(project_id,state_key,revision,payload_json) VALUES($1,$2,0,$3)', ['p', 'overview', payload]);

  await db.execute("DELETE FROM knowledge_cards WHERE project_id = 'p' AND id = 'to'");
  expect(await db.select<{ n: number }>("SELECT count(*) AS n FROM knowledge_connections WHERE project_id = 'p'")).toEqual([{ n: 0 }]);
  expect(await db.select('PRAGMA foreign_key_check')).toEqual([]);

  await db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,NULL,1,$3)', ['p', 'parent', payload]);
  await db.execute('INSERT INTO knowledge_cards(project_id,id,parent_id,revision,payload_json) VALUES($1,$2,$3,1,$4)', ['p', 'child', 'parent', payload]);

  await db.execute("DELETE FROM projects WHERE id = 'p'");
  for (const table of ['knowledge_cards', 'knowledge_connections', 'knowledge_notes', 'knowledge_state']) {
    expect(await db.select<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).toEqual([{ n: 0 }]);
  }
  expect(await db.select('PRAGMA foreign_key_check')).toEqual([]);
});

test('chat knowledge origin migration adds a nullable column to fresh and populated databases', async () => {
  const db = bunSqliteDriver(':memory:');
  const steps = await loadMigrations();
  await migrate(db, steps.filter((step) => step.version <= 17));
  const now = '2026-01-01T00:00:00.000Z';
  await db.execute("INSERT INTO projects(id,title,created_at,updated_at) VALUES('p','project',$1,$1)", [now]);
  await db.execute("INSERT INTO chats(id,project_id,title,last_activity_at,created_at,updated_at) VALUES('c','p','Chat',$1,$1,$1)", [now]);
  await db.execute("INSERT INTO threads(id,chat_id,kind,created_at,updated_at) VALUES('t','c','main',$1,$1)", [now]);
  await db.execute("INSERT INTO messages(id,thread_id,role,content,created_at) VALUES('m1','t','user','Define a group.',$1)", [now]);

  await migrate(db, steps);
  await migrate(db, steps);

  expect(await db.select<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version').then((rows) => rows.at(-1))).toEqual({ version: 18 });
  expect((await db.select<{ name: string }>('PRAGMA table_info(chats)')).some((column) => column.name === 'knowledge_origin_json')).toBe(true);
  expect(await db.select<{ knowledge_origin_json: string | null }>('SELECT knowledge_origin_json FROM chats WHERE id = \'c\'')).toEqual([
    { knowledge_origin_json: null },
  ]);
  expect(await db.select<{ content: string }>('SELECT content FROM messages')).toEqual([{ content: 'Define a group.' }]);
  expect(await db.select('PRAGMA foreign_key_check')).toEqual([]);

  await expect(db.execute("UPDATE chats SET knowledge_origin_json = 'not-json' WHERE id = 'c'")).rejects.toThrow();
  await expect(db.execute("UPDATE chats SET knowledge_origin_json = '[]' WHERE id = 'c'")).rejects.toThrow();
  await db.execute(
    "UPDATE chats SET knowledge_origin_json = '{\"schemaVersion\":1,\"kind\":\"card\",\"cardId\":\"card-1\"}' WHERE id = 'c'",
  );
  expect(await db.select<{ knowledge_origin_json: string | null }>('SELECT knowledge_origin_json FROM chats WHERE id = \'c\'')).toEqual([
    { knowledge_origin_json: '{"schemaVersion":1,"kind":"card","cardId":"card-1"}' },
  ]);
  await db.execute("UPDATE chats SET knowledge_origin_json = NULL WHERE id = 'c'");

  const fresh = bunSqliteDriver(':memory:');
  await migrate(fresh, steps);
  expect((await fresh.select<{ name: string }>('PRAGMA table_info(chats)')).some((column) => column.name === 'knowledge_origin_json')).toBe(true);
  await fresh.execute("INSERT INTO chats(id,title,last_activity_at,created_at,updated_at) VALUES('fresh','Fresh',$1,$1,$1)", [now]);
  expect(await fresh.select<{ knowledge_origin_json: string | null }>('SELECT knowledge_origin_json FROM chats WHERE id = \'fresh\'')).toEqual([
    { knowledge_origin_json: null },
  ]);
});
