import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

const appRoot = process.cwd();
const viteBin = join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js');
const tempDirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/**
 * The desktop bundle needs about 2.8 GB of memory. Node sets the old-space
 * limit from the total system memory. A 7 GB machine gets about 2 GB, and
 * the build then stops with "JavaScript heap out of memory" (nightly macOS
 * runners). Set the limit for the child only.
 */
const BUILD_HEAP_LIMIT = '--max-old-space-size=4096';

/**
 * Runs one vite build in a child process. The call is asynchronous.
 * A synchronous call would block the test event loop. Vitest would then
 * time out its progress RPCs on slow runners.
 */
function build(outDir: string, verticalDir?: string): Promise<{ status: number | null; output: string }> {
  const env = { ...process.env };
  if (verticalDir === undefined) delete env.ABRYS_VERTICAL_DIR;
  else env.ABRYS_VERTICAL_DIR = verticalDir;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BUILD_HEAP_LIMIT, viteBin, 'build', '--outDir', outDir], {
      cwd: appRoot,
      env,
    });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    const kill = setTimeout(() => { child.kill(); }, 120_000);
    child.stdout?.on('data', (chunk) => { outChunks.push(chunk); });
    child.stderr?.on('data', (chunk) => { errChunks.push(chunk); });
    child.on('close', (status) => {
      clearTimeout(kill);
      resolve({
        status,
        output: `${Buffer.concat(outChunks).toString('utf8')}\n${Buffer.concat(errChunks).toString('utf8')}`,
      });
    });
  });
}

function emitFiles(dir: string): string[] {
  const files: string[] = [];
  const visit = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.name.endsWith('.js') || entry.name.endsWith('.map')) files.push(path);
    }
  };
  visit(dir);
  return files;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('desktop vertical build selection', () => {
  test('default build bundles the Learning prompt', async () => {
    const outDir = tempDir('abrys-default-build-');
    const result = await build(outDir);
    expect(result.status, result.output).toBe(0);
    const emitted = emitFiles(outDir).map((file) => readFileSync(file, 'utf8')).join('\n');
    expect(emitted).toContain('Big picture first.');
    expect(emitted).toContain('Do not impose practice.');
  }, 120_000);

  test('an external vertical folder replaces Learning and keeps Learning out of emitted output', async () => {
    const verticalDir = tempDir('abrys-custom-vertical-');
    mkdirSync(join(verticalDir, 'prompts'), { recursive: true });
    const sentinel = 'CUSTOM_VERTICAL_SENTINEL_9f3a7c';
    writeFileSync(
      join(verticalDir, 'prompts', 'chatSystemPrompt.ts'),
      `export const CHAT_SYSTEM_PROMPT: string = '${sentinel}';`,
    );
    const outDir = tempDir('abrys-custom-build-');
    const result = await build(outDir, verticalDir);
    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain('has no config.json');
    expect(result.output).toContain('@abrys/learning-knowledge-engine');
    const emitted = emitFiles(outDir).map((file) => readFileSync(file, 'utf8')).join('\n');
    expect(emitted).toContain(sentinel);
    expect(emitted).not.toContain('Big picture first.');
    expect(emitted).not.toContain('Do not impose practice.');
  }, 120_000);

  test('an explicitly selected missing directory fails the build', async () => {
    const missing = join(tempDir('abrys-missing-parent-'), 'missing');
    const result = await build(tempDir('abrys-missing-out-'), missing);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('ABRYS_VERTICAL_DIR');
    expect(result.output).toContain('missing vertical directory');
  }, 120_000);

  test('an explicitly selected vertical without a prompt fails the build', async () => {
    const verticalDir = tempDir('abrys-no-prompt-vertical-');
    const result = await build(tempDir('abrys-no-prompt-out-'), verticalDir);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('missing prompts/chatSystemPrompt.ts');
  }, 120_000);
});
