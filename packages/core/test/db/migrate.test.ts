import { expect, test } from 'bun:test';
import { migrate } from '../../src/db/migrate';
import { loadMigrations, testDb } from '../helpers';
import { bunSqliteDriver } from '../../bun-sqlite/bunSqliteDriver';
import { testCtx } from '../helpers';
import { buildTurnContext } from '../../src/context/buildTurn';
import { MOCK_CAPS } from '../../src/llm/mock';
import { getMessage, listMessages } from '../../src/db/repos/messagesRepo';
import { deleteMessage, setMessageExcluded } from '../../src/chats/messageControls';

test('migrations apply to an empty database and are idempotent', async () => {
  const db = bunSqliteDriver(':memory:');
  const steps = await loadMigrations();
  await migrate(db, steps);
  await migrate(db, steps);
  const versions = await db.select<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version');
  expect(versions.map((v) => v.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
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
