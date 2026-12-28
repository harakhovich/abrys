import type { SqlDriver } from '../sqlDriver';

export const applicationMemoryKey = 'memory.application';

function checkKey(key: string) {
  if (key === applicationMemoryKey) throw new Error('Use the memory API for application memory');
}

export async function getSetting<T>(db: SqlDriver, key: string): Promise<T | null> {
  checkKey(key);
  const rows = await db.select<{ value_json: string }>('SELECT value_json FROM settings WHERE key = $1', [key]);
  const row = rows[0];
  if (!row) return null;
  return JSON.parse(row.value_json) as T;
}

export async function setSetting(db: SqlDriver, key: string, value: unknown): Promise<void> {
  checkKey(key);
  await db.execute(
    `INSERT INTO settings (key, value_json) VALUES ($1, $2)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
    [key, JSON.stringify(value)],
  );
}

export async function deleteSetting(db: SqlDriver, key: string): Promise<void> {
  checkKey(key);
  await db.execute('DELETE FROM settings WHERE key = $1', [key]);
}
