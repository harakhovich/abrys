/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MOCK: string;
  readonly CHAT_RECENT_MESSAGES?: string;
  readonly LLM_MAX_OUTPUT_TOKENS?: string;
}

declare module '*.sql?raw' {
  const src: string;
  export default src;
}

declare module '*.wasm?url' {
  const src: string;
  export default src;
}
