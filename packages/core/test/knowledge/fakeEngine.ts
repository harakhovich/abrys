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
  KnowledgeSummaryDraft,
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

  async generateSummary(
    _ctx: KnowledgeEngineContext,
    input: KnowledgeGenerateSummaryInput,
  ): Promise<KnowledgeSummaryDraft> {
    return {
      markdown: `# ${input.title}`,
      openQuestions: [],
      sources: input.discussions.flatMap((discussion) => discussion.sources),
    };
  },

  async generateNotes(
    _ctx: KnowledgeEngineContext,
    input: KnowledgeGenerateNotesInput,
  ): Promise<KnowledgeGenerateNotesResult> {
    if (input.mode === 'plan') {
      return { mode: 'plan', items: [] };
    }
    if (input.mode === 'section') {
      return {
        mode: 'section',
        section: {
          key: input.item.key,
          title: input.item.title,
          markdown: '',
          cardIds: input.item.cardIds,
          connectionIds: input.item.connectionIds,
          citations: {},
        },
      };
    }
    return { mode: 'complete', sections: [] };
  },

  async buildChatContext(
    _ctx: KnowledgeEngineContext,
    input: KnowledgeBuildChatContextInput,
  ): Promise<KnowledgeChatContextResult> {
    return { context: input.question, sources: [] };
  },
} satisfies KnowledgeEngine;
