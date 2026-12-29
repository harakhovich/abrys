import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const appRoot = process.cwd();
const tscBin = join(appRoot, 'node_modules', 'typescript', 'bin', 'tsc');
const fixturesRoot = resolve(appRoot, 'test', 'fixtures');

function typecheck(fixture: string): Promise<{ status: number | null; output: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn(
      process.execPath,
      [tscBin, '-p', join(fixturesRoot, fixture, 'tsconfig.json'), '--noEmit'],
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
    child.on('close', (status) => {
      resolvePromise({ status, output: Buffer.concat(chunks).toString('utf8') });
    });
  });
}

describe('knowledge engine fixtures', () => {
  test('the alternate fixture engine satisfies KnowledgeEngine', async () => {
    const result = await typecheck('fixture-knowledge-engine');
    expect(result.status, result.output).toBe(0);
  }, 60_000);

  test('an incompatible named-export fixture fails its typecheck', async () => {
    const result = await typecheck('incompatible-knowledge-engine');
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('error TS');
    expect(result.output).toContain('is not assignable');
  }, 60_000);
});
