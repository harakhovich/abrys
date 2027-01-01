// Opt-in native check for local model install, cancel, retry, and inventory.
// It launches a packaged app with a temporary HOME and a fixture server on 127.0.0.1.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const REPO = 'mlx-community/Qwen3-0.6B-8bit';
const REVISION = '73e3e38d981303bc594367cd910ea6eb48349da8';
const MODEL_ID = 'mlx-community-qwen3-0-6b-8bit-73e3e38d9813';
const MODEL_LABEL = 'Qwen3-0.6B-8bit';
const SHARD_ONE_PATH = 'model-00001-of-00002.safetensors';
const SHARD_TWO_PATH = 'model-00002-of-00002.safetensors';
const SHARD_ONE_SIZE = 9 * 1024 * 1024;
const SHARD_TWO_SIZE = 4 * 1024 * 1024;
const HELD_PREFIX_BYTES = 512 * 1024;
const STREAM_CHUNK_BYTES = 64 * 1024;
const DEAD_PROXY = 'http://127.0.0.1:9';
const UI_TIMEOUT_MS = 15_000;
const LAUNCH_TIMEOUT_MS = 25_000;
const CATALOG_TIMEOUT_MS = 25_000;
const INSTALL_TIMEOUT_MS = 30_000;
const FIXTURE_TIMEOUT_MS = 20_000;

const SHARDS: Record<string, Buffer> = {
  [SHARD_ONE_PATH]: Buffer.alloc(SHARD_ONE_SIZE, 0x51),
  [SHARD_TWO_PATH]: Buffer.alloc(SHARD_TWO_SIZE, 0xa2),
};
const SHARD_DIGESTS = new Map<string, string>();
for (const [name, body] of Object.entries(SHARDS)) {
  SHARD_DIGESTS.set(name, createHash('sha256').update(body).digest('hex'));
}
const FIXTURE_FILES: Record<string, Buffer> = {
  'config.json': Buffer.from('{"model_type":"qwen3"}\n'),
  'model.safetensors.index.json': Buffer.from(
    '{"metadata":{"total_size":13631488},"weight_map":{}}\n',
  ),
  'tokenizer.json': Buffer.from('{"version":"fixture"}\n'),
  'tokenizer_config.json': Buffer.from('{"model":"fixture"}\n'),
  ...SHARDS,
};

type TreeEntry = {
  type: string;
  path: string;
  size: number;
  lfs?: { oid: string; size: number; pointerSize: number };
};

function treeEntries(): TreeEntry[] {
  const entries: TreeEntry[] = [];
  for (const [path, body] of Object.entries(FIXTURE_FILES)) {
    const entry: TreeEntry = { type: 'file', path, size: body.length };
    const digest = SHARD_DIGESTS.get(path);
    if (digest) {
      entry.lfs = { oid: digest, size: body.length, pointerSize: 134 };
    }
    entries.push(entry);
  }
  entries.push({ type: 'file', path: 'README.md', size: 4 });
  return entries;
}

type FixtureState = {
  origin: string;
  requests: string[];
  unexpected: string[];
  shardOneRequests: number;
  shardTwoRequests: number;
  firstAttemptHeld: Promise<void>;
  firstAttemptClosed: Promise<void>;
  firstAttemptAborted: boolean;
  firstAttemptStreamCancelled: boolean;
  stop(): Promise<void>;
};

function fileResponse(body: Buffer): Response {
  return new Response(body, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(body.length),
    },
  });
}

function startFixture(): FixtureState {
  let resolveHeld: () => void = () => undefined;
  let resolveClosed: () => void = () => undefined;
  let releaseHeldStream: (() => void) | undefined;
  let heldResolved = false;
  let closedResolved = false;
  const state: FixtureState = {
    origin: '',
    requests: [],
    unexpected: [],
    shardOneRequests: 0,
    shardTwoRequests: 0,
    firstAttemptHeld: new Promise<void>((resolve) => { resolveHeld = resolve; }),
    firstAttemptClosed: new Promise<void>((resolve) => { resolveClosed = resolve; }),
    firstAttemptAborted: false,
    firstAttemptStreamCancelled: false,
    stop: async () => undefined,
  };

  function markHeld(): void {
    if (heldResolved) return;
    heldResolved = true;
    resolveHeld();
  }

  function markClosed(kind: 'aborted' | 'stream-cancelled'): void {
    if (kind === 'aborted') state.firstAttemptAborted = true;
    else state.firstAttemptStreamCancelled = true;
    if (!closedResolved) {
      closedResolved = true;
      resolveClosed();
    }
    releaseHeldStream?.();
  }

  function heldStream(body: Buffer): ReadableStream<Uint8Array> {
    let cancelled = false;
    const hold = new Promise<void>((resolve) => { releaseHeldStream = resolve; });
    return new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for (let offset = 0; offset < HELD_PREFIX_BYTES; offset += STREAM_CHUNK_BYTES) {
            if (cancelled) return;
            const end = Math.min(offset + STREAM_CHUNK_BYTES, HELD_PREFIX_BYTES, body.length);
            controller.enqueue(body.subarray(offset, end));
            await Bun.sleep(2);
          }
          if (cancelled) return;
          markHeld();
          await hold;
          if (!cancelled && !state.firstAttemptAborted) controller.close();
        } catch {
          // The client can close the stream during cancellation.
        }
      },
      cancel() {
        cancelled = true;
        markClosed('stream-cancelled');
      },
    });
  }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 120,
    fetch(request) {
      const url = new URL(request.url);
      const rawPath = url.pathname;
      let path = rawPath;
      try {
        path = decodeURIComponent(rawPath);
      } catch {
        path = rawPath;
      }
      const method = request.method;
      state.requests.push(`${method} ${path}`);

      if (method === 'GET' && path === '/api/models') {
        return Response.json([{ id: REPO, sha: REVISION, pipeline_tag: 'text-generation' }]);
      }
      if (method === 'GET' && path === `/api/models/${REPO}/tree/${REVISION}`) {
        return Response.json(treeEntries());
      }
      const resolvePrefix = `/${REPO}/resolve/${REVISION}/`;
      if (method === 'GET' && path.startsWith(resolvePrefix)) {
        const name = path.slice(resolvePrefix.length);
        const body = FIXTURE_FILES[name];
        if (!body) {
          state.unexpected.push(`${method} ${path}`);
          return new Response('Not found.', { status: 404 });
        }
        if (name === SHARD_ONE_PATH) {
          state.shardOneRequests += 1;
        }
        if (name === SHARD_TWO_PATH) {
          state.shardTwoRequests += 1;
          if (state.shardTwoRequests === 1) {
            request.signal.addEventListener('abort', () => markClosed('aborted'));
            return new Response(heldStream(body), {
              headers: {
                'Content-Type': 'application/octet-stream',
                'Content-Length': String(body.length),
              },
            });
          }
        }
        return fileResponse(body);
      }
      state.unexpected.push(`${method} ${path}`);
      return new Response('Not found.', { status: 404 });
    },
  });
  state.origin = `http://127.0.0.1:${String(server.port)}`;
  state.stop = async () => {
    releaseHeldStream?.();
    await server.stop(true);
  };
  return state;
}

type AxMatch = {
  role?: string;
  title?: string;
  value?: string;
  valueRegex?: string;
  domId?: string;
};

type AxNode = {
  value: string;
};

type AxResponse = {
  ok: boolean;
  error?: string;
  visible?: string[];
  node?: AxNode;
  exists?: boolean;
  trusted?: boolean;
  lines?: string[];
};

type PendingAxRequest = {
  timer: ReturnType<typeof setTimeout>;
  resolve: (value: AxResponse) => void;
  reject: (error: Error) => void;
};

type ChildProcess = ReturnType<typeof spawn>;

const AX_REQUEST_TIMEOUT_MS = 15_000;
const AX_REQUEST_GRACE_MS = 5_000;

function axRequestDeadline(command: Record<string, unknown>): number {
  const driverTimeout = typeof command.timeoutMs === 'number' ? command.timeoutMs : 0;
  return Math.max(AX_REQUEST_TIMEOUT_MS, driverTimeout + AX_REQUEST_GRACE_MS);
}

class AxDriver {
  private readonly process: ChildProcess;
  private readonly output: ReturnType<typeof createInterface>;
  private readonly pending: PendingAxRequest[] = [];
  private failure: Error | undefined;
  private closePromise: Promise<void> | undefined;

  constructor(binaryPath: string, pid: number) {
    this.process = spawn(binaryPath, [String(pid)], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.output = createInterface({ input: this.process.stdout });
    this.output.on('line', (line) => this.handleLine(line));
    this.process.once('error', (error) => {
      this.fail(new Error(`Accessibility driver failed: ${error.message}`));
    });
    this.process.once('exit', (code, signal) => {
      this.fail(new Error(`Accessibility driver stopped (${signal ?? String(code)}).`));
    });
    this.process.stdin.on('error', (error) => {
      this.fail(new Error(`Accessibility driver input failed: ${error.message}`));
    });
    this.process.stdout.on('error', (error) => {
      this.fail(new Error(`Accessibility driver output failed: ${error.message}`));
    });
  }

  private handleLine(line: string): void {
    const request = this.pending.shift();
    if (!request) return;
    clearTimeout(request.timer);
    try {
      request.resolve(JSON.parse(line) as AxResponse);
    } catch (error) {
      request.reject(new Error(`Invalid Accessibility response: ${errorMessage(error)}`));
    }
  }

  private fail(error: Error): void {
    if (!this.failure) this.failure = error;
    const failure = this.failure;
    for (const request of this.pending.splice(0)) {
      clearTimeout(request.timer);
      request.reject(failure);
    }
  }

  send(command: Record<string, unknown>, timeoutMs = axRequestDeadline(command)): Promise<AxResponse> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<AxResponse>((resolvePromise, rejectPromise) => {
      const request: PendingAxRequest = {
        timer: setTimeout(() => {
          this.fail(new Error(`Accessibility request timed out after ${timeoutMs} ms: ${String(command.op)}.`));
        }, timeoutMs),
        resolve: resolvePromise,
        reject: rejectPromise,
      };
      this.pending.push(request);
      try {
        this.process.stdin.write(`${JSON.stringify(command)}\n`);
      } catch (error) {
        this.fail(new Error(`Could not write to the Accessibility driver: ${errorMessage(error)}`));
      }
    });
  }

  close(): Promise<void> {
    if (this.closePromise) return this.closePromise;
    this.closePromise = this.terminate();
    return this.closePromise;
  }

  private async terminate(): Promise<void> {
    this.fail(new Error('Accessibility driver closed.'));
    const processHandle = this.process;
    try {
      if (processHandle.pid !== undefined) {
        try {
          processHandle.stdin.end();
        } catch {
          // The driver can already be stopped.
        }
        try {
          processHandle.kill('SIGTERM');
        } catch {
          // The process can already be closed.
        }
        let exited = await waitForProcessExit(processHandle, 1000);
        if (!exited) {
          try {
            processHandle.kill('SIGKILL');
          } catch {
            // The process can already be closed.
          }
          exited = await waitForProcessExit(processHandle, 2000);
        }
        if (!exited) {
          throw new Error(`The Accessibility driver process ${processHandle.pid} did not stop.`);
        }
      }
    } finally {
      this.output.close();
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

async function axWait(driver: AxDriver, match: AxMatch, timeoutMs: number): Promise<AxNode> {
  const response = await driver.send({ op: 'wait', match, timeoutMs });
  if (!response.ok || !response.node) {
    throw new Error(`Could not find ${JSON.stringify(match)}: ${axFailure(response)}`);
  }
  return response.node;
}

async function axPress(driver: AxDriver, match: AxMatch, timeoutMs = UI_TIMEOUT_MS): Promise<void> {
  const response = await driver.send({ op: 'press', match, timeoutMs });
  if (!response.ok) {
    throw new Error(`Could not press ${JSON.stringify(match)}: ${axFailure(response)}`);
  }
}

async function axType(driver: AxDriver, match: AxMatch, text: string): Promise<void> {
  const response = await driver.send({ op: 'type', match, text });
  if (!response.ok) {
    throw new Error(`Could not type into ${JSON.stringify(match)}: ${axFailure(response)}`);
  }
}

async function axExists(driver: AxDriver, match: AxMatch): Promise<boolean> {
  const response = await driver.send({ op: 'exists', match });
  if (!response.ok) {
    throw new Error(`Could not inspect ${JSON.stringify(match)}: ${axFailure(response)}`);
  }
  return Boolean(response.exists);
}

function axFailure(response: AxResponse): string {
  const base = response.error ?? 'Accessibility request failed.';
  if (!response.visible?.length) return base;
  return `${base} Visible: ${response.visible.slice(0, 30).join('; ')}`;
}

function waitForProcessExit(processHandle: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (processHandle.exitCode !== null || processHandle.signalCode !== null) return Promise.resolve(true);
  return new Promise<boolean>((resolvePromise) => {
    let settled = false;
    const finish = (exited: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      processHandle.off('exit', onExit);
      resolvePromise(exited);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    processHandle.once('exit', onExit);
  });
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function descendantPids(rootPid: number): number[] {
  const result: number[] = [];
  const queue = [rootPid];
  while (queue.length) {
    const parent = queue.shift();
    if (parent === undefined) continue;
    const found = spawnSync('pgrep', ['-P', String(parent)], { encoding: 'utf8', timeout: 2000 });
    if (found.status !== 0 || !found.stdout) continue;
    for (const token of found.stdout.trim().split(/\s+/)) {
      const pid = Number(token);
      if (!Number.isInteger(pid) || pid <= 0 || result.includes(pid)) continue;
      result.push(pid);
      queue.push(pid);
    }
  }
  return result;
}

async function stopProcessTree(processHandle: ChildProcess, pid: number): Promise<void> {
  const children = descendantPids(pid);
  try {
    processHandle.kill('SIGTERM');
  } catch {
    // The process can already be closed.
  }
  for (const child of children) {
    try {
      process.kill(child, 'SIGTERM');
    } catch {
      // The child can already be closed.
    }
  }
  const exited = await waitForProcessExit(processHandle, 3000);
  if (!exited) {
    try {
      processHandle.kill('SIGKILL');
    } catch {
      // The process can already be closed.
    }
  }
  await waitForProcessExit(processHandle, 2000);
  const remaining = new Set<number>([...children, ...descendantPids(pid)]);
  for (const child of remaining) {
    if (!isProcessAlive(child)) continue;
    try {
      process.kill(child, 'SIGKILL');
    } catch {
      // The child can already be closed.
    }
  }
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid) && [...remaining].every((child) => !isProcessAlive(child))) return;
    await Bun.sleep(50);
  }
  if (isProcessAlive(pid)) throw new Error(`The app process ${pid} is still running.`);
  const survivors = [...remaining].filter(isProcessAlive);
  if (survivors.length) throw new Error(`Child processes are still running: ${survivors.join(', ')}.`);
}

function parseAppArgument(args: string[]): string | undefined {
  if (args.length === 0) return undefined;
  if (args.length === 1 && args[0] && !args[0].startsWith('-')) return args[0];
  if (args.length === 2 && args[0] === '--app' && args[1]) return args[1];
  throw new Error('Usage: bun run e2e:native-local [--app /path/to/Abrys-dev.app]');
}

type AppPaths = {
  appPath: string;
  binary: string;
  identifier: string;
};

function readBundleValue(bundle: string, key: string): string {
  const result = spawnSync('plutil', ['-extract', key, 'raw', '-o', '-', join(bundle, 'Contents/Info.plist')], {
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  const value = result.stdout?.trim();
  if (result.status !== 0 || !value) throw new Error(`Could not read ${key} from ${bundle}.`);
  return value;
}

function resolveAppPaths(argument: string | undefined): AppPaths {
  const root = resolve(import.meta.dir, '../../..');
  const defaultApp = join(root, 'apps/desktop/src-tauri/target/release/bundle/macos/Abrys-dev.app');
  const requested = argument ?? process.env.ABRYS_NATIVE_APP ?? defaultApp;
  const absolute = resolve(requested);
  if (!existsSync(absolute)) throw new Error(`The app path does not exist: ${absolute}`);
  const info = statSync(absolute);
  const isBundle = info.isDirectory() && absolute.endsWith('.app');
  if (info.isDirectory() && !isBundle) {
    throw new Error(`Provide an Abrys bundle or its binary: ${absolute}`);
  }
  const binary = isBundle ? join(absolute, 'Contents/MacOS', readBundleValue(absolute, 'CFBundleExecutable')) : absolute;
  if (!existsSync(binary) || !statSync(binary).isFile()) {
    throw new Error(`The app binary was not found: ${binary}`);
  }
  const resources = isBundle
    ? join(absolute, 'Contents/Resources/inference')
    : resolve(dirname(binary), '../Resources/inference');
  for (const name of ['abrys-models', 'abrys-worker', 'mlx-swift_Cmlx.bundle']) {
    if (!existsSync(join(resources, name))) {
      throw new Error(`The app has no local inference resource "${name}" in ${resources}. Build a bundle with local inference.`);
    }
  }
  const bundle = isBundle ? absolute : resolve(dirname(binary), '../..');
  const defaultIdentifier = basename(binary) === 'abrys-dev' ? 'app.abrys.desktop.dev' : 'app.abrys.desktop';
  const identifier = existsSync(join(bundle, 'Contents/Info.plist'))
    ? readBundleValue(bundle, 'CFBundleIdentifier')
    : defaultIdentifier;
  return { appPath: isBundle ? absolute : binary, binary, identifier };
}

function listDirectory(path: string): string[] {
  return existsSync(path) ? readdirSync(path) : [];
}

function readLogTail(path: string, maxCharacters = 4000): string {
  if (!existsSync(path)) return '';
  const text = readFileSync(path, 'utf8');
  return text.length > maxCharacters ? text.slice(-maxCharacters) : text;
}

async function waitForDatabase(
  dbPath: string,
  processHandle: ChildProcess,
  timeoutMs: number,
  spawnError: () => Error | undefined,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const startError = spawnError();
    if (startError) throw new Error(`The app failed to start: ${startError.message}`);
    if (existsSync(dbPath)) return;
    if (processHandle.exitCode !== null || processHandle.signalCode !== null) {
      throw new Error(`The app exited before it created its database at ${dbPath}.`);
    }
    await Bun.sleep(100);
  }
  const startError = spawnError();
  if (startError) throw new Error(`The app failed to start: ${startError.message}`);
  throw new Error(`The app did not create its database at ${dbPath}. The check stopped to protect the real profile.`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(
      'Usage: bun run e2e:native-local [--app /path/to/Abrys.app]\n'
      + 'Requires macOS on Apple Silicon, Xcode Command Line Tools, and Accessibility permission.\n',
    );
    return;
  }
  if (process.platform !== 'darwin' || process.arch !== 'arm64') {
    throw new Error('This opt-in check requires macOS on Apple Silicon.');
  }
  const appPaths = resolveAppPaths(parseAppArgument(args));
  if (!Bun.which('swiftc')) {
    throw new Error('swiftc was not found. Install Xcode Command Line Tools with `xcode-select --install`.');
  }

  const workDir = mkdtempSync(join(tmpdir(), 'abrys-native-local-'));
  const homeDir = join(workDir, 'home');
  mkdirSync(homeDir, { recursive: true });
  const stdoutPath = join(workDir, 'app.stdout.log');
  const stderrPath = join(workDir, 'app.stderr.log');
  const driverPath = join(workDir, 'nativeLocalAx');

  let fixture: FixtureState | undefined;
  let appProcess: ChildProcess | undefined;
  let appPid: number | undefined;
  let appSpawnError: Error | undefined;
  let driver: AxDriver | undefined;
  let failure: unknown;
  let cleanupFailure: unknown;
  const report: string[] = [];

  try {
    const sourcePath = join(import.meta.dir, 'nativeLocalAx.swift');
    const compile = spawnSync('swiftc', ['-O', sourcePath, '-o', driverPath], {
      encoding: 'utf8',
      timeout: 120_000,
    });
    if (compile.error) throw new Error(`Could not start swiftc: ${compile.error.message}`);
    if (compile.status !== 0) {
      throw new Error(`Could not compile the Accessibility driver: ${compile.stderr || compile.stdout || 'swiftc failed.'}`);
    }

    fixture = startFixture();
    const logOut = openSync(stdoutPath, 'w');
    const logErr = openSync(stderrPath, 'w');
    const env = {
      ...process.env,
      HOME: homeDir,
      ABRYS_WORKER_DOWNLOAD_ORIGIN: fixture.origin,
      HTTP_PROXY: DEAD_PROXY,
      HTTPS_PROXY: DEAD_PROXY,
      ALL_PROXY: DEAD_PROXY,
      http_proxy: DEAD_PROXY,
      https_proxy: DEAD_PROXY,
      all_proxy: DEAD_PROXY,
      NO_PROXY: '127.0.0.1,localhost',
      no_proxy: '127.0.0.1,localhost',
    };
    const app = spawn(appPaths.binary, ['-AppleLanguages', '(en)', '-AppleLocale', 'en_US'], {
      env,
      stdio: ['ignore', logOut, logErr],
    });
    app.on('error', (error) => {
      appSpawnError = error;
    });
    closeSync(logOut);
    closeSync(logErr);
    if (!app.pid) {
      await new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 0));
      throw new Error(`The app did not start${appSpawnError ? `: ${appSpawnError.message}` : ''}.`);
    }
    appProcess = app;
    appPid = app.pid;

    const appDataDir = join(homeDir, 'Library/Application Support', appPaths.identifier);
    const dbPath = join(appDataDir, 'abrys.db');
    const storeRoot = join(appDataDir, 'inference/models');
    const modelStoreDir = join(storeRoot, 'models', MODEL_ID);
    const metadataPath = join(storeRoot, 'metadata', `${MODEL_ID}.json`);
    await waitForDatabase(dbPath, app, LAUNCH_TIMEOUT_MS, () => appSpawnError);

    driver = new AxDriver(driverPath, appPid);
    const trust = await driver.send({ op: 'trust' });
    if (!trust.ok) throw new Error(`Could not read Accessibility trust: ${axFailure(trust)}`);
    if (!trust.trusted) {
      throw new Error(
        'Accessibility permission is required. Enable the terminal application in '
        + 'System Settings > Privacy & Security > Accessibility, then run the check again.',
      );
    }

    await axWait(driver, { role: 'AXButton', title: 'Get started' }, LAUNCH_TIMEOUT_MS);
    await axPress(driver, { role: 'AXButton', title: 'Get started' });
    await axWait(driver, { role: 'AXTextField' }, UI_TIMEOUT_MS);
    await axType(driver, { role: 'AXTextField' }, 'Native local check');
    await axWait(driver, { role: 'AXTextField', value: 'Native local check' }, UI_TIMEOUT_MS);
    await axPress(driver, { role: 'AXButton', title: 'Continue' });
    await axWait(driver, { role: 'AXButton', title: 'Open settings' }, UI_TIMEOUT_MS);

    await axPress(driver, { role: 'AXButton', title: 'Open settings' });
    await axWait(driver, { role: 'AXHeading', title: 'Settings', domId: 'settings-title' }, UI_TIMEOUT_MS);
    await axPress(driver, { domId: 'settings-tab-models' });
    await axPress(driver, { role: 'AXButton', title: 'Add model' });
    const imageSwitch = { title: 'This model accepts images' };
    await axWait(driver, { ...imageSwitch, value: '0' }, UI_TIMEOUT_MS);
    await axPress(driver, imageSwitch);
    await axWait(driver, { ...imageSwitch, value: '1' }, UI_TIMEOUT_MS);
    await axPress(driver, { role: 'AXButton', title: 'Back to models' });
    await axPress(driver, { domId: 'models-subtab-local' });
    await axWait(driver, { role: 'AXStaticText', value: 'No models added yet' }, UI_TIMEOUT_MS);
    await axPress(driver, { role: 'AXButton', title: 'Add model' });
    await axWait(driver, { role: 'AXButton', title: `Install: ${MODEL_LABEL}` }, CATALOG_TIMEOUT_MS);

    await axPress(driver, { role: 'AXButton', title: `Install: ${MODEL_LABEL}` });
    await withTimeout(
      fixture.firstAttemptHeld,
      FIXTURE_TIMEOUT_MS,
      'The fixture did not hold the first weights response.',
    );
    const progress = await axWait(
      driver,
      { role: 'AXStaticText', valueRegex: '^Downloading [1-9][0-9]?%$' },
      INSTALL_TIMEOUT_MS,
    );
    const percentMatch = /^Downloading (\d+)%$/.exec(progress.value);
    assert(
      percentMatch !== null && Number(percentMatch[1]) > 0 && Number(percentMatch[1]) < 100,
      `The install progress is not partial: ${progress.value}.`,
    );
    assert(
      fixture.shardOneRequests === 1,
      `Expected one first-shard request, got ${fixture.shardOneRequests}.`,
    );
    assert(
      fixture.shardTwoRequests === 1,
      `Expected one second-shard request, got ${fixture.shardTwoRequests}.`,
    );
    assert(
      !fixture.firstAttemptAborted && !fixture.firstAttemptStreamCancelled,
      'The fixture response closed before the cancel click.',
    );

    await axPress(driver, { role: 'AXButton', title: 'Cancel' });
    await axWait(driver, { role: 'AXStaticText', value: 'Installation cancelled.' }, INSTALL_TIMEOUT_MS);
    await withTimeout(
      fixture.firstAttemptClosed,
      10_000,
      'The fixture did not observe the cancelled request.',
    );
    const cancelSignals = [
      fixture.firstAttemptStreamCancelled ? 'stream cancelled' : '',
      fixture.firstAttemptAborted ? 'request aborted' : '',
    ].filter(Boolean).join(', ');
    assert(cancelSignals.length > 0, 'The fixture did not see the cancellation.');
    assert(
      fixture.shardOneRequests === 1 && fixture.shardTwoRequests === 1,
      'The cancelled install sent another shard request.',
    );
    const stagingAfterCancel = listDirectory(modelStoreDir).filter((name) => name.startsWith('.staging-'));
    assert(stagingAfterCancel.length === 0, `The cancelled install left staging files: ${stagingAfterCancel.join(', ')}.`);
    assert(!existsSync(metadataPath), 'The cancelled install published model metadata.');

    await axWait(driver, { role: 'AXButton', title: `Install: ${MODEL_LABEL}` }, UI_TIMEOUT_MS);
    await axPress(driver, { role: 'AXButton', title: `Install: ${MODEL_LABEL}` });
    await axWait(
      driver,
      { role: 'AXStaticText', value: 'Model installed and ready to select in chat.' },
      INSTALL_TIMEOUT_MS,
    );
    assert(
      fixture.shardOneRequests === 2 && fixture.shardTwoRequests === 2,
      `Expected two requests per shard, got ${fixture.shardOneRequests} and ${fixture.shardTwoRequests}.`,
    );
    assert(existsSync(metadataPath), 'The completed install has no model metadata.');
    const metadata = JSON.parse(readFileSync(metadataPath, 'utf8')) as Record<string, unknown>;
    assert(
      metadata.id === MODEL_ID && metadata.repository === REPO && metadata.revision === REVISION,
      'The installed metadata has the wrong model identity.',
    );
    const revisionDir = join(modelStoreDir, REVISION);
    for (const [name, body] of Object.entries(FIXTURE_FILES)) {
      const file = join(revisionDir, name);
      assert(existsSync(file), `The installed file is missing: ${name}.`);
      assert(statSync(file).size === body.length, `The installed file has the wrong size: ${name}.`);
    }
    for (const [name, expectedDigest] of SHARD_DIGESTS) {
      const installedDigest = createHash('sha256')
        .update(readFileSync(join(revisionDir, name)))
        .digest('hex');
      assert(installedDigest === expectedDigest, `The installed weights digest is wrong: ${name}.`);
    }
    const stagingAfterInstall = listDirectory(modelStoreDir).filter((name) => name.startsWith('.staging-'));
    assert(stagingAfterInstall.length === 0, `The completed install left staging files: ${stagingAfterInstall.join(', ')}.`);

    await axPress(driver, { role: 'AXButton', title: 'Back to models' });
    await axWait(driver, { role: 'AXStaticText', value: 'On this Mac' }, UI_TIMEOUT_MS);
    await axWait(driver, { role: 'AXPopUpButton', title: `Model actions · ${MODEL_LABEL}` }, UI_TIMEOUT_MS);
    await axWait(driver, { role: 'AXRadioButton', title: `Use by default: ${MODEL_LABEL}` }, UI_TIMEOUT_MS);
    const installStillVisible = await axExists(driver, { role: 'AXButton', title: `Install: ${MODEL_LABEL}` });
    assert(!installStillVisible, 'The catalog still shows the installed model as installable.');

    assert(fixture.unexpected.length === 0, `The app sent unexpected fixture requests: ${fixture.unexpected.join(', ')}.`);
    assert(fixture.requests.includes('GET /api/models'), 'The catalog search did not reach the fixture.');

    report.push(
      'Native local model check passed.',
      `  app: ${appPaths.appPath}`,
      `  profile: temporary HOME (isolated)`,
      '  switch: changed the image setting in an unsaved model draft',
      `  catalog: ${MODEL_LABEL}`,
      `  progress: ${progress.value}; second shard response held`,
      `  cancel: ${cancelSignals}; no staging files or metadata`,
      `  retry: ${MODEL_LABEL} installed; both shard digests verified`,
      `  inventory: ${MODEL_LABEL} (On this Mac)`,
      `  fixture: ${fixture.requests.length} requests, ${fixture.shardOneRequests} and ${fixture.shardTwoRequests} shard requests`,
      '  cleanup: app stopped; temporary profile removed',
    );
  } catch (error) {
    failure = error;
    const diagnostics: string[] = [
      `Native local model check failed: ${errorMessage(error)}`,
      `  app: ${appPaths.appPath}`,
    ];
    if (appPid !== undefined) diagnostics.push(`  app pid: ${appPid}; alive: ${isProcessAlive(appPid)}`);
    if (appSpawnError) diagnostics.push(`  app spawn error: ${appSpawnError.message}`);
    if (fixture) {
      diagnostics.push(`  fixture requests: ${JSON.stringify(fixture.requests)}`);
      if (fixture.unexpected.length) diagnostics.push(`  unexpected fixture requests: ${JSON.stringify(fixture.unexpected)}`);
      diagnostics.push(
        `  shard requests: first=${fixture.shardOneRequests}, second=${fixture.shardTwoRequests}`,
      );
    }
    const outputTail = readLogTail(stdoutPath);
    if (outputTail) diagnostics.push(`  app stdout:\n${outputTail}`);
    const errorTail = readLogTail(stderrPath);
    if (errorTail) diagnostics.push(`  app stderr:\n${errorTail}`);
    if (driver) {
      try {
        const dump = await driver.send({ op: 'dump' }, 2000);
        const relevant = (dump.lines ?? [])
          .filter((line) => /AX(Button|Heading|StaticText|TextField|RadioButton|PopUpButton|CheckBox|WebArea)/.test(line))
          .slice(-120);
        diagnostics.push(`  AX tree:\n${relevant.join('\n')}`);
      } catch (dumpError) {
        diagnostics.push(`  AX dump unavailable: ${errorMessage(dumpError)}`);
      }
    }
    process.stderr.write(`${diagnostics.join('\n')}\n`);
  } finally {
    const cleanupErrors: string[] = [];
    if (driver) {
      try {
        await driver.close();
      } catch (error) {
        cleanupErrors.push(`Accessibility driver cleanup failed: ${errorMessage(error)}`);
      }
    }
    if (appProcess && appPid !== undefined) {
      try {
        await stopProcessTree(appProcess, appPid);
      } catch (error) {
        cleanupErrors.push(`App cleanup failed: ${errorMessage(error)}`);
      }
    }
    if (fixture) {
      try {
        await fixture.stop();
      } catch (error) {
        cleanupErrors.push(`Fixture cleanup failed: ${errorMessage(error)}`);
      }
    }
    try {
      if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
    } catch (error) {
      cleanupErrors.push(`Temporary directory cleanup failed: ${errorMessage(error)}`);
    }
    if (existsSync(workDir)) cleanupErrors.push(`The temporary directory remains: ${workDir}`);
    if (cleanupErrors.length) cleanupFailure = new Error(cleanupErrors.join(' '));
  }

  if (failure !== undefined || cleanupFailure !== undefined) {
    if (cleanupFailure !== undefined) {
      process.stderr.write(`Cleanup failed: ${errorMessage(cleanupFailure)}\n`);
    }
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`${report.join('\n')}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`Native local model check failed: ${errorMessage(error)}\n`);
  process.exitCode = 1;
});
