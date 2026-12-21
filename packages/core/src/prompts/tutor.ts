/** Legacy accessor for the host-supplied chat prompt. Profile values and locale do not change it. */
export function renderTutorSystemPrompt(chatSystemPrompt: string): string {
  if (typeof chatSystemPrompt !== 'string' || !chatSystemPrompt.trim()) {
    throw new Error('CoreCtx.chatSystemPrompt must be a non-empty string');
  }
  return chatSystemPrompt;
}
