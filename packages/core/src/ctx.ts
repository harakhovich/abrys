import type { SqlDriver } from './db/sqlDriver';
import type { FileStore } from './files/memoryFiles';
import type { ProviderRegistry } from './llm/registry';
import type { ContextConfig } from './context/config';
import type { KnowledgeBuildChatContextFunction } from './knowledge/types';

export type KnowledgeActivity = Readonly<{
  kind: 'changed' | 'revoked'; projectId: string;
}> | Readonly<{
  kind: 'execution-changed'; projectId: string | null;
}> | Readonly<{
  kind: 'stream-start' | 'stream-end'; projectId: string | null; streamId: string;
}>;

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
  onKnowledgeActivity?: (activity: KnowledgeActivity) => Promise<void>;
  knowledgeChatContextEnabled?: () => Promise<boolean>;
  buildKnowledgeChatContext?: KnowledgeBuildChatContextFunction;
  extractPdf?: (bytes: Uint8Array, signal?: AbortSignal) => Promise<import('./materials/parse').PdfExtraction>;
  readPage?: import('./web/readUrl').ReadPage;
  webSearch?: import('./web/search').WebSearch;
}

export function iso(ctx: CoreCtx): string {
  return ctx.now().toISOString();
}

/** A host failure must not change a committed message or stop a chat. */
export async function notifyKnowledge(ctx: CoreCtx, activity: KnowledgeActivity): Promise<void> {
  try {
    await ctx.onKnowledgeActivity?.(activity);
  } catch {
    // A later catch-up compares the stored source versions.
  }
}
