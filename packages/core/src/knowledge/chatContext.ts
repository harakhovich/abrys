import type { CoreCtx } from '../ctx';
import type { SqlDriver } from '../db/sqlDriver';
import { getChat } from '../db/repos/chatsRepo';
import type { ModelCapabilities } from '../llm/types';
import { getKnowledgeSummary } from './cardSummary';
import { getKnowledgeChatOrigin } from './chatOrigin';
import {
  buildKnowledgeModelReads,
  createKnowledgeModelRun,
} from './modelReads';
import {
  checkKnowledgeScopedSourcesCurrent,
  loadKnowledgeMaterialPolicies,
} from './scopedSources';
import { knowledgeSourceRefKey } from './sourceState';
import { listKnowledgeCards, listActiveKnowledgeConnections } from './storage';
import type {
  KnowledgeBuildChatContextInput,
  KnowledgeChatContextOrigin,
  KnowledgeChatContextResult,
  KnowledgeConnection,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeModelCompletion,
} from './types';

/**
 * Knowledge chat context for one turn.
 *
 * The host injects one selected engine function through
 * CoreCtx. Core never imports a learning engine. The
 * loader reads the stored origin for the current chat,
 * checks it against the current project, reads one
 * project snapshot, and gives the engine scoped reads
 * over that snapshot. Reads expose source handles only.
 * Fresh summaries come from getKnowledgeSummary. A
 * missing, stale, foreign, moved, or deleted origin
 * returns null. The caller adds no synthetic message.
 * The result is synthetic context only. It is not a
 * user message. It writes no memory.
 *
 * Immediately before the loader returns, it rechecks
 * the chat project, the stored origin, the fresh
 * summaries, and every source the engine opened
 * against the snapshot material policies. A narrowed
 * or replaced policy returns null.
 */

export type KnowledgeChatContextLoadInput = Readonly<{
  chatId: string | null;
  projectId: string | null;
  userText: string;
  caps: ModelCapabilities;
  signal?: AbortSignal;
}>;

type FreshSummary = Readonly<{
  cardId: string;
  markdown: string;
}>;

const noCompletion: KnowledgeModelCompletion = async () => {
  throw new Error('Knowledge chat context must not call a model completion.');
};

function throwIfAborted(signal: AbortSignal | undefined): void {
  signal?.throwIfAborted();
}

function sameOrigin(left: KnowledgeChatContextOrigin, right: KnowledgeChatContextOrigin): boolean {
  if (left.kind !== right.kind) return false;
  return left.kind === 'card'
    ? left.cardId === (right.kind === 'card' ? right.cardId : '')
    : left.connectionId === (right.kind === 'connection' ? right.connectionId : '');
}

function originCardIds(origin: KnowledgeChatContextOrigin, connections: readonly KnowledgeConnection[]): string[] {
  if (origin.kind === 'card') return [origin.cardId];
  const connection = connections.find((candidate) => candidate.id === origin.connectionId);
  if (!connection) return [];
  return connection.fromId === connection.toId ? [connection.fromId] : [connection.fromId, connection.toId];
}

async function collectFreshSummaries(
  db: SqlDriver,
  projectId: string,
  cardIds: readonly string[],
  signal: AbortSignal | undefined,
): Promise<FreshSummary[]> {
  const summaries: FreshSummary[] = [];
  for (const cardId of cardIds) {
    try {
      const result = await getKnowledgeSummary(db, projectId, cardId, { signal });
      if (result.status === 'fresh') {
        summaries.push({ cardId: result.cardId, markdown: result.summary.markdown });
      }
    } catch {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    }
  }
  return summaries;
}

function sameFreshSummaries(left: readonly FreshSummary[], right: readonly FreshSummary[]): boolean {
  return left.length === right.length
    && left.every((summary, index) => {
      const other = right[index];
      return other !== undefined && other.cardId === summary.cardId && other.markdown === summary.markdown;
    });
}

function budgetsFor(caps: ModelCapabilities): KnowledgeEngineBudgets {
  return {
    inputTokens: Math.min(8000, Math.max(1024, Math.floor(caps.contextWindow / 2))),
    outputTokens: 512,
    maxReadCalls: 40,
    maxReadTextChars: 24000,
  };
}

function isUsableResult(result: KnowledgeChatContextResult): boolean {
  if (typeof result.context !== 'string' || result.context.trim().length === 0) return false;
  if (!Array.isArray(result.sources)) return false;
  return result.clarificationQuestion === undefined
    || (typeof result.clarificationQuestion === 'string' && result.clarificationQuestion.trim().length > 0);
}

export async function loadKnowledgeChatContext(
  ctx: CoreCtx,
  input: KnowledgeChatContextLoadInput,
): Promise<KnowledgeChatContextResult | null> {
  const buildChatContext = ctx.buildKnowledgeChatContext;
  if (!buildChatContext) return null;
  if (!input.chatId || !input.projectId || input.userText.trim().length === 0) return null;
  const signal = input.signal;
  const chatId = input.chatId;
  const projectId = input.projectId;
  try {
    throwIfAborted(signal);
    const stored = await getKnowledgeChatOrigin(ctx.db, chatId, { signal });
    if (stored.status !== 'available') return null;
    const chat = await getChat(ctx.db, chatId);
    if (!chat || chat.projectId !== projectId) return null;
    const origin = stored.origin;
    const snapshot = await ctx.db.transaction(async (tx) => ({
      cards: await listKnowledgeCards(tx, projectId),
      connections: await listActiveKnowledgeConnections(tx, projectId),
    }));
    throwIfAborted(signal);
    const materialPolicies = await loadKnowledgeMaterialPolicies(ctx.db, projectId, { signal });
    throwIfAborted(signal);
    const freshSummaries = await collectFreshSummaries(
      ctx.db,
      projectId,
      originCardIds(origin, snapshot.connections),
      signal,
    );
    const budgets = budgetsFor(input.caps);
    const run = createKnowledgeModelRun();
    const engineContext: KnowledgeEngineContext = {
      reads: buildKnowledgeModelReads({
        db: ctx.db,
        projectId,
        signal,
        budgets,
        snapshot,
        run,
      }),
      complete: noCompletion,
      budgets,
      ...(signal ? { signal } : {}),
    };
    const engineInput: KnowledgeBuildChatContextInput = {
      origin,
      question: input.userText,
      ...(freshSummaries.length > 0 ? { freshSummaries } : {}),
    };
    const result = await buildChatContext(engineContext, engineInput);
    if (!isUsableResult(result)) return null;

    // Guard ownership and evidence immediately before return.
    throwIfAborted(signal);
    const currentChat = await getChat(ctx.db, chatId);
    if (!currentChat || currentChat.projectId !== projectId) return null;
    const current = await getKnowledgeChatOrigin(ctx.db, chatId, { signal });
    if (current.status !== 'available' || !sameOrigin(current.origin, origin)) return null;
    const currentSummaries = await collectFreshSummaries(
      ctx.db,
      projectId,
      originCardIds(origin, snapshot.connections),
      signal,
    );
    if (!sameFreshSummaries(freshSummaries, currentSummaries)) return null;
    if (run.usedRefs.size > 0
      && !(await checkKnowledgeScopedSourcesCurrent(
        ctx.db, projectId, run.usedRefs.values(), materialPolicies, { signal },
      ))) {
      return null;
    }
    for (const source of result.sources) {
      if (typeof source.handle !== 'string' || source.handle.length === 0) return null;
      const ref = run.handleRef.get(source.handle);
      if (!ref || !run.usedRefs.has(knowledgeSourceRefKey(ref))) return null;
    }
    return result;
  } catch {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return null;
  }
}
