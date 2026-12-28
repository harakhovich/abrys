import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { DEFAULT_VERTICAL_DIR, renderVerticalModule, resolveVerticalDir, selectVertical } from '../vertical';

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

  test('accepts a direct template literal without substitutions', () => {
    const dir = tempDir();
    writePrompt(dir, "export const CHAT_SYSTEM_PROMPT: string = `LINE ONE\nLINE 'TWO'`;");
    expect(selectVertical(dir, repoRoot).prompt).toBe("LINE ONE\nLINE 'TWO'");
  });

  test('virtual module contains only the exact validated prompt as JSON', () => {
    const dir = tempDir();
    const prompt = 'Line 1\n"quoted" \\ slash `tick` </script>';
    writePrompt(dir, `export const CHAT_SYSTEM_PROMPT: string = ${JSON.stringify(prompt)};`);
    const selected = selectVertical(dir, repoRoot);
    expect(selected.prompt).toBe(prompt);
    expect(selected.projectContext).toBeNull();
    const code = renderVerticalModule(selected.prompt, selected.projectContext);
    expect(code).toBe(
      `export const CHAT_SYSTEM_PROMPT = ${JSON.stringify(prompt)};\n` +
        `export const PROJECT_CONTEXT_STARTERS = null;\n`,
    );
    const firstLine = code.split('\n')[0] ?? '';
    expect(JSON.parse(firstLine.slice('export const CHAT_SYSTEM_PROMPT = '.length, -1))).toBe(selected.prompt);
  });

  test('reads an optional localized project-context starter file', () => {
    const dir = tempDir();
    writePrompt(dir, "export const CHAT_SYSTEM_PROMPT: string = 'Valid';");
    writeFileSync(join(dir, 'projectContext.json'), JSON.stringify({ en: 'English starter', cs: 'Český start' }));
    expect(selectVertical(dir, repoRoot).projectContext).toEqual({ en: 'English starter', cs: 'Český start' });
    expect(renderVerticalModule('Valid', { en: 'English starter' })).toContain(
      `export const PROJECT_CONTEXT_STARTERS = ${JSON.stringify({ en: 'English starter' })};`,
    );
  });

  test('rejects an invalid optional project-context starter file', () => {
    const badJson = tempDir();
    writePrompt(badJson, "export const CHAT_SYSTEM_PROMPT: string = 'Valid';");
    writeFileSync(join(badJson, 'projectContext.json'), '{');
    expect(() => selectVertical(badJson, repoRoot)).toThrow('invalid JSON');

    const badLocale = tempDir();
    writePrompt(badLocale, "export const CHAT_SYSTEM_PROMPT: string = 'Valid';");
    writeFileSync(join(badLocale, 'projectContext.json'), JSON.stringify({ de: 'Text' }));
    expect(() => selectVertical(badLocale, repoRoot)).toThrow('unsupported locale');

    const emptyText = tempDir();
    writePrompt(emptyText, "export const CHAT_SYSTEM_PROMPT: string = 'Valid';");
    writeFileSync(join(emptyText, 'projectContext.json'), JSON.stringify({ en: '  ' }));
    expect(() => selectVertical(emptyText, repoRoot)).toThrow('non-empty text');
  });

  test('the default Learning vertical supplies a starter for each supported locale', () => {
    const selected = selectVertical(undefined, repoRoot);
    expect(Object.keys(selected.projectContext ?? {}).sort()).toEqual(['cs', 'en', 'ru']);
    for (const text of Object.values(selected.projectContext ?? {})) expect(text?.trim()).toBeTruthy();
  });

  test('rejects mutable or reassigned exports and executable statements', () => {
    const mutable = tempDir();
    writePrompt(mutable, "export let CHAT_SYSTEM_PROMPT: string = 'Valid';\nCHAT_SYSTEM_PROMPT = '';");
    expect(() => selectVertical(mutable, repoRoot)).toThrow('CHAT_SYSTEM_PROMPT');

    const reassigned = tempDir();
    writePrompt(reassigned, "export const CHAT_SYSTEM_PROMPT = 'Valid';\nCHAT_SYSTEM_PROMPT = '';");
    expect(() => selectVertical(reassigned, repoRoot)).toThrow('only one');

    const unrelated = tempDir();
    writePrompt(unrelated, "console.log('unrelated');\nexport const CHAT_SYSTEM_PROMPT = 'Valid';");
    expect(() => selectVertical(unrelated, repoRoot)).toThrow('only one');

    const concatenated = tempDir();
    writePrompt(concatenated, "export const CHAT_SYSTEM_PROMPT = 'A' + ' B';");
    expect(() => selectVertical(concatenated, repoRoot)).toThrow('directly');

    const interpolated = tempDir();
    writePrompt(interpolated, "export const CHAT_SYSTEM_PROMPT = `A ${'B'}`;");
    expect(() => selectVertical(interpolated, repoRoot)).toThrow('directly');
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
    expect(() => selectVertical(wrongType, repoRoot)).toThrow('directly');

    const wrongAnnotation = tempDir();
    writePrompt(wrongAnnotation, "export const CHAT_SYSTEM_PROMPT: number = 'x';");
    expect(() => selectVertical(wrongAnnotation, repoRoot)).toThrow('string type');

    const empty = tempDir();
    writePrompt(empty, "export const CHAT_SYSTEM_PROMPT: string = '   ';");
    expect(() => selectVertical(empty, repoRoot)).toThrow('empty CHAT_SYSTEM_PROMPT');
  });
});
