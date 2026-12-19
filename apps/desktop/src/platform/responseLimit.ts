/** Vite replaces this non-secret setting at dev startup / frontend build time. */
export function parseResponseTokenLimit(raw: string | undefined): number | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  const limit = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(limit) || limit <= 0) {
    throw new Error('LLM_MAX_OUTPUT_TOKENS must be empty or a positive integer.');
  }
  return limit;
}
