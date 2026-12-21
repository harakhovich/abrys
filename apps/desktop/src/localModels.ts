import {
  installedLocalModels,
  localInferenceAvailable,
  localProviderId,
} from './platform/localInference';

export { installLocalModel, searchLocalModels, type LocalCandidate, type InstallProgress } from './platform/localInference';

export const localAvailabilityKey = ['local-inference'] as const;
export const installedModelsKey = ['local-models'] as const;

export const canRunLocalModels = localInferenceAvailable;

export async function listInstalledModels(signal?: AbortSignal) {
  if (!await canRunLocalModels()) return [];
  return (await installedLocalModels(signal)).map(({ id, label }) => ({
    providerId: localProviderId, modelId: id, label,
  }));
}
