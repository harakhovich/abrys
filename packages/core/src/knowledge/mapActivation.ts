import type { SqlDriver } from '../db/sqlDriver';
import { sha256Hex } from '../domain/ulid';

const activation = 'map-activation';
const lease = 'map-executor';
const leaseMs = 120_000;

export async function activateKnowledgeMap(db: SqlDriver, projectId: string): Promise<void> {
  await db.execute(
    `INSERT INTO knowledge_state (project_id, state_key, revision, payload_json)
     SELECT id, $2, 1, '{}' FROM projects WHERE id = $1
     ON CONFLICT (project_id, state_key) DO NOTHING`,
    [projectId, activation],
  );
}

export async function listActivatedKnowledgeMaps(db: SqlDriver): Promise<readonly string[]> {
  const [store] = await db.select<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'knowledge_state'",
  );
  if (!store) return [];
  const rows = await db.select<{ project_id: string }>(
    'SELECT project_id FROM knowledge_state WHERE state_key = $1 ORDER BY project_id',
    [activation],
  );
  return rows.map(({ project_id }) => project_id);
}

export async function reserveKnowledgeMap(
  db: SqlDriver, projectId: string, owner: string, now: number,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(
      `INSERT INTO knowledge_state (project_id, state_key, revision, payload_json)
       SELECT id, $2, 1, json_object('owner', $3, 'until', $4) FROM projects WHERE id = $1
       ON CONFLICT (project_id, state_key) DO UPDATE SET revision = knowledge_state.revision + 1,
         payload_json = excluded.payload_json
       WHERE json_extract(knowledge_state.payload_json, '$.owner') = $3
         OR json_extract(knowledge_state.payload_json, '$.until') <= $5`,
      [projectId, lease, owner, now + leaseMs, now],
    );
    return ownsKnowledgeMap(tx, projectId, owner, now);
  });
}

export async function ownsKnowledgeMap(db: SqlDriver, projectId: string, owner: string, now: number): Promise<boolean> {
  const rows = await db.select<{ owned: number }>(
    `SELECT 1 AS owned FROM knowledge_state WHERE project_id = $1 AND state_key = $2
     AND json_extract(payload_json, '$.owner') = $3 AND json_extract(payload_json, '$.until') > $4`,
    [projectId, lease, owner, now],
  );
  return rows.length > 0;
}

export async function releaseKnowledgeMap(db: SqlDriver, projectId: string, owner: string): Promise<void> {
  await db.execute(
    `DELETE FROM knowledge_state WHERE project_id = $1 AND state_key = $2
     AND json_extract(payload_json, '$.owner') = $3`,
    [projectId, lease, owner],
  );
}

const consentKey = 'map-background-consent';

export async function getKnowledgeMapBackgroundConsent(db: SqlDriver, projectId: string): Promise<string | null> {
  const rows = await db.select<{ binding: string | null }>(
    "SELECT json_extract(payload_json, '$.binding') AS binding FROM knowledge_state WHERE project_id = $1 AND state_key = $2",
    [projectId, consentKey],
  );
  return rows[0]?.binding ?? null;
}

export async function setKnowledgeMapBackgroundConsent(db: SqlDriver, projectId: string, binding: string | null): Promise<void> {
  if (!binding) {
    await db.execute('DELETE FROM knowledge_state WHERE project_id = $1 AND state_key = $2', [projectId, consentKey]);
    return;
  }
  await db.execute(
    `INSERT INTO knowledge_state (project_id, state_key, revision, payload_json) VALUES ($1, $2, 1, json_object('binding', $3))
     ON CONFLICT (project_id, state_key) DO UPDATE SET revision = knowledge_state.revision + 1, payload_json = excluded.payload_json`,
    [projectId, consentKey, binding],
  );
}

export async function getKnowledgeMapProviderBinding(db: SqlDriver, id: string, model: string) {
  const [row] = await db.select<{ kind: string; base_url: string; config_json: string; display_name: string }>(
    'SELECT kind, base_url, config_json, display_name FROM providers WHERE id = $1 AND enabled = 1', [id],
  );
  if (!row) return null;
  try {
    const endpoint = new URL(row.base_url);
    const binding = await sha256Hex(new TextEncoder().encode(JSON.stringify(['knowledge-map', id, model, row.kind, row.base_url, row.config_json])));
    return { binding, provider: row.display_name, host: endpoint.host, model };
  } catch {
    return null;
  }
}
