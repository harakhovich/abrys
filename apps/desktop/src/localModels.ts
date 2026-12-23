import {
  installedLocalModels,
  localInferenceAvailable,
  localProviderId,
  type LocalCandidate,
} from './platform/localInference';

export { installLocalModel, localProviderId, removeLocalModel, searchLocalModels, type LocalCandidate, type InstallProgress } from './platform/localInference';

export const localAvailabilityKey = ['local-inference'] as const;
export const installedModelsKey = ['local-models'] as const;

export type InstalledModel = {
  providerId: string;
  modelId: string;
  label: string;
  repository: string;
  revision: string;
};

export const canRunLocalModels = localInferenceAvailable;

export async function listInstalledModels(signal?: AbortSignal): Promise<InstalledModel[]> {
  if (!await canRunLocalModels()) return [];
  return (await installedLocalModels(signal)).map(({ id, label, repository, revision }) => ({
    providerId: localProviderId, modelId: id, label, repository, revision,
  }));
}

// Identity is the repository and the exact revision, never the display label.
// A candidate with a different revision is a different install.
export function isInstalledCandidate(candidate: LocalCandidate, installed: readonly InstalledModel[]): boolean {
  return installed.some((model) =>
    model.repository === candidate.repository && model.revision === candidate.revision);
}
