import { UpdateError, updateManifestSchema, type UpdateBackend, type UpdateManifest } from '@abrys/core';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { Channel, invoke } from '@tauri-apps/api/core';

/**
 * Public manifest of the newest release (ADR-026 D1). `VITE_UPDATES_MANIFEST_URL` overrides it for
 * local verification against a local server; the CI overlay keeps the same URL in the plugin config.
 */
const UPDATE_MANIFEST_URL = import.meta.env.VITE_UPDATES_MANIFEST_URL
  || 'https://github.com/harakhovich/abrys/releases/latest/download/latest.json';

function darwinTarget(): string {
  if (!/Mac/.test(navigator.platform)) return 'darwin-universal';
  return navigator.userAgent.includes('arm64') ? 'darwin-aarch64' : 'darwin-x86_64';
}

function selectPlatform(manifest: UpdateManifest): { url: string; signature: string } | null {
  const target = darwinTarget();
  const direct = manifest.platforms[target];
  if (direct) return direct;
  // The universal build serves both architectures; any darwin entry is acceptable for macOS.
  const key = Object.keys(manifest.platforms).find((name) => name.startsWith('darwin-'));
  return key ? manifest.platforms[key] ?? null : null;
}

function rethrow(error: unknown, fallback: 'network' | 'install'): UpdateError {
  if (error instanceof UpdateError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/signature|lattice/i.test(message)) return new UpdateError('signature', message);
  if (/network|connect|timeout|abort|check failed|download failed/i.test(message)) return new UpdateError('network', message);
  return new UpdateError(fallback, message);
}

interface UpdateDownloadEvent {
  event: 'Started' | 'Progress' | 'Finished';
  contentLength?: number | null;
  chunkLength?: number | null;
}

export const tauriUpdateBackend: UpdateBackend = {
  async fetchManifest(signal) {
    try {
      const response = await tauriFetch(UPDATE_MANIFEST_URL, { method: 'GET', signal });
      if (!response.ok) throw new UpdateError('network', `Manifest request failed with status ${response.status}`);
      const manifest = updateManifestSchema.parse(await response.json());
      if (!selectPlatform(manifest)) throw new UpdateError('generic', 'The release has no update artifact for this platform.');
      return manifest;
    } catch (error) {
      throw rethrow(error, 'network');
    }
  },

  async downloadAndInstall(onProgress, signal) {
    // The Rust command owns the platform flow: it fetches the newest update,
    // downloads it, verifies both signatures (minisign Ed25519 and ML-DSA-65),
    // and replaces the installed bundle. Progress streams over the channel.
    signal?.throwIfAborted();
    let downloaded = 0;
    let total: number | null = null;
    const channel = new Channel<UpdateDownloadEvent>();
    channel.onmessage = (message) => {
      if (message.event === 'Started') total = message.contentLength ?? null;
      else if (message.event === 'Progress') downloaded += message.chunkLength ?? 0;
      onProgress?.({ downloaded, total });
    };
    try {
      await invoke('download_and_install_verified', { onEvent: channel });
    } catch (error) {
      throw rethrow(error, 'install');
    }
  },

  async restartToInstall() {
    try {
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    } catch (error) {
      throw rethrow(error, 'install');
    }
  },
};
