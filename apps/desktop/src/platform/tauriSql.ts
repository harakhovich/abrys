import type { SqlDriver, SqlValue } from '@abrys/core';
import { invoke, isTauri } from '@tauri-apps/api/core';
import Database from '@tauri-apps/plugin-sql';

async function withNativeDatabaseLock<R>(work: () => Promise<R>): Promise<R> {
  if (!isTauri()) return work();
  const lease = await invoke<number>('lock_database');
  try { return await work(); }
  finally { await invoke('unlock_database', { lease }); }
}

const TRANSACTION_TIMEOUT_MS = 30_000;

class TransactionTimeoutError extends Error {
  constructor() {
    super(`Transaction callback timed out after ${TRANSACTION_TIMEOUT_MS}ms. Use its tx driver instead of awaiting ctx.db inside a transaction.`);
    this.name = 'TransactionTimeoutError';
  }
}

class TransactionClosedError extends Error {
  constructor() {
    super('This transaction handle has expired; start a new transaction instead.');
    this.name = 'TransactionClosedError';
  }
}

type TransactionScope = {
  open: boolean;
  timeout: TransactionTimeoutError | undefined;
  waiting: Set<(error: Error) => void>;
};

export async function openTauriSql(url = 'sqlite:abrys.db'): Promise<SqlDriver> {
  // The main window starts the upgrade on the persistent connection before opening this driver.
  // load() would replace that pool with the plugin's default multi-connection pool.
  const db = Database.get(url);
  let queue: Promise<unknown> = Promise.resolve();
  let active: TransactionScope | undefined;

  function enqueue<R>(run: () => Promise<R>): Promise<R> {
    const owner = active;
    if (owner?.timeout) return Promise.reject(owner.timeout);
    return new Promise<R>((resolve, reject) => {
      let cancelled = false;
      const cancel = (error: Error) => { cancelled = true; reject(error); };
      owner?.waiting.add(cancel);
      const pending = queue.then(async () => {
        owner?.waiting.delete(cancel);
        if (cancelled) return; // Never replay timed-out writes after ROLLBACK.
        try { resolve(await withNativeDatabaseLock(run)); }
        catch (error) { reject(error); }
      });
      queue = pending.then(() => undefined, () => undefined);
    });
  }

  async function execute(sql: string, params: SqlValue[] = []) {
    const result = await db.execute(sql, params);
    return { rowsAffected: result.rowsAffected, lastInsertId: result.lastInsertId };
  }

  return {
    execute: (sql, params) => enqueue(() => execute(sql, params)),
    select: <T>(sql: string, params: SqlValue[] = []) => enqueue(() => db.select<T[]>(sql, params)),
    transaction<R>(fn: (tx: SqlDriver) => Promise<R>): Promise<R> {
      return enqueue(async () => {
        await db.execute('BEGIN IMMEDIATE');
        const scope: TransactionScope = { open: true, timeout: undefined, waiting: new Set() };
        active = scope;
        const ensureOpen = () => { if (!scope.open) throw new TransactionClosedError(); };
        // A fresh lease per callback prevents late continuations from using a
        // closed transaction or writing into a different transaction later.
        const connection: SqlDriver = {
          async execute(sql, params) { ensureOpen(); return execute(sql, params); },
          async select<T>(sql: string, params: SqlValue[] = []) { ensureOpen(); return db.select<T[]>(sql, params); },
          async transaction(work) { ensureOpen(); return work(connection); },
        };
        let timer: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            const error = new TransactionTimeoutError();
            scope.open = false;
            scope.timeout = error;
            // Queueing alone cannot distinguish a captured ctx.db call from
            // another UI request. Cancel all requests queued during the expired
            // callback; otherwise its accidental writes could run after rollback.
            for (const cancel of scope.waiting) cancel(error);
            scope.waiting.clear();
            reject(error);
          }, TRANSACTION_TIMEOUT_MS);
        });
        try {
          const result = await Promise.race([Promise.resolve().then(() => fn(connection)), deadline]);
          clearTimeout(timer);
          scope.open = false;
          await db.execute('COMMIT');
          return result;
        } catch (error) {
          clearTimeout(timer);
          scope.open = false;
          // A lost connection may also make ROLLBACK fail; keep the first error.
          await db.execute('ROLLBACK').catch(() => undefined);
          throw error;
        } finally {
          clearTimeout(timer);
          scope.open = false;
          active = undefined;
        }
      });
    },
  };
}
