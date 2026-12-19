import { iso, type CoreCtx } from '../ctx';
import { getSetting, setSetting } from '../db/repos/settingsRepo';
import type { UpdateManifest } from './manifest';
import { isOlderThan, parseVersion } from './version';

/**
 * Contract for the transport that fetches, verifies and installs an update (ADR-026 D3).
 * Two implementations exist: the Tauri updater adapter and the browser-demo mock.
 * Rules stay in core; every effect belongs to the adapter.
 */
export interface UpdateBackend {
  fetchManifest(signal?: AbortSignal): Promise<UpdateManifest>;
  /** Download, verify the package signature and replace the installed app. Resolves when the new version is ready to start on the next restart. */
  downloadAndInstall(onProgress: ((progress: UpdateProgress) => void) | null, signal?: AbortSignal): Promise<void>;
  /** Relaunch the process so the new version takes over. Must not throw on a successful relaunch. */
  restartToInstall(): Promise<void>;
}

export interface UpdateProgress {
  /** Bytes received so far; null when the transport cannot measure them. */
  downloaded: number | null;
  total: number | null;
}

/** Why a backend failure happened; the UI maps each code to an i18n string. */
export type UpdateErrorCode = 'network' | 'signature' | 'install' | 'generic';

export class UpdateError extends Error {
  readonly code: UpdateErrorCode;
  constructor(code: UpdateErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export type UpdateDecision =
  | { kind: 'upToDate' }
  | { kind: 'available'; version: string; buildDate: string | null }
  | { kind: 'forced'; version: string; buildDate: string | null; mandatory: boolean; messageKey: string };

const AUTO_DOWNLOAD_KEY = 'updates.autoDownload';
const LAST_CHECK_KEY = 'updates.lastCheckAt';

export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface UpdateSettings {
  autoDownload: boolean;
  lastCheckAt: string | null;
}

export async function readUpdateSettings(ctx: CoreCtx): Promise<UpdateSettings> {
  const [autoDownload, lastCheckAt] = await Promise.all([
    getSetting<boolean>(ctx.db, AUTO_DOWNLOAD_KEY),
    getSetting<string>(ctx.db, LAST_CHECK_KEY),
  ]);
  return { autoDownload: autoDownload === true, lastCheckAt: lastCheckAt ?? null };
}

export async function setAutoDownload(ctx: CoreCtx, enabled: boolean): Promise<void> {
  await setSetting(ctx.db, AUTO_DOWNLOAD_KEY, enabled);
}

/** The startup check runs at most once per day. Manual checks are never gated. */
export function shouldAutoCheck(now: Date, lastCheckAt: string | null): boolean {
  if (!lastCheckAt) return true;
  const last = Date.parse(lastCheckAt);
  return Number.isNaN(last) || now.getTime() - last >= UPDATE_CHECK_INTERVAL_MS;
}

async function markChecked(ctx: CoreCtx): Promise<void> {
  await setSetting(ctx.db, LAST_CHECK_KEY, iso(ctx));
}

/** Fetch the manifest and decide whether an update applies. Records the check time only when the manifest arrived. */
export async function checkForUpdate(
  ctx: CoreCtx,
  backend: UpdateBackend,
  currentVersion: string,
  signal?: AbortSignal,
): Promise<UpdateDecision> {
  const manifest = await backend.fetchManifest(signal);
  const decision = evaluateUpdate(currentVersion, manifest);
  await markChecked(ctx);
  return decision;
}

/** Apply the kill-switch policy from the manifest first, then the plain version comparison (ADR-026 D8). */
export function evaluateUpdate(currentVersion: string, manifest: UpdateManifest): UpdateDecision {
  if (!parseVersion(manifest.version)) throw new Error(`Invalid manifest version: ${manifest.version}`);
  const kill = manifest.kill_switch;
  if (kill && isOlderThan(currentVersion, kill.min_version)) {
    return { kind: 'forced', version: manifest.version, buildDate: manifest.build_date ?? null, mandatory: kill.mandatory, messageKey: kill.message };
  }
  if (isOlderThan(currentVersion, manifest.version)) {
    return { kind: 'available', version: manifest.version, buildDate: manifest.build_date ?? null };
  }
  return { kind: 'upToDate' };
}

/** Auto-download applies when the user enabled it, and always for a mandatory kill switch. */
export function shouldAutoDownload(decision: UpdateDecision, autoDownload: boolean): boolean {
  if (decision.kind === 'upToDate') return false;
  if (decision.kind === 'forced' && decision.mandatory) return true;
  return autoDownload;
}
