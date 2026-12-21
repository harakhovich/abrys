import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { DEFAULT_VERTICAL_DIR, resolveVerticalDir, selectVertical } from '../vertical';

const repoRoot = resolve(process.cwd(), '../..');
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'abrys-vertical-config-'));
  tempDirs.push(dir);
  return dir;
}

function writePrompt(dir: string, source: string) {
  mkdirSync(join(dir, 'prompts'), { recursive: true });
  writeFileSync(join(dir, 'prompts', 'chatSystemPrompt.ts'), source);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('vertical selection', () => {
  test('unset uses Learning and relative paths resolve from the repository root', () => {
    expect(resolveVerticalDir(undefined, repoRoot)).toBe(resolve(repoRoot, DEFAULT_VERTICAL_DIR));
    expect(resolveVerticalDir('verticals/learning', repoRoot)).toBe(resolve(repoRoot, 'verticals/learning'));
    expect(resolveVerticalDir('./verticals/learning/', repoRoot)).toBe(resolve(repoRoot, 'verticals/learning'));
  });

  test('absolute paths can point outside the repository', () => {
    const dir = tempDir();
    writePrompt(dir, "export const CHAT_SYSTEM_PROMPT: string = 'SENTINEL PROMPT';");
    const selected = selectVertical(dir, repoRoot);
    expect(selected.dir).toBe(resolve(dir));
    expect(selected.promptFile).toBe(join(resolve(dir), 'prompts', 'chatSystemPrompt.ts'));
    expect(selected.prompt).toBe('SENTINEL PROMPT');
  });

  test('accepts static string expressions with the neutral export contract', () => {
    const dir = tempDir();
    writePrompt(dir, "const part = 'A';\nexport const CHAT_SYSTEM_PROMPT: string = part + ` B`;");
    expect(selectVertical(dir, repoRoot).prompt).toBe('A B');
  });

  test('rejects empty, missing, and invalid selections with clear messages', () => {
    expect(() => selectVertical('', repoRoot)).toThrow('ABRYS_VERTICAL_DIR is empty');
    expect(() => selectVertical(join(tempDir(), 'missing'), repoRoot)).toThrow('missing vertical directory');

    const missing = tempDir();
    expect(() => selectVertical(missing, repoRoot)).toThrow('missing prompts/chatSystemPrompt.ts');

    const wrongExport = tempDir();
    writePrompt(wrongExport, "export const OTHER_PROMPT: string = 'x';");
    expect(() => selectVertical(wrongExport, repoRoot)).toThrow('CHAT_SYSTEM_PROMPT');

    const wrongType = tempDir();
    writePrompt(wrongType, 'export const CHAT_SYSTEM_PROMPT = 42;');
    expect(() => selectVertical(wrongType, repoRoot)).toThrow('static non-empty string');

    const empty = tempDir();
    writePrompt(empty, "export const CHAT_SYSTEM_PROMPT: string = '   ';");
    expect(() => selectVertical(empty, repoRoot)).toThrow('empty CHAT_SYSTEM_PROMPT');
  });
});
