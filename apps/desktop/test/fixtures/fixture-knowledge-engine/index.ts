import type {
  KnowledgeBuildChatContextFunction,
  KnowledgeBuildMapFunction,
  KnowledgeEngine,
  KnowledgeGenerateNotesFunction,
  KnowledgeGenerateSummaryFunction,
} from '@abrys/core';

/** Test fixture only. It is not a production engine. */
export const FIXTURE_ENGINE_MARKER = 'FIXTURE_ENGINE_SENTINEL_7c4d2e';

export const buildMap: KnowledgeBuildMapFunction = async () => ({
  createCards: [],
  updateCards: [],
  createConnections: [],
  updateConnections: [],
});

export const generateSummary: KnowledgeGenerateSummaryFunction = async () => ({
  markdown: FIXTURE_ENGINE_MARKER,
  openQuestions: [],
  sources: [],
});

export const generateNotes: KnowledgeGenerateNotesFunction = async (_ctx, input) => {
  switch (input.mode) {
    case 'complete':
      return { mode: 'complete', sections: [] };
    case 'plan':
      return { mode: 'plan', items: [] };
    case 'section':
      return {
        mode: 'section',
        section: {
          key: 'fixture',
          title: FIXTURE_ENGINE_MARKER,
          markdown: FIXTURE_ENGINE_MARKER,
          cardIds: [],
          connectionIds: [],
          citations: {},
        },
      };
  }
};

export const buildChatContext: KnowledgeBuildChatContextFunction = async () => ({
  context: FIXTURE_ENGINE_MARKER,
  sources: [],
});

export const fixtureEngine = {
  buildMap,
  generateSummary,
  generateNotes,
  buildChatContext,
} satisfies KnowledgeEngine;
