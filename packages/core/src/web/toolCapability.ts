import type { CoreCtx } from '../ctx';
import type { LLMProvider, ModelCapabilities } from '../llm/types';

/** Legacy tools:false was a default, not a verified server capability. */
export async function checkSearchToolSupport(ctx: CoreCtx, provider: LLMProvider, model: string, signal?: AbortSignal, force = false): Promise<boolean> {
  const caps = provider.capabilities(model);
  if (!force && (caps.tools || caps.toolsVerified)) return caps.tools;
  if (!provider.testToolSupport) return false;
  const supported = await provider.testToolSupport(model, signal);
  signal?.throwIfAborted();
  const [row] = await ctx.db.select<{ capabilities_json: string }>('SELECT capabilities_json FROM provider_models WHERE provider_id=$1 AND model_id=$2', [provider.id, model]);
  const updated: ModelCapabilities = { ...(row ? JSON.parse(row.capabilities_json) as ModelCapabilities : caps), tools: supported, toolsVerified: true };
  if (row) {
    await ctx.db.execute('UPDATE provider_models SET capabilities_json=$3 WHERE provider_id=$1 AND model_id=$2', [provider.id, model, JSON.stringify(updated)]);
    await ctx.providers.reload();
  }
  return supported;
}
