import type { SqlDriver } from './db/sqlDriver';
import type { FileStore } from './files/memoryFiles';
import type { ProviderRegistry } from './llm/registry';
import type { ContextConfig } from './context/config';

export interface CoreCtx {
  db: SqlDriver;
  providers: ProviderRegistry;
  files: FileStore;
  now: () => Date;
  /** Selected chat system prompt supplied by the host at composition. */
  chatSystemPrompt: string;
  config?: ContextConfig;
  extractPdf?: (bytes: Uint8Array, signal?: AbortSignal) => Promise<import('./materials/parse').PdfExtraction>;
  webSearch?: import('./web/search').WebSearch;
}

export function iso(ctx: CoreCtx): string {
  return ctx.now().toISOString();
}
