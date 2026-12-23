import { beforeEach, expect, it, vi } from 'vitest';
import { isInstalledCandidate, listInstalledModels } from './localModels';

const native = vi.hoisted(() => ({
  isTauri: vi.fn(() => true),
  invoke: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: native.invoke,
  Channel: class { constructor(readonly onmessage: (event: unknown) => void) {} },
  isTauri: native.isTauri,
}));

const installed = [{
  id: 'qwen3-4b-4bit',
  label: 'Qwen3 4B (4-bit)',
  repository: 'mlx-community/Qwen3-4B-4bit',
  revision: '4dcb3d101c2a062e5c1d4bb173588c54ea6c4d25',
  contextWindow: 4096,
  maxOutputTokens: 1024,
}];

beforeEach(() => {
  native.isTauri.mockReset().mockReturnValue(true);
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command) => {
    if (command === 'local_inference_available') return true;
    if (command === 'local_inference_models') return { models: installed };
    throw new Error(`unexpected command ${command}`);
  });
});

it('maps the installed inventory and matches candidates by repository and revision', async () => {
  const models = await listInstalledModels();
  expect(models).toEqual([{
    providerId: 'abrys-local-mlx',
    modelId: 'qwen3-4b-4bit',
    label: 'Qwen3 4B (4-bit)',
    repository: 'mlx-community/Qwen3-4B-4bit',
    revision: '4dcb3d101c2a062e5c1d4bb173588c54ea6c4d25',
  }]);
  const candidate = {
    repository: 'mlx-community/Qwen3-4B-4bit',
    revision: '4dcb3d101c2a062e5c1d4bb173588c54ea6c4d25',
    label: 'Qwen3 4B',
    downloadBytes: 100,
  };
  // The same repository and revision is the same install, whatever the label.
  expect(isInstalledCandidate({ ...candidate, label: 'Different label' }, models)).toBe(true);
  // A different revision is a different install.
  expect(isInstalledCandidate({ ...candidate, revision: '73e3e38d981303bc594367cd910ea6eb48349da8' }, models)).toBe(false);
  // A different repository is a different install.
  expect(isInstalledCandidate({ ...candidate, repository: 'mlx-community/Qwen3-0.6B-4bit' }, models)).toBe(false);
});

it('returns an empty inventory when local inference is unavailable', async () => {
  native.isTauri.mockReturnValue(false);
  expect(await listInstalledModels()).toEqual([]);
  expect(native.invoke).not.toHaveBeenCalled();
});