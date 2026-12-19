import type { SqlDriver } from './sqlDriver';

/** Run `fn` inside a transaction. Nested calls join the current transaction (driver-defined). */
export function tx<R>(db: SqlDriver, fn: (tx: SqlDriver) => Promise<R>): Promise<R> {
  return db.transaction(fn);
}
