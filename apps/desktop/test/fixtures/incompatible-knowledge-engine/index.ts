import type { KnowledgeEngine, KnowledgeEngineContext } from '@abrys/core';

/** Test fixture only. This engine must not typecheck. */
export const buildMap = async (_ctx: KnowledgeEngineContext) => ({
  createCards: [],
  updateCards: [],
  createConnections: [],
  updateConnections: [],
});

/** Wrong return type. The shared contract requires a summary draft. */
export const generateSummary = async (_ctx: KnowledgeEngineContext): Promise<string> =>
  'not a draft';

export const incompatibleEngine = {
  buildMap,
  generateSummary,
} satisfies KnowledgeEngine;
