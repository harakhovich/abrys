import type {
  KnowledgeBuildChatContextInput,
  KnowledgeBuildMapInput,
  KnowledgeChatContextResult,
  KnowledgeEngine,
  KnowledgeEngineContext,
  KnowledgeGenerateNotesInput,
  KnowledgeGenerateNotesResult,
  KnowledgeGenerateSummaryInput,
  KnowledgeGraphPatch,
  KnowledgeSourceRef,
  KnowledgeSummaryDraft,
} from '@abrys/core';
import { sampleBatchSources } from './sampleData';

/**
 * A headless consumer of the public @abrys/core contract.
 * It uses no GUI, no database, and no provider.
 */
export async function runHeadlessKnowledgeClient(
  engine: KnowledgeEngine,
  ctx: KnowledgeEngineContext,
): Promise<{
  patch: KnowledgeGraphPatch;
  summary: KnowledgeSummaryDraft;
  notes: KnowledgeGenerateNotesResult;
  chatContext: KnowledgeChatContextResult;
}> {
  const mapInput: KnowledgeBuildMapInput = {
    projectContext: 'Interview preparation.',
    batch: sampleBatchSources,
    overview: [],
  };
  const summaryInput: KnowledgeGenerateSummaryInput = {
    cardId: 'performance',
    title: 'Performance',
    discussions: [{ summary: 'The tenure was corrected.', sources: [{ handle: 'b1' }] }],
  };
  const notesInput: KnowledgeGenerateNotesInput = {
    mode: 'plan',
    scope: { kind: 'project' },
    cardIds: ['performance'],
    connectionIds: [],
  };
  const chatInput: KnowledgeBuildChatContextInput = {
    origin: { kind: 'card', cardId: 'performance' },
    question: 'Was the tenure twelve months?',
  };
  const patch = await engine.buildMap(ctx, mapInput);
  const summary = await engine.generateSummary(ctx, summaryInput);
  const notes = await engine.generateNotes(ctx, notesInput);
  const chatContext = await engine.buildChatContext(ctx, chatInput);
  return { patch, summary, notes, chatContext };
}

const incompleteEngine = {
  buildMap: async (
    _ctx: KnowledgeEngineContext,
    _input: KnowledgeBuildMapInput,
  ): Promise<KnowledgeGraphPatch> => ({
    createCards: [],
    updateCards: [],
    createConnections: [],
    updateConnections: [],
  }),
};

// @ts-expect-error - The incomplete engine omits three functions.
export const incompleteAsEngine: KnowledgeEngine = incompleteEngine;

// A span needs both start and end. A half specified span must not compile.
const _halfSpan: KnowledgeSourceRef = {
  kind: 'message',
  chatId: null,
  threadId: 'thread-reader',
  messageId: 'message-reader-1',
  version: 'message-reader-1-v1',
  // @ts-expect-error - The span omits end.
  span: { start: 0 },
};

void _halfSpan;
