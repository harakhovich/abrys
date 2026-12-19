/** Semver-compatible version handling for the release scheme `2026.<MMDD>.<run-number>` (ADR-026 D2). */

const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;

export interface VersionParts {
  major: number;
  minor: number;
  patch: number;
}

/** Parse `major.minor.patch`. Prerelease and build metadata are ignored. Returns null for anything else, including four-part strings. */
export function parseVersion(value: string): VersionParts | null {
  const match = VERSION_PATTERN.exec(value.trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

/** Compare two versions part by part. Returns -1, 0 or 1; null when either version does not parse. */
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
  }
  return 0;
}

export function isOlderThan(a: string, b: string): boolean {
  const order = compareVersions(a, b);
  return order !== null && order < 0;
}
