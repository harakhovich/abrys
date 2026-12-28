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
  /**
   * Trusted project memory write guidance. Absent or empty disables the
   * project memory tool. Hosts must not set this until T6 and T7 pass.
   */
  projectMemoryWritePrompt?: string;
  /**
   * Trusted application memory write guidance. Absent or empty disables the
   * application memory tool. Only a trusted host may set this value.
   */
  applicationMemoryWritePrompt?: string;
  config?: ContextConfig;
  extractPdf?: (bytes: Uint8Array, signal?: AbortSignal) => Promise<import('./materials/parse').PdfExtraction>;
  webSearch?: import('./web/search').WebSearch;
}

export function iso(ctx: CoreCtx): string {
  return ctx.now().toISOString();
}
