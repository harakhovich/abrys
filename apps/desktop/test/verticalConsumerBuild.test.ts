import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

const appRoot = process.cwd();
const viteBin = join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js');
const consumerConfig = join(appRoot, 'test', 'fixtures', 'vertical-consumer', 'vite.config.ts');
const tempDirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function build(outDir: string): Promise<{ status: number | null; output: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn(
      process.execPath,
      [
        '--max-old-space-size=4096',
        viteBin,
        'build',
        '--config',
        consumerConfig,
        '--outDir',
        outDir,
      ],
      {
        cwd: appRoot,
      },
    );
    const chunks: Buffer[] = [];
    const collect = (chunk: Buffer) => {
      chunks.push(chunk);
    };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    const kill = setTimeout(() => {
      child.kill();
    }, 60_000);
    child.on('close', (status) => {
      clearTimeout(kill);
      resolvePromise({ status, output: Buffer.concat(chunks).toString('utf8') });
    });
  });
}

function emitFiles(dir: string): string[] {
  const files: string[] = [];
  const visit = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.name.endsWith('.js')) files.push(path);
    }
  };
  visit(dir);
  return files;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('vertical consumer build', () => {
  test('only the selected fixture engine and prompt enter the bundle', async () => {
    const outDir = tempDir('abrys-vertical-consumer-');
    const result = await build(outDir);
    expect(result.status, result.output).toBe(0);
    const emitted = emitFiles(outDir)
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');
    expect(emitted).toContain('FIXTURE_ENGINE_SENTINEL_7c4d2e');
    expect(emitted).toContain('FIXTURE_VERTICAL_PROMPT_3b8a1f');
    expect(emitted).not.toContain('map-builder/v1');
    expect(emitted).not.toContain('Big picture first.');
    expect(emitted).not.toContain('Do not impose practice.');
  }, 60_000);
});
