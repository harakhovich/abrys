import type { Message } from '../domain/types';

/** Rough token estimate. Per-message overhead matches the reference assembler. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5) + 4;
}

/** Character estimate without the per-message overhead (M07 invariant). */
export function countTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}

/** Estimate the text visible in one conversation, excluding API framing,
 * inactive versions and other threads. A streamed preview replaces its stored
 * message, whose persisted content can run ahead of the smooth text reveal. */
export function estimateThreadTokens(
  messages: readonly Pick<Message, 'id' | 'threadId' | 'content' | 'isActiveVersion'>[],
  threadId: string,
  live?: { messageId: string; text: string },
): number {
  return messages.reduce((total, message) => {
    if (message.threadId !== threadId || !message.isActiveVersion) return total;
    return total + countTokens(live?.messageId === message.id ? live.text : message.content);
  }, 0);
}
