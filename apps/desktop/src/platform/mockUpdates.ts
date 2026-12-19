import type { UpdateBackend, UpdateManifest } from '@abrys/core';

/** One step per ~20% so the demo progress bar moves like a real download. */
const PROGRESS_STEPS = 5;

export const MOCK_UPDATE_MANIFEST: UpdateManifest = {
  version: '0.2.0',
  pub_date: '2026-12-18T01:30:00Z',
  build_date: '2026-12-18',
  commit: 'mock0000',
  notes: 'Practice build for the browser demo.',
  platforms: { 'darwin-aarch64': { signature: 'mock-signature', url: 'https://example.com/mock.app.tar.gz' } },
};

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); reject(signal?.reason ?? new Error('aborted')); };
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

export const mockUpdateBackend: UpdateBackend = {
  async fetchManifest(signal) {
    await wait(600, signal);
    return structuredClone(MOCK_UPDATE_MANIFEST);
  },

  async downloadAndInstall(onProgress, signal) {
    for (let step = 1; step <= PROGRESS_STEPS; step += 1) {
      await wait(300, signal);
      onProgress?.({ downloaded: step / PROGRESS_STEPS, total: 1 });
    }
  },

  async restartToInstall() { /* The demo has nothing to relaunch. */ },
};
