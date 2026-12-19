// Builds the tauri config overlay used by the Desktop builds workflow (ADR-026 D2).
//
// Usage: bun scripts/ci/tauri-ci-config.mjs <version> [updater]
//   <version>  the release version, e.g. 2026.1218.421
//   [updater]  pass "updater" to include the updater settings from tauri.updater.conf.json
// Prints the merged overlay JSON on stdout.
import { readFileSync } from 'node:fs';

const [version, updater] = process.argv.slice(2);
if (!version) throw new Error('Usage: bun scripts/ci/tauri-ci-config.mjs <version> [updater]');

let base = {};
if (updater === 'updater') {
  base = JSON.parse(readFileSync(new URL('../../apps/desktop/src-tauri/tauri.updater.conf.json', import.meta.url), 'utf8'));
}

// Top-level `version` overrides the app version for this build.
console.log(JSON.stringify({ version, ...base }, null, 2));
