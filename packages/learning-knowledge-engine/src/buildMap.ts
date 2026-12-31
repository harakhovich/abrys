import type { KnowledgeBuildMapInput, KnowledgeEngineContext, KnowledgeGraphPatch } from '@abrys/core';
import { exploreMap } from './exploreMap';

export function buildMap(ctx: KnowledgeEngineContext, input: KnowledgeBuildMapInput): Promise<KnowledgeGraphPatch> {
  if (!input.catalogue) return Promise.reject(new Error('The map input requires an authorized catalogue.'));
  return exploreMap(ctx, { ...input, catalogue: input.catalogue });
}
