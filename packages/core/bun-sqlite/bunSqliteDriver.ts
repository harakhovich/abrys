import { Database } from 'bun:sqlite';
import type { SqlDriver, SqlValue } from '../src/db/sqlDriver';

/** $1..$n → ?1..?n. bun:sqlite understands numbered parameters. */
export function toBunParams(sql: string): string {
  return sql.replace(/\$(\d+)/g, '?$1');
}

export function bunSqliteDriver(path = ':memory:'): SqlDriver {
  const db = new Database(path, { create: true, strict: true });
  db.exec('PRAGMA foreign_keys = ON;');
  try {
    db.exec('PRAGMA journal_mode = WAL;');
  } catch {
    // :memory: databases stay on the memory journal.
  }
  let depth = 0;
  const driver: SqlDriver = {
    async execute(sql, params = []) {
      const r = db.prepare(toBunParams(sql)).run(...(params as SqlValue[]));
      return { rowsAffected: r.changes, lastInsertId: Number(r.lastInsertRowid) };
    },
    async select<T>(sql: string, params: SqlValue[] = []) {
      return db.prepare(toBunParams(sql)).all(...params) as T[];
    },
    async transaction(fn) {
      if (depth > 0) return fn(driver);
      depth++;
      db.exec('BEGIN IMMEDIATE');
      try {
        const r = await fn(driver);
        db.exec('COMMIT');
        return r;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      } finally {
        depth--;
      }
    },
  };
  return driver;
}
