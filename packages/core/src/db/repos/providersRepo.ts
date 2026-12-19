import type { SqlDriver } from '../sqlDriver';

export interface ProviderRecord {
  id: string;
  kind: string;
  displayName: string;
  baseUrl: string;
  configJson: string;
  enabled: boolean;
  hasSecret: boolean;
  sort: number;
}

export interface ProviderModelRecord {
  providerId: string;
  modelId: string;
  label: string;
  purpose: 'chat' | 'fast' | 'embedding' | 'any';
  capabilitiesJson: string;
}

export interface ConfiguredModel {
  providerId: string;
  modelId: string;
  label: string;
  purpose: 'chat' | 'fast' | 'embedding' | 'any';
  providerName: string;
  providerKind: string;
  baseUrl: string;
}

/** Settings show all saved models, including embeddings and disabled providers. */
export async function listConfiguredModels(db: SqlDriver): Promise<ConfiguredModel[]> {
  return db.select<ConfiguredModel>(
    `SELECT pm.provider_id AS providerId, pm.model_id AS modelId, pm.label,
            pm.purpose,
            p.display_name AS providerName, p.kind AS providerKind, p.base_url AS baseUrl
     FROM provider_models pm JOIN providers p ON p.id = pm.provider_id
     ORDER BY p.sort, pm.label, p.display_name`,
  );
}

export async function upsertProvider(
  db: SqlDriver,
  input: {
    id: string;
    kind: string;
    displayName: string;
    baseUrl: string;
    configJson?: string;
    enabled?: boolean;
    hasSecret?: boolean;
    sort?: number;
    now: string;
  },
): Promise<void> {
  await db.execute(
    `INSERT INTO providers (id, kind, display_name, base_url, config_json, enabled, has_secret, sort, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)
     ON CONFLICT(id) DO UPDATE SET
       kind=excluded.kind, display_name=excluded.display_name, base_url=excluded.base_url,
       config_json=excluded.config_json, enabled=excluded.enabled, has_secret=excluded.has_secret,
       sort=excluded.sort, updated_at=excluded.updated_at`,
    [
      input.id,
      input.kind,
      input.displayName,
      input.baseUrl,
      input.configJson ?? '{}',
      (input.enabled ?? true) ? 1 : 0,
      (input.hasSecret ?? false) ? 1 : 0,
      input.sort ?? 0,
      input.now,
    ],
  );
}

export async function replaceModels(
  db: SqlDriver,
  providerId: string,
  models: Array<Omit<ProviderModelRecord, 'providerId'>>,
): Promise<void> {
  await db.execute('DELETE FROM provider_models WHERE provider_id = $1', [providerId]);
  for (const model of models) {
    await db.execute(
      `INSERT INTO provider_models (provider_id, model_id, label, purpose, capabilities_json)
       VALUES ($1,$2,$3,$4,$5)`,
      [providerId, model.modelId, model.label, model.purpose, model.capabilitiesJson],
    );
  }
}

export async function listProviders(db: SqlDriver): Promise<ProviderRecord[]> {
  const rows = await db.select<{
    id: string;
    kind: string;
    display_name: string;
    base_url: string;
    config_json: string;
    enabled: number;
    has_secret: number;
    sort: number;
  }>('SELECT * FROM providers ORDER BY sort, display_name');
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    displayName: r.display_name,
    baseUrl: r.base_url,
    configJson: r.config_json,
    enabled: r.enabled === 1,
    hasSecret: r.has_secret === 1,
    sort: r.sort,
  }));
}

export async function listSelectableModels(
  db: SqlDriver,
): Promise<Array<{ providerId: string; modelId: string; label: string }>> {
  const rows = await db.select<{ provider_id: string; model_id: string; label: string }>(
    `SELECT pm.provider_id, pm.model_id, pm.label
     FROM provider_models pm
     JOIN providers p ON p.id = pm.provider_id
     WHERE p.enabled = 1 AND pm.purpose IN ('chat','any','fast')
     ORDER BY p.sort, pm.label`,
  );
  return rows.map((row) => ({ providerId: row.provider_id, modelId: row.model_id, label: row.label }));
}

export async function setLastTest(db: SqlDriver, id: string, json: string, now: string): Promise<void> {
  await db.execute('UPDATE providers SET last_test_json=$2, updated_at=$3 WHERE id=$1', [id, json, now]);
}
