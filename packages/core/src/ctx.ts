import type { SqlDriver } from './db/sqlDriver';
import type { FileStore } from './files/memoryFiles';
import type { ProviderRegistry } from './llm/registry';
import type { ContextConfig } from './context/config';
import type { KnowledgeBuildChatContextFunction } from './knowledge/types';

export interface CoreCtx {
  db: SqlDriver;
  providers: ProviderRegistry;
  files: FileStore;
  now: () => Date;
  /** Selected chat system prompt supplied by the host at composition. */
  chatSystemPrompt: string;
  /** The host supplies trusted guidance to enable project memory writes. */
  projectMemoryWritePrompt?: string;
  /**
   * Trusted application memory write guidance. Absent or empty disables the
   * application memory tool. Only a trusted host may set this value.
   */
  applicationMemoryWritePrompt?: string;
  config?: ContextConfig;
  /**
   * Selected Knowledge chat-context builder supplied by the host at
   * composition. Absent disables Knowledge chat context. Core
   * never imports a learning engine.
   */
  buildKnowledgeChatContext?: KnowledgeBuildChatContextFunction;
  extractPdf?: (bytes: Uint8Array, signal?: AbortSignal) => Promise<import('./materials/parse').PdfExtraction>;
  webSearch?: import('./web/search').WebSearch;
}

export function iso(ctx: CoreCtx): string {
  return ctx.now().toISOString();
}
