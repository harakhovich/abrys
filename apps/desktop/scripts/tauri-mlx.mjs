import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../', import.meta.url));
const inference = {
  releases: 'https://github.com/harakhovich/abrys-inference/releases/download',
  version: 'v0.1.1',
  sha256: 'bbae777b4eb7259da08e2f986fd207bcf683f778cc9190405b4d7261a1c4bdaa',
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

function sha256(path) {
  return run('shasum', ['-a', '256', path], true).split(/\s+/, 1)[0];
}

function releaseArchive(cache) {
  const name = `abrys-inference-${inference.version}-macos-arm64.tar.gz`;
  const archive = join(cache, name);
  if (existsSync(archive) && sha256(archive) === inference.sha256) return archive;

  const temporary = mkdtempSync(join(cache, 'download-'));
  try {
    const download = join(temporary, name);
    run('curl', [
      '--fail', '--silent', '--show-error', '--location', '--retry', '3',
      '--proto', '=https', '--proto-redir', '=https', '--output', download,
      `${inference.releases}/${inference.version}/${name}`,
    ]);
    const digest = sha256(download);
    if (digest !== inference.sha256) {
      throw new Error(`Abrys Inference ${inference.version} SHA-256 mismatch: expected ${inference.sha256}, found ${digest}.`);
    }
    renameSync(download, archive);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  return archive;
}

function localProducts(source) {
  const swiftArgs = ['build', '--package-path', join(resolve(source), 'native'), '--force-resolved-versions', '-c', 'release'];
  for (const executable of executables) run('swift', [...swiftArgs, '--product', executable]);
  return run('swift', [...swiftArgs, '--show-bin-path'], true);
}

function localLibraries(products) {
  const scan = executables.flatMap((name) => ['--scan-executable', join(products, name)]);
  return run('xcrun', ['swift-stdlib-tool', '--print', '--platform', 'macosx', ...scan], true)
    .split('\n').filter(Boolean);
}

function stageProducts(products, stage, fromRelease) {
  const entries = readdirSync(products);
  const bundles = entries.filter((name) => name.endsWith('.bundle'));
  if (!bundles.includes('mlx-swift_Cmlx.bundle')) throw new Error('The MLX Metal resource bundle is missing.');
  const libraries = fromRelease ? entries.filter((name) => name.endsWith('.dylib')) : localLibraries(products);

  const resources = {};
  for (const file of [...executables, ...bundles, ...libraries]) {
    const name = basename(file);
    const target = join(stage, name);
    cpSync(file.startsWith('/') ? file : join(products, file), target, { recursive: true, dereference: true });
    run('codesign', ['--force', '--sign', identity, ...signOptions, target]);
    resources[`.inference/${basename(stage)}/${name}`] = `inference/${name}`;
  }
  return resources;
}

const executables = ['abrys-models', 'abrys-worker'];
const identity = process.env.APPLE_SIGNING_IDENTITY || '-';
const signOptions = identity === '-' ? ['--timestamp=none'] : ['--timestamp', '--options', 'runtime'];
const localPath = process.env.ABRYS_INFERENCE_PRODUCTS
  || (process.env.ABRYS_INFERENCE_SOURCE ? localProducts(process.env.ABRYS_INFERENCE_SOURCE) : undefined);
const staging = join(app, 'src-tauri/.inference');
mkdirSync(staging, { recursive: true });
const stage = mkdtempSync(join(staging, 'products-'));
try {
  let products = localPath ? resolve(localPath) : undefined;
  if (!products) {
    const cache = join(app, 'src-tauri/target/abrys-inference');
    mkdirSync(cache, { recursive: true });
    products = join(stage, 'extract');
    mkdirSync(products);
    const archive = releaseArchive(cache);
    run('tar', ['-xzf', archive, '-C', products]);
  }
  const resources = stageProducts(products, stage, !localPath);
  const config = JSON.stringify({ bundle: { resources, macOS: { minimumSystemVersion: '14.0' } } });
  const devConfig = mode === 'dev' ? ['--config', 'src-tauri/tauri.dev.conf.json'] : [];
  run('bun', ['run', '--bun', 'tauri', mode, '--config', config, ...devConfig, ...args], false, { ...process.env, APPLE_SIGNING_IDENTITY: identity });
} finally {
  rmSync(stage, { recursive: true, force: true });
}
