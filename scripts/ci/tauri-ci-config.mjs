// Builds the tauri config overlay used by the Desktop builds workflow (ADR-026 D2).
//
// Usage: bun scripts/ci/tauri-ci-config.mjs <version> [updater]
//   <version>  the release version, e.g. 2026.1218.421
//   [updater]  pass "updater" to include the updater settings from tauri.updater.conf.json
// Prints the merged overlay JSON on stdout.
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('../../apps/desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
const [version, updater] = process.argv.slice(2);
if (!version) throw new Error('Usage: bun scripts/ci/tauri-ci-config.mjs <version> [updater]');

let base = {};
if (updater === 'updater') {
  base = JSON.parse(readFileSync(new URL('../../apps/desktop/src-tauri/tauri.updater.conf.json', import.meta.url), 'utf8'));
}

console.log(JSON.stringify({
  ...base,
  productName: 'Abrys',
  mainBinaryName: 'abrys',
  identifier: 'app.abrys.desktop',
  version,
  bundle: {
    ...base.bundle,
    icon: config.bundle.icon.map((path) => path === 'icons/icon-dev.icns' ? 'icons/icon.icns' : path),
  },
}, null, 2));
