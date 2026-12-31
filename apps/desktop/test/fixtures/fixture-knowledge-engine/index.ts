import type {
  KnowledgeBuildChatContextFunction,
  KnowledgeBuildMapFunction,
  KnowledgeEngine,
  KnowledgeGenerateNotesFunction,
} from '@abrys/core';

/** Test fixture only. It is not a production engine. */
export const FIXTURE_ENGINE_MARKER = 'FIXTURE_ENGINE_SENTINEL_7c4d2e';

export const buildMap: KnowledgeBuildMapFunction = async () => ({
  createCards: [],
  updateCards: [],
  createConnections: [],
  updateConnections: [],
});

export const generateNotes: KnowledgeGenerateNotesFunction = async (_ctx, input) => {
  switch (input.mode) {
    case 'plan':
      return { mode: 'plan', items: [] };
    case 'section':
      return {
        mode: 'section',
        section: {
          key: 'fixture',
          title: FIXTURE_ENGINE_MARKER,
          markdown: FIXTURE_ENGINE_MARKER,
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
  generateNotes,
  buildChatContext,
} satisfies KnowledgeEngine;
