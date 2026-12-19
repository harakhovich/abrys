import type { CoreCtx } from '../ctx';
import type { ModelRef } from '../llm/registry';
import { setSetting } from '../db/repos/settingsRepo';

/** A global chat default does not replace explicit chat/project overrides. */
export async function setDefaultChatModel(ctx: CoreCtx, ref: ModelRef): Promise<void> {
  await ctx.db.transaction(async (db) => {
    const [model] = await db.select<{ id: string }>(
      `SELECT m.model_id AS id FROM provider_models m JOIN providers p ON p.id=m.provider_id
       WHERE m.provider_id=$1 AND m.model_id=$2 AND p.enabled=1 AND m.purpose IN ('chat','any','fast')`,
      [ref.providerId, ref.modelId],
    );
    if (!model) throw new Error('chat model not available');
    await setSetting(db, 'models.chat', ref);
  });
}
