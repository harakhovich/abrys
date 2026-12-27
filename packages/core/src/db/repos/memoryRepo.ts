import type { MemoryScope } from '../../memory/rules';
import type { SqlDriver } from '../sqlDriver';
import { applicationMemoryKey } from './settingsRepo';

export async function memoryValue(db: SqlDriver, scope: MemoryScope): Promise<string | null> {
  if (scope.scope === 'application') {
    const [row] = await db.select<{ value_json: string }>(
      'SELECT value_json FROM settings WHERE key=$1', [applicationMemoryKey]);
    return row?.value_json ?? null;
  }
  const [row] = await db.select<{ memory_json: string }>(
    'SELECT memory_json FROM projects WHERE id=$1 AND archived=0', [scope.projectId]);
  if (!row) throw new Error('Project unavailable');
  return row.memory_json;
}

export async function replaceMemory(db: SqlDriver, scope: MemoryScope, before: string | null, after: string) {
  if (scope.scope === 'project') {
    return db.execute('UPDATE projects SET memory_json=$2 WHERE id=$1 AND archived=0 AND memory_json=$3',
      [scope.projectId, after, before]);
  }
  if (before === null) {
    return db.execute('INSERT INTO settings(key,value_json) VALUES($1,$2) ON CONFLICT(key) DO NOTHING',
      [applicationMemoryKey, after]);
  }
  return db.execute('UPDATE settings SET value_json=$2 WHERE key=$1 AND value_json=$3',
    [applicationMemoryKey, after, before]);
}
