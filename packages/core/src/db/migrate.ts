import type { SqlDriver } from './sqlDriver';
import { splitSql } from './splitSql';

export interface MigrationStep {
  version: number;
  sql: string;
}

/**
 * Apply pending migrations. Idempotent: versions already in schema_migrations are skipped.
 * The SQL files themselves create schema_migrations; this function records the version after each file.
 */
export async function migrate(db: SqlDriver, steps: readonly MigrationStep[]): Promise<void> {
  const ordered = [...steps].sort((a, b) => a.version - b.version);
  const exists = await db.select<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
  );
  const applied = new Set<number>();
  if (exists.length > 0) {
    const rows = await db.select<{ version: number }>('SELECT version FROM schema_migrations');
    for (const row of rows) applied.add(row.version);
  }

  for (const step of ordered) {
    if (applied.has(step.version)) continue;
    const statements = splitSql(step.sql);
    await db.transaction(async (tx) => {
      for (const statement of statements) await tx.execute(statement);
      await tx.execute('INSERT INTO schema_migrations (version, applied_at) VALUES ($1, $2)', [
        step.version,
        new Date().toISOString(),
      ]);
    });
  }
}
