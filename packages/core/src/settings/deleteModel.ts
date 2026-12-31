import { notifyKnowledge, type CoreCtx } from '../ctx';
import type { SqlDriver } from '../db/sqlDriver';
import type { ModelRef } from '../llm/registry';
import { projectOverrides } from '../llm/modelOverrides';
import { deleteSetting, getSetting, setSetting } from '../db/repos/settingsRepo';
import { retrySecretDeletions, SECRET_CLEANUP_KEY } from './secretCleanup';

const roles = ['chat', 'thread', 'fast', 'embedding'] as const;
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));

/** An installed local model that can serve as a chat fallback. */
export interface LocalModelFallback {
  localProviderId: string;
  /** Installed local model IDs in inventory order, excluding any deleted model. */
  modelIds: readonly string[];
}

/** Remote-first chat fallback. When no eligible remote remains and a local
 *  fallback is given, the first installed local candidate wins. */
async function chatModelFallback(db: SqlDriver, local?: LocalModelFallback): Promise<ModelRef | null> {
  const [remote] = await db.select<ModelRef>(
    `SELECT m.provider_id AS providerId, m.model_id AS modelId FROM provider_models m JOIN providers p ON p.id=m.provider_id
     WHERE p.enabled=1 AND m.purpose IN ('chat','any') ORDER BY p.sort, m.label, p.id LIMIT 1`,
  );
  if (remote) return remote;
  const [modelId] = local?.modelIds ?? [];
  return modelId !== undefined && local ? { providerId: local.localProviderId, modelId } : null;
}

/** Clear role settings, the chat fallback, and chat/project references to one
 *  model. The caller owns the transaction and the model-specific cleanup.
 *  Running it twice is safe: an absent reference is left untouched. */
async function reconcileReferences(db: SqlDriver, ref: ModelRef, local?: LocalModelFallback): Promise<void> {
  const matches = (value: unknown) => record(value) && value.providerId === ref.providerId && value.modelId === ref.modelId;
  const stripRef = (value: unknown) => {
    if (!record(value) || !matches(value.ref)) return value;
    const next = { ...value };
    delete next.ref;
    return Object.keys(next).length ? next : null;
  };
  for (const role of roles) {
    if (!matches(await getSetting(db, `models.${role}`))) continue;
    await deleteSetting(db, `models.${role}`);
    if (role === 'chat') {
      const fallback = await chatModelFallback(db, local);
      if (fallback) await setSetting(db, 'models.chat', fallback);
    }
  }
  const chats = await db.select<{ id: string; raw: string }>('SELECT id, model_override AS raw FROM chats WHERE model_override IS NOT NULL');
  for (const chat of chats) {
    try {
      const current: unknown = JSON.parse(chat.raw);
      const next = stripRef(current);
      if (next !== current) await db.execute('UPDATE chats SET model_override=$2 WHERE id=$1', [chat.id, next ? JSON.stringify(next) : null]);
    } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  }
  const projects = await db.select<{ id: string; raw: string }>('SELECT id, model_overrides_json AS raw FROM projects WHERE model_overrides_json IS NOT NULL');
  for (const project of projects) {
    try {
      const current: unknown = projectOverrides(project.raw);
      if (!record(current)) continue;
      const next = { ...current };
      let changed = false;
      for (const role of roles) {
        const cleared = stripRef(current[role]);
        if (cleared === current[role]) continue;
        changed = true;
        if (cleared === null) delete next[role]; else next[role] = cleared;
      }
      if (changed) await db.execute('UPDATE projects SET model_overrides_json=$2 WHERE id=$1', [project.id, Object.keys(next).length ? JSON.stringify(next) : null]);
    } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  }
  await db.execute('UPDATE projects SET default_provider_id=NULL, default_model=NULL WHERE default_provider_id=$1 AND default_model=$2', [ref.providerId, ref.modelId]);
}

/** Delete one saved model; shared connections and credentials stay until the last model. */
export async function deleteConfiguredModel(
  ctx: CoreCtx,
  ref: ModelRef,
  deleteSecret: (providerId: string) => Promise<void>,
  local?: LocalModelFallback,
): Promise<void> {
  const cleanupId = await ctx.db.transaction(async (db) => {
    const [found] = await db.select<{ hasSecret: number }>(
      `SELECT p.has_secret AS hasSecret FROM provider_models m JOIN providers p ON p.id=m.provider_id
       WHERE m.provider_id=$1 AND m.model_id=$2`, [ref.providerId, ref.modelId],
    );
    if (!found) throw new Error('model not found');
    const [count] = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM provider_models WHERE provider_id=$1', [ref.providerId]);
    const cleanupId = count?.n === 1 && found.hasSecret ? ref.providerId : null;
    if (cleanupId) {
      const pending = (await getSetting<string[]>(db, SECRET_CLEANUP_KEY)) ?? [];
      await setSetting(db, SECRET_CLEANUP_KEY, [...new Set([...pending, cleanupId])]);
    }
    await db.execute('DELETE FROM provider_models WHERE provider_id=$1 AND model_id=$2', [ref.providerId, ref.modelId]);
    await reconcileReferences(db, ref, local);
    if (count?.n === 1) await db.execute('DELETE FROM providers WHERE id=$1', [ref.providerId]);
    return cleanupId;
  });
  await ctx.providers.reload();
  await notifyKnowledge(ctx, { kind: 'execution-changed', projectId: null });
  if (cleanupId) await retrySecretDeletions(ctx, deleteSecret, [cleanupId]);
}

export interface DeleteLocalModelOptions extends LocalModelFallback {
  /** Remove the model files. The native side reports busy while files are in use. */
  removeFiles: (modelId: string) => Promise<{ removed: boolean }>;
}

/** Delete one installed local model.
 *
 * File removal runs before the database transaction, so a database failure
 * after removal is safe to retry: the native removal is idempotent and the
 * reconciliation is idempotent. An already-absent model is a completed no-op.
 * It never writes a provider row or a secret for the local provider. */
export async function deleteLocalModel(ctx: CoreCtx, modelId: string, options: DeleteLocalModelOptions): Promise<void> {
  await options.removeFiles(modelId);
  const ref: ModelRef = { providerId: options.localProviderId, modelId };
  await ctx.db.transaction((db) => reconcileReferences(db, ref, options));
  await ctx.providers.reload();
  await notifyKnowledge(ctx, { kind: 'execution-changed', projectId: null });
}