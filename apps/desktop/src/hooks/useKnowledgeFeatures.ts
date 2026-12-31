import { useQuery } from '@tanstack/react-query';
import { readKnowledgeFeatures } from '../app';

export const knowledgeFeaturesQueryKey = ['profile', 'knowledge-features'] as const;

export function useKnowledgeFeatures() {
  return useQuery({ queryKey: knowledgeFeaturesQueryKey, queryFn: readKnowledgeFeatures });
}
