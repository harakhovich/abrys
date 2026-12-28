import type { SqlDriver } from '../db/sqlDriver';
import type { ContextSnapshot } from './assembleContext';

export async function saveSnapshot(
  db: SqlDriver,
  messageId: string,
  model: string,
  snapshot: ContextSnapshot,
  now: string,
): Promise<void> {
  const layersJson = JSON.stringify({
    retrieval: snapshot.retrieval,
    layers: snapshot.layers,
    dropped: snapshot.dropped,
    ...(snapshot.memory ? { memory: snapshot.memory } : {}),
  });
  await db.execute(
    `INSERT INTO context_snapshots (message_id, model, budget_input, reserve_output, used_tokens, layers_json, dropped_json, compacted, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT(message_id) DO UPDATE SET
       model=excluded.model, budget_input=excluded.budget_input, reserve_output=excluded.reserve_output,
       used_tokens=excluded.used_tokens, layers_json=excluded.layers_json, dropped_json=excluded.dropped_json,
       compacted=excluded.compacted, created_at=excluded.created_at`,
    [
      messageId,
      model,
      snapshot.budgetInput,
      snapshot.reserveOutput,
      snapshot.usedTokens,
      layersJson,
      JSON.stringify(snapshot.dropped),
      snapshot.compacted ? 1 : 0,
      now,
    ],
  );
}

export async function readSnapshot(db: SqlDriver, messageId: string): Promise<ContextSnapshot | null> {
  const rows = await db.select<{
    budget_input: number;
    reserve_output: number;
    used_tokens: number;
    layers_json: string;
    compacted: number;
  }>('SELECT budget_input, reserve_output, used_tokens, layers_json, compacted FROM context_snapshots WHERE message_id = $1', [
    messageId,
  ]);
  const row = rows[0];
  if (!row) return null;
  const parsed = JSON.parse(row.layers_json) as Pick<ContextSnapshot, 'retrieval' | 'layers' | 'dropped'> & { memory?: ContextSnapshot['memory'] };
  return {
    budgetInput: row.budget_input,
    reserveOutput: row.reserve_output,
    usedTokens: row.used_tokens,
    compacted: row.compacted === 1,
    retrieval: parsed.retrieval,
    layers: parsed.layers,
    dropped: parsed.dropped,
    ...(parsed.memory ? { memory: parsed.memory } : {}),
  };
}
