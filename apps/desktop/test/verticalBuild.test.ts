import { spawnSync } from 'node:child_process';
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

function build(outDir: string, verticalDir?: string) {
  const env = { ...process.env };
  if (verticalDir === undefined) delete env.ABRYS_VERTICAL_DIR;
  else env.ABRYS_VERTICAL_DIR = verticalDir;
  const result = spawnSync(process.execPath, [viteBin, 'build', '--outDir', outDir], {
    cwd: appRoot,
    env,
    encoding: 'utf8',
    timeout: 120_000,
  });
  return {
    status: result.status,
    output: `${result.stdout ?? ''}\n${result.stderr ?? ''}`,
  };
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
  test('default build bundles the Learning prompt', () => {
    const outDir = tempDir('abrys-default-build-');
    const result = build(outDir);
    expect(result.status, result.output).toBe(0);
    const emitted = emitFiles(outDir).map((file) => readFileSync(file, 'utf8')).join('\n');
    expect(emitted).toContain('Big picture first.');
    expect(emitted).toContain('Do not impose practice.');
  }, 120_000);

  test('an external vertical folder replaces Learning and keeps Learning out of emitted output', () => {
    const verticalDir = tempDir('abrys-custom-vertical-');
    mkdirSync(join(verticalDir, 'prompts'), { recursive: true });
    const sentinel = 'CUSTOM_VERTICAL_SENTINEL_9f3a7c';
    writeFileSync(
      join(verticalDir, 'prompts', 'chatSystemPrompt.ts'),
      `export const CHAT_SYSTEM_PROMPT: string = '${sentinel}';`,
    );
    const outDir = tempDir('abrys-custom-build-');
    const result = build(outDir, verticalDir);
    expect(result.status, result.output).toBe(0);
    const emitted = emitFiles(outDir).map((file) => readFileSync(file, 'utf8')).join('\n');
    expect(emitted).toContain(sentinel);
    expect(emitted).not.toContain('Big picture first.');
    expect(emitted).not.toContain('Do not impose practice.');
  }, 120_000);

  test('an explicitly selected missing directory fails the build', () => {
    const missing = join(tempDir('abrys-missing-parent-'), 'missing');
    const result = build(tempDir('abrys-missing-out-'), missing);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('ABRYS_VERTICAL_DIR');
    expect(result.output).toContain('missing vertical directory');
  }, 120_000);

  test('an explicitly selected vertical without a prompt fails the build', () => {
    const verticalDir = tempDir('abrys-no-prompt-vertical-');
    const result = build(tempDir('abrys-no-prompt-out-'), verticalDir);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('missing prompts/chatSystemPrompt.ts');
  }, 120_000);
});
