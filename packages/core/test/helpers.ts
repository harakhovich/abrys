import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bunSqliteDriver } from '../bun-sqlite/bunSqliteDriver';
import { migrate, type MigrationStep } from '../src/db/migrate';
import type { SqlDriver } from '../src/db/sqlDriver';
import type { CoreCtx } from '../src/ctx';
import { memoryFileStore } from '../src/files/memoryFiles';
import { MockProvider } from '../src/llm/mock';

export async function loadMigrations(): Promise<MigrationStep[]> {
  const dir = join(import.meta.dir, '../migrations');
  const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort();
  const steps: MigrationStep[] = [];
  for (const file of files) {
    steps.push({ version: Number(file.slice(0, 4)), sql: await readFile(join(dir, file), 'utf8') });
  }
  return steps;
}

export const TEST_CHAT_SYSTEM_PROMPT = 'Test chat system prompt.';

export async function testDb(): Promise<SqlDriver> {
  const db = bunSqliteDriver(':memory:');
  await migrate(db, await loadMigrations());
  return db;
}

export function testCtx(db: SqlDriver, opts?: { embedding?: boolean; tools?: boolean }): CoreCtx & { provider: MockProvider } {
  const registry = MockProvider.registry({ script: 'echo', ...(opts?.embedding === false ? { embedding: false } : {}), ...(opts?.tools ? { tools: true } : {}) });
  const provider = registry.get('mock') as MockProvider;
  return {
    db,
    providers: registry,
    files: memoryFileStore(),
    now: () => new Date('2026-04-01T12:00:00.000Z'),
    chatSystemPrompt: TEST_CHAT_SYSTEM_PROMPT,
    provider,
  };
}
