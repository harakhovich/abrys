import {
  buildChatContext,
  buildMap,
  generateNotes,
  generateSummary,
  CHAT_SYSTEM_PROMPT,
} from 'virtual:abrys/vertical';

/** Keep every selected export reachable so the build must include it. */
export const selected = { buildMap, generateSummary, generateNotes, buildChatContext };
export const prompt = CHAT_SYSTEM_PROMPT;
globalThis.__abrysVerticalConsumer = { selected, prompt };
