import type {
  KnowledgeBuildChatContextInput,
  KnowledgeBuildMapInput,
  KnowledgeChatContextResult,
  KnowledgeEngine,
  KnowledgeEngineContext,
  KnowledgeGenerateNotesInput,
  KnowledgeGenerateNotesResult,
  KnowledgeGraphPatch,
  KnowledgeSourceRef,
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
  notes: KnowledgeGenerateNotesResult;
  chatContext: KnowledgeChatContextResult;
}> {
  const mapInput: KnowledgeBuildMapInput = {
    projectContext: 'Interview preparation.',
    batch: sampleBatchSources,
    overview: [],
  };
  const notesInput: KnowledgeGenerateNotesInput = {
    mode: 'plan',
    sources: sampleBatchSources,
    document: { objective: '', outline: [] },
  };
  const chatInput: KnowledgeBuildChatContextInput = {
    origin: { kind: 'card', cardId: 'performance' },
    question: 'Was the tenure twelve months?',
  };
  const patch = await engine.buildMap(ctx, mapInput);
  const notes = await engine.generateNotes(ctx, notesInput);
  const chatContext = await engine.buildChatContext(ctx, chatInput);
  return { patch, notes, chatContext };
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

// @ts-expect-error - The incomplete engine omits two functions.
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
