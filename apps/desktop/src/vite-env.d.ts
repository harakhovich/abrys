/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MOCK: string;
  readonly CHAT_RECENT_MESSAGES?: string;
  readonly LLM_MAX_OUTPUT_TOKENS?: string;
}

declare module 'virtual:abrys/vertical' {
  /** Neutral prompt contract for the selected vertical folder. */
  export const CHAT_SYSTEM_PROMPT: string;
  /** Optional localized project-context starter from the selected vertical. */
  export const PROJECT_CONTEXT_STARTERS: Partial<Record<'ru' | 'en' | 'cs', string>> | null;
}

declare module '*.sql?raw' {
  const src: string;
  export default src;
}

declare module '*.wasm?url' {
  const src: string;
  export default src;
}
