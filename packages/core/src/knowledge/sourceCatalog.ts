import type {
  KnowledgeSourceExcerpt,
  KnowledgeSourceHandle,
  KnowledgeSourceRef,
  KnowledgeSourceSelection,
} from './types';
import type { KnowledgeSource } from './sources';
import { selectKnowledgeQuote } from './sources';
import type { KnowledgePassageSource } from './materialSources';

/**
 * Per-run source catalog for Knowledge V1, task T06b.
 *
 * A catalog holds only excerpts that verified resolvers
 * already authorized. It stores original locators in core
 * only. Each handle includes the run ID. A handle from
 * an older run stays unknown in a new catalog. Identical
 * locators share one handle. An unknown handle returns
 * null. A quote narrows the stored excerpt. It never
 * broadens a material span.
 */

export type KnowledgeCatalogSource = KnowledgeSource | KnowledgePassageSource;

export type KnowledgeSourceCatalog = Readonly<{
  register: (source: KnowledgeCatalogSource) => KnowledgeSourceHandle;
  excerpt: (handle: KnowledgeSourceHandle) => KnowledgeSourceExcerpt | null;
  resolve: (selection: KnowledgeSourceSelection) => KnowledgeSourceRef | null;
  readonly size: number;
}>;

type CatalogEntry = Readonly<{
  ref: KnowledgeSourceRef;
  text: string;
  role: KnowledgeSourceExcerpt['role'];
}>;

function copyRef(ref: KnowledgeSourceRef): KnowledgeSourceRef {
  if (ref.kind === 'message') {
    return {
      kind: 'message',
      chatId: ref.chatId,
      threadId: ref.threadId,
      messageId: ref.messageId,
      version: ref.version,
      ...(ref.span ? { span: { start: ref.span.start, end: ref.span.end } } : {}),
    };
  }
  return {
    kind: 'passage',
    materialId: ref.materialId,
    version: ref.version,
    page: ref.page,
    span: { start: ref.span.start, end: ref.span.end },
  };
}

function locatorKey(ref: KnowledgeSourceRef): string {
  if (ref.kind === 'message') {
    return JSON.stringify([
      'message',
      ref.chatId,
      ref.threadId,
      ref.messageId,
      ref.version,
      ref.span ? [ref.span.start, ref.span.end] : null,
    ]);
  }
  return JSON.stringify([
    'passage',
    ref.materialId,
    ref.version,
    ref.page,
    [ref.span.start, ref.span.end],
  ]);
}

export function createKnowledgeSourceCatalog(runId: string): KnowledgeSourceCatalog {
  if (typeof runId !== 'string' || runId.trim().length === 0) {
    throw new Error('runId is required');
  }
  const byHandle = new Map<KnowledgeSourceHandle, CatalogEntry>();
  const byLocator = new Map<string, KnowledgeSourceHandle>();
  let next = 0;

  return {
    get size() {
      return byHandle.size;
    },

    register(source: KnowledgeCatalogSource): KnowledgeSourceHandle {
      const key = locatorKey(source.ref);
      const existing = byLocator.get(key);
      if (existing !== undefined) return existing;
      next += 1;
      const handle = `${runId}:s${next}` as KnowledgeSourceHandle;
      byLocator.set(key, handle);
      byHandle.set(handle, {
        ref: copyRef(source.ref),
        text: source.text,
        role: source.role,
      });
      return handle;
    },

    excerpt(handle: KnowledgeSourceHandle): KnowledgeSourceExcerpt | null {
      const entry = byHandle.get(handle);
      if (!entry) return null;
      return { handle, text: entry.text, role: entry.role };
    },

    resolve(selection: KnowledgeSourceSelection): KnowledgeSourceRef | null {
      if (!selection || typeof selection.handle !== 'string') return null;
      const entry = byHandle.get(selection.handle);
      if (!entry) return null;
      if (selection.quote === undefined) return copyRef(entry.ref);
      if (typeof selection.quote !== 'string' || selection.quote.length === 0) return null;
      const match = selectKnowledgeQuote(entry.text, selection.quote, entry.ref.span);
      if (!match) return null;
      if (entry.ref.kind === 'message') {
        return {
          kind: 'message',
          chatId: entry.ref.chatId,
          threadId: entry.ref.threadId,
          messageId: entry.ref.messageId,
          version: entry.ref.version,
          span: match.span,
        };
      }
      return {
        kind: 'passage',
        materialId: entry.ref.materialId,
        version: entry.ref.version,
        page: entry.ref.page,
        span: match.span,
      };
    },
  };
}
