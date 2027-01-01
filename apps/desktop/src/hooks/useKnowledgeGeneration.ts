import { useCallback, useSyncExternalStore } from 'react';
import { knowledgeFor } from '../app';
import type { KnowledgeGenerationKind } from '../knowledgeScheduler';

export function useKnowledgeGeneration(projectId: string, kind: KnowledgeGenerationKind) {
  const subscribe = useCallback((listener: () => void) => knowledgeFor(projectId).subscribe(listener) ?? (() => {}), [projectId]);
  const snapshot = useCallback(() => knowledgeFor(projectId).generationStatus(kind), [projectId, kind]);
  return useSyncExternalStore(subscribe, snapshot);
}
