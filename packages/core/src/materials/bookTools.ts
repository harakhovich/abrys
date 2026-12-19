import type { CoreCtx } from '../ctx';
import { getProjectMaterial } from '../db/repos/materialsRepo';
import type { ToolCall, ToolDefinition } from '../llm/types';
import { explicitHybridSearch, hybridSearch, semanticSearch } from '../search/hybrid';
import { chatBook, documentAnchor, readPages, searchExactPages } from './reader';
import { estimateTokens } from '../context/tokens';

export interface BookScope {
  materialId: string;
  projectId: string;
  version: string | null;
  title: string;
}

export interface Passage extends BookScope {
  page: number;
  excerpt: string;
  marker: number;
  chunkId?: number;
}

export const BOOK_TOOL_CALLS = 4;
/** Minimum context budget needed before a book tool is invoked. */
export const BOOK_TOOL_MIN_BUDGET = 64;
export const BOOK_SEARCH_MODES = ['exact', 'keyword', 'semantic', 'hybrid'] as const;
export type BookSearchMode = (typeof BOOK_SEARCH_MODES)[number];

const readPagesDefinition: ToolDefinition = {
  name: 'read_pages',
  description: 'Read one to three consecutive pages or sections in the current book. Page numbers start at 1.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['from', 'to'],
    properties: { from: { type: 'integer', minimum: 1 }, to: { type: 'integer', minimum: 1 } },
  },
};

const searchDocumentDefinition: ToolDefinition = {
  name: 'search_document',
  description: 'Find passages in the current book.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['query'],
    properties: { query: { type: 'string', minLength: 1, maxLength: 300 } },
  },
};

const mainSearchDocumentDefinition: ToolDefinition = {
  ...searchDocumentDefinition,
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['query', 'mode'],
    properties: {
      query: { type: 'string', minLength: 1, maxLength: 300 },
      mode: { type: 'string', enum: [...BOOK_SEARCH_MODES] },
    },
  },
};

export const bookDefinitions: ToolDefinition[] = [
  readPagesDefinition,
  searchDocumentDefinition,
];

export const mainBookDefinitions: ToolDefinition[] = [
  readPagesDefinition,
  mainSearchDocumentDefinition,
];

export function bookDefinitionsFor(mainBookChat: boolean): ToolDefinition[] {
  return mainBookChat ? mainBookDefinitions : bookDefinitions;
}

export async function bookScope(ctx: CoreCtx, chatId: string, threadId: string) {
  const anchor = await documentAnchor(ctx.db, threadId);
  const chat = chatId ? await chatBook(ctx.db, chatId) : undefined;
  const book =
    anchor ??
    (chat?.title && chat.projectId
      ? { title: chat.title, materialId: chat.id, projectId: chat.projectId, version: chat.version }
      : null);
  const current = book && (await getProjectMaterial(ctx.db, book.projectId, book.materialId).catch(() => null));
  return {
    anchor,
    bound: Boolean(anchor || chat),
    book: current && current.blobSha256 === book?.version ? book : null,
  };
}

export function bookTools(ctx: CoreCtx, scope: BookScope, chatId: string, threadId: string, passages: Passage[], mainBookChat = false) {
  let index = 100;
  const { materialId, projectId, version, title } = scope;
  return async (call: ToolCall, budget: number, signal?: AbortSignal) => {
    signal?.throwIfAborted();
    if (budget < BOOK_TOOL_MIN_BUDGET) return 'budget';
    if (call.arguments.length > 2000) return 'invalid_call';
    const args = (() => {
      try {
        return JSON.parse(call.arguments);
      } catch {
        return null;
      }
    })();
    if (!args || typeof args !== 'object' || Array.isArray(args)) return 'invalid_call';
    const keys = Object.keys(args).sort().join(',');
    const fields = Object.keys(args).length;
    const available = async () => {
      const { book } = await bookScope(ctx, chatId, threadId);
      return book?.materialId === materialId && book.projectId === projectId && book.version === version;
    };
    let pages: { page: number; text: string }[];
    if (call.name === 'read_pages' && fields === 2 && keys === 'from,to') {
      const { from, to } = args;
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from || to - from > 2)
        return 'invalid_range';
      if (!(await available())) return 'source_unavailable';
      pages = await readPages(ctx.db, materialId, from, to);
      if (pages.length !== to - from + 1) return 'page_unavailable';
    } else if (call.name === 'search_document' && typeof args.query === 'string' && args.query.trim() && args.query.length <= 300 &&
      ((mainBookChat && fields === 2 && keys === 'mode,query' && BOOK_SEARCH_MODES.includes(args.mode)) ||
        (!mainBookChat && fields === 1 && keys === 'query'))) {
      if (mainBookChat && args.mode !== 'hybrid' && args.mode !== 'keyword' && args.mode !== 'exact' && args.mode !== 'semantic') return 'mode_unavailable';
      if (!(await available())) return 'source_unavailable';
      if (args.mode === 'exact') {
        pages = await searchExactPages(ctx.db, materialId, args.query, 5, signal);
      } else if (args.mode === 'semantic') {
        const result = await semanticSearch(ctx, {
          projectId,
          materialId,
          query: args.query,
          k: 5,
          ...(signal ? { signal } : {}),
        });
        if (result.status === 'semantic_unavailable') return 'semantic_unavailable';
        if (result.status === 'search_failed') return 'search_failed';
        pages = result.hits.map((hit) => ({ page: hit.pageStart, text: hit.text }));
      } else if (args.mode === 'hybrid') {
        const result = await explicitHybridSearch(ctx, {
          projectId,
          materialId,
          query: args.query,
          k: 5,
          ...(signal ? { signal } : {}),
        });
        if (result.status === 'semantic_unavailable') return 'semantic_unavailable';
        if (result.status === 'search_failed') return 'search_failed';
        pages = result.hits.map((hit) => ({ page: hit.pageStart, text: hit.text }));
      } else {
        const { hits } = await hybridSearch(ctx, {
          projectId,
          materialId,
          query: args.query,
          k: 5,
          ...(args.mode === 'keyword' ? { mode: 'keyword' as const } : {}),
          ...(signal ? { signal } : {}),
        });
        pages = hits.map((hit) => ({ page: hit.pageStart, text: hit.text }));
      }
      if (!pages.length) return 'no_matches';
    } else return 'invalid_call';
    signal?.throwIfAborted();
    if (!(await available())) return 'source_unavailable';
    const result = [];
    for (const { page, text } of pages) {
      const item = text.trim() ? { source: '[S' + index + ']', title, page, text } : { page, status: 'no_text' };
      if (estimateTokens(JSON.stringify([...result, item])) > Math.min(6000, budget)) {
        if (!result.length) return 'budget';
        result.push({ status: 'budget' });
        break;
      }
      result.push(item);
      if (text.trim()) passages.push({ materialId, projectId, version, title, page, excerpt: text, marker: index++ });
    }
    return JSON.stringify(result);
  };
}
