import { migrate, type SqlDriver, type SqlValue } from '@abrys/core';
import { APP_ID } from '../brand';
import { systemLocale, translate } from '../i18n';
import initSqlJs, { type Database } from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { browserMigrations } from './migrations';
import { withDatabaseLock } from './databaseLock';
import knowledgeMapUserData from './knowledgeMapUserData.sql?raw';

/** sql.js ships without FTS5. Browser mock mode keeps the app usable; bun and Tauri use real FTS5. */
const FTS_SHIM = `
CREATE TABLE IF NOT EXISTS chunks_fts (rowid INTEGER PRIMARY KEY, text TEXT, heading_path TEXT);
CREATE TABLE IF NOT EXISTS messages_fts (rowid INTEGER PRIMARY KEY, content TEXT);
`;

function fts5Enabled(database: Database): boolean {
  try {
    const rows = database.exec("SELECT sqlite_compileoption_used('ENABLE_FTS5')");
    return rows[0]?.values[0]?.[0] === 1;
  } catch {
    return false;
  }
}

const STORAGE_KEY = 'main';

function convert(sql: string): string {
  return sql.replace(/\$(\d+)/g, '?$1');
}

let store: Promise<IDBDatabase> | undefined;
function openStore(): Promise<IDBDatabase> {
  store ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(APP_ID, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('db')) request.result.createObjectStore('db');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => { store = undefined; throw error; });
  return store;
}

/** IndexedDB keeps the raw SQLite bytes. localStorage would truncate at NUL. */
async function persist(db: Database): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const bytes = db.export();
  const database = await openStore();
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction('db', 'readwrite');
    tx.objectStore('db').put(bytes, STORAGE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function loadSaved(): Promise<Uint8Array | undefined> {
  if (typeof indexedDB === 'undefined') return undefined;
  const database = await openStore();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('db', 'readonly');
    const request = tx.objectStore('db').get(STORAGE_KEY);
    request.onsuccess = () => {
      const value = request.result as Uint8Array | undefined;
      resolve(value);
    };
    request.onerror = () => reject(request.error);
  });
}

const databaseLock = `${APP_ID}-browser-sqlite`;

async function upgradeLocale(driver: SqlDriver): Promise<ReturnType<typeof systemLocale>> {
  const [profile] = await driver.select<{ ui_locale: string }>('SELECT ui_locale FROM learner_profile LIMIT 1');
  return systemLocale(profile?.ui_locale);
}

async function migrateWasm(db: Database) {
  const driver = connection(db);
  const legacy = await driver.select("SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_memory'");
  if (legacy.length && (await driver.select('SELECT 1 FROM schema_migrations WHERE version=13')).length) {
    throw new Error('Inconsistent migration history');
  }
  if (legacy.length && (await driver.select('SELECT 1 FROM project_memory LIMIT 1')).length) {
    const locale = await upgradeLocale(driver);
    if (!window.confirm(translate(locale, 'upgrade.removeMemory'))) throw new Error(translate(locale, 'upgrade.cancelled'));
    // Only persist the upgraded copy if every migration succeeds.
    await driver.execute('DELETE FROM project_memory');
  }
  const knowledgeMap = await driver.select("SELECT 1 FROM sqlite_master WHERE type='table' AND name='concept_maps'");
  if (knowledgeMap.length && (await driver.select('SELECT 1 FROM schema_migrations WHERE version=16')).length) {
    throw new Error('Inconsistent migration history');
  }
  if (knowledgeMap.length) {
    const [userData] = await driver.select<{ has_user_data: number }>(knowledgeMapUserData);
    if (userData?.has_user_data) {
      const locale = await upgradeLocale(driver);
      if (!window.confirm(translate(locale, 'upgrade.removeKnowledgeMap'))) throw new Error(translate(locale, 'upgrade.cancelled'));
      // Foreign keys are on: child rows cascade and chats.concept_id is set to NULL.
      await driver.execute('DELETE FROM concept_maps');
    }
  }
  const steps = fts5Enabled(db)
    ? browserMigrations
    : browserMigrations.map((step) => (step.version === 2 ? { ...step, sql: FTS_SHIM } : step));
  await migrate(driver, steps);
  await persist(db);
}

export async function resetWasmSql(): Promise<void> {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  await withDatabaseLock(databaseLock, async () => {
    const fresh = new SQL.Database();
    try { await migrateWasm(fresh); }
    finally { fresh.close(); }
  });
}

export async function openWasmSql(): Promise<SqlDriver> {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const load = async () => {
    const saved = await loadSaved();
    const db = saved ? new SQL.Database(new Uint8Array(saved)) : new SQL.Database();
    db.run('PRAGMA foreign_keys = ON;');
    return db;
  };
  const withDatabase = <T>(work: (db: Database) => Promise<T>): Promise<T> =>
    withDatabaseLock(databaseLock, async () => {
      const db = await load();
      try { return await work(db); }
      finally { db.close(); }
    });

  await withDatabase(migrateWasm);

  return {
    execute(sql, params) {
      return withDatabase(async (db) => {
        const result = await connection(db).execute(sql, params);
        await persist(db);
        return result;
      });
    },
    select<T>(sql: string, params?: SqlValue[]) {
      return withDatabase((db) => connection(db).select<T>(sql, params));
    },
    transaction<T>(fn: (tx: SqlDriver) => Promise<T>) {
      return withDatabase(async (db) => {
        const result = await connection(db).transaction(fn);
        await persist(db);
        return result;
      });
    },
  };
}

function connection(database: Database): SqlDriver {
  let inTransaction = false;
  const driver: SqlDriver = {
    async execute(sql, params = []) {
      database.run(convert(sql), params as SqlValue[]);
      const rowsAffected = database.getRowsModified();
      const idRows = database.exec('SELECT last_insert_rowid() AS id');
      return { rowsAffected, lastInsertId: Number(idRows[0]?.values[0]?.[0] ?? 0) };
    },
    async select<T>(sql: string, params: SqlValue[] = []) {
      const stmt = database.prepare(convert(sql));
      try {
        stmt.bind(params as SqlValue[]);
        const rows: T[] = [];
        while (stmt.step()) rows.push(stmt.getAsObject() as T);
        return rows;
      } finally { stmt.free(); }
    },
    async transaction(fn) {
      if (inTransaction) return fn(driver);
      database.run('BEGIN IMMEDIATE');
      inTransaction = true;
      try {
        const result = await fn(driver);
        database.run('COMMIT');
        return result;
      } catch (error) {
        database.run('ROLLBACK');
        throw error;
      } finally { inTransaction = false; }
    },
  };
  return driver;
}
