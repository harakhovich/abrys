import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../', import.meta.url));
const inference = {
  repository: 'https://github.com/harakhovich/abrys-inference.git',
  version: 'v0.1.0',
  commit: 'a782886cc2a0eca346ba44fbbd8525dd5a6ec7e6',
};
const [mode, ...args] = process.argv.slice(2);
if (process.platform !== 'darwin' || process.arch !== 'arm64' || !['dev', 'build'].includes(mode)) {
  throw new Error('Run tauri:mlx dev or tauri:mlx build on an Apple Silicon Mac.');
}

function run(command, args, capture = false, env = process.env) {
  const result = spawnSync(command, args, {
    cwd: app, encoding: 'utf8', stdio: ['inherit', capture ? 'pipe' : 'inherit', 'inherit'], env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.signal ?? result.status}).`);
  return result.stdout?.trim() ?? '';
}

function verifyCheckout(path) {
  const commit = run('git', ['-C', path, 'rev-parse', 'HEAD'], true);
  if (commit !== inference.commit) {
    throw new Error(`Expected Abrys Inference ${inference.version} at ${inference.commit}, but found ${commit} in ${path}.`);
  }
}

function pinnedCheckout() {
  const cache = join(app, 'src-tauri/target/abrys-inference');
  const path = join(cache, inference.commit);
  if (!existsSync(path)) {
    mkdirSync(cache, { recursive: true });
    const temporary = mkdtempSync(join(cache, 'clone-'));
    try {
      run('git', ['clone', '--quiet', '--depth', '1', '--branch', inference.version, inference.repository, temporary]);
      verifyCheckout(temporary);
      try {
        renameSync(temporary, path);
      } catch (error) {
        // Another build can publish the same checkout first.
        if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
      }
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }
  verifyCheckout(path);
  return path;
}

let products = process.env.ABRYS_INFERENCE_PRODUCTS;
if (!products) {
  const workspace = process.env.ABRYS_INFERENCE_SOURCE ?? pinnedCheckout();
  const swiftArgs = ['build', '--package-path', join(resolve(workspace), 'native'), '--force-resolved-versions', '-c', 'release'];
  for (const product of ['abrys-models', 'abrys-worker']) run('swift', [...swiftArgs, '--product', product]);
  products = run('swift', [...swiftArgs, '--show-bin-path'], true);
}
products = resolve(products);

const stage = join(app, 'src-tauri/.inference');
mkdirSync(stage, { recursive: true });
const executables = ['abrys-models', 'abrys-worker'];
const bundles = readdirSync(products).filter((name) => name.endsWith('.bundle'));
if (!bundles.includes('mlx-swift_Cmlx.bundle')) throw new Error('The MLX Metal resource bundle is missing.');
const scan = executables.flatMap((name) => ['--scan-executable', join(products, name)]);
const libraries = run('xcrun', ['swift-stdlib-tool', '--print', '--platform', 'macosx', ...scan], true)
  .split('\n').filter(Boolean);
const identity = process.env.APPLE_SIGNING_IDENTITY || '-';
const signOptions = identity === '-' ? ['--timestamp=none'] : ['--timestamp', '--options', 'runtime'];
for (const file of [...executables, ...bundles, ...libraries]) {
  const target = join(stage, basename(file));
  cpSync(file.startsWith('/') ? file : join(products, file), target, { recursive: true, dereference: true });
  run('codesign', ['--force', '--sign', identity, ...signOptions, target]);
}

const resources = Object.fromEntries([...executables, ...bundles, ...libraries.map((file) => basename(file))]
  .map((file) => [`.inference/${file}`, `inference/${file}`]));
const config = JSON.stringify({ bundle: { resources, macOS: { minimumSystemVersion: '14.0' } } });
run('bun', ['run', '--bun', 'tauri', mode, '--config', config, ...args], false, { ...process.env, APPLE_SIGNING_IDENTITY: identity });
