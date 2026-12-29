/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MOCK: string;
  readonly VITE_KNOWLEDGE_MAP_FIXTURE?: string;
  readonly CHAT_RECENT_MESSAGES?: string;
  readonly LLM_MAX_OUTPUT_TOKENS?: string;
}

declare module 'virtual:abrys/vertical' {
  import type { KnowledgeEngine } from '@abrys/core';

  /** Neutral prompt contract for the selected vertical folder. */
  export const CHAT_SYSTEM_PROMPT: string;
  /** Knowledge engine functions re-exported from the selected package. */
  export const buildMap: KnowledgeEngine['buildMap'];
  export const generateSummary: KnowledgeEngine['generateSummary'];
  export const generateNotes: KnowledgeEngine['generateNotes'];
  export const buildChatContext: KnowledgeEngine['buildChatContext'];
}

declare module '*.sql?raw' {
  const src: string;
  export default src;
}

declare module '*.wasm?url' {
  const src: string;
  export default src;
}
