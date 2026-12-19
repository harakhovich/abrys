export type SqlValue = string | number | null;

export interface SqlDriver {
  /** INSERT/UPDATE/DELETE/DDL. Placeholders are $1..$n. */
  execute(sql: string, params?: SqlValue[]): Promise<{ rowsAffected: number; lastInsertId?: number }>;
  select<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  /** Sequential work inside BEGIN IMMEDIATE … COMMIT / ROLLBACK. */
  transaction<R>(fn: (tx: SqlDriver) => Promise<R>): Promise<R>;
}
