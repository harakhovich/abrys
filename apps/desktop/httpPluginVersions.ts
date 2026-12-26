import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const packageName = '@tauri-apps/plugin-http';

export function checkHttpPluginVersions(): void {
  const searchPaths = createRequire(import.meta.url).resolve.paths(packageName) ?? [];
  const manifest = searchPaths
    .map((path) => join(path, packageName, 'package.json'))
    .find((path) => existsSync(path));
  if (!manifest) throw new Error(`Install ${packageName} before starting Abrys. Run bun install --frozen-lockfile.`);

  const { version: jsVersion } = JSON.parse(readFileSync(manifest, 'utf8')) as { version: string };
  const { dependencies } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
    dependencies: Record<string, string>;
  };
  const cargoManifest = readFileSync(new URL('./src-tauri/Cargo.toml', import.meta.url), 'utf8');
  const cargoLock = readFileSync(new URL('./src-tauri/Cargo.lock', import.meta.url), 'utf8');
  const rustPin = /^tauri-plugin-http\s*=\s*"=([^"]+)"/m.exec(cargoManifest)?.[1];
  const rustVersion = /^name = "tauri-plugin-http"\r?\nversion = "([^"]+)"/m.exec(cargoLock)?.[1];
  if (!rustVersion) throw new Error('Cargo.lock does not specify a tauri-plugin-http version.');
  if (rustPin !== rustVersion || dependencies[packageName] !== rustVersion) {
    throw new Error(`Pin both Tauri HTTP plugins to ${rustVersion} or update both manifests and lockfiles together.`);
  }
  if (jsVersion !== rustVersion) {
    throw new Error(
      `Tauri HTTP plugin versions must match. JavaScript uses ${jsVersion} and Rust uses ${rustVersion}. ` +
      'Run bun install --frozen-lockfile. If the versions still differ, update both plugin versions together.',
    );
  }
}
