import { notifyKnowledge, type CoreCtx } from '../ctx';
import type { ModelRef } from '../llm/registry';
import { setSetting } from '../db/repos/settingsRepo';

export interface DefaultModelOptions {
  /** Identifier of the app-owned local provider. Its inventory lives outside the database. */
  localProviderId?: string;
  /** Model IDs installed on the local provider at the time of the call. */
  localModelIds?: readonly string[];
}

/** A global chat default does not replace explicit chat/project overrides. */
export async function setDefaultChatModel(ctx: CoreCtx, ref: ModelRef, options: DefaultModelOptions = {}): Promise<void> {
  if (options.localProviderId !== undefined && ref.providerId === options.localProviderId) {
    // The local inventory is authoritative and is not stored in the database.
    if (!options.localModelIds?.includes(ref.modelId)) throw new Error('chat model not available');
    await ctx.db.transaction((db) => setSetting(db, 'models.chat', ref));
    await notifyKnowledge(ctx, { kind: 'execution-changed', projectId: null });
    return;
  }
  await ctx.db.transaction(async (db) => {
    const [model] = await db.select<{ id: string }>(
      `SELECT m.model_id AS id FROM provider_models m JOIN providers p ON p.id=m.provider_id
       WHERE m.provider_id=$1 AND m.model_id=$2 AND p.enabled=1 AND m.purpose IN ('chat','any','fast')`,
      [ref.providerId, ref.modelId],
    );
    if (!model) throw new Error('chat model not available');
    await setSetting(db, 'models.chat', ref);
  });
  await notifyKnowledge(ctx, { kind: 'execution-changed', projectId: null });
}
