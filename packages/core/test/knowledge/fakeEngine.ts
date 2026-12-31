import type {
  KnowledgeBuildChatContextInput,
  KnowledgeBuildMapInput,
  KnowledgeChatContextResult,
  KnowledgeEngine,
  KnowledgeEngineContext,
  KnowledgeGenerateNotesInput,
  KnowledgeNotesEngineContext,
  KnowledgeGenerateNotesResult,
  KnowledgeGraphPatch,
} from '../../src/index';
import { sampleGraphPatch } from './sampleData';

/** A complete fake engine. It returns minimal valid outputs. It calls no model or network. */
export const fakeKnowledgeEngine = {
  async buildMap(
    _ctx: KnowledgeEngineContext,
    _input: KnowledgeBuildMapInput,
  ): Promise<KnowledgeGraphPatch> {
    return sampleGraphPatch;
  },

  async generateNotes(
    _ctx: KnowledgeNotesEngineContext,
    input: KnowledgeGenerateNotesInput,
  ): Promise<KnowledgeGenerateNotesResult> {
    return input.mode === 'plan' ? { mode: 'plan', items: [] } : {
      mode: 'section', section: { ...input.item, markdown: '', citations: {} },
    };
  },

  async buildChatContext(
    _ctx: KnowledgeEngineContext,
    input: KnowledgeBuildChatContextInput,
  ): Promise<KnowledgeChatContextResult> {
    return { context: input.question, sources: [] };
  },
} satisfies KnowledgeEngine;
