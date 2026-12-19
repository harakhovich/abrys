export interface ContextConfig {
  recentMessages: number;
}

export const DEFAULT_RECENT_MESSAGES = 6;

/** Environment is supplied by the host; the core never reads process/Vite globals. */
export function readContextConfig(env: { CHAT_RECENT_MESSAGES?: string }): ContextConfig {
  const value = env.CHAT_RECENT_MESSAGES?.trim();
  if (!value) return { recentMessages: DEFAULT_RECENT_MESSAGES };
  const recentMessages = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(recentMessages) || recentMessages < 1) {
    throw new Error('CHAT_RECENT_MESSAGES must be a positive integer');
  }
  return { recentMessages };
}
