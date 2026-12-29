import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  DEFAULT_KNOWLEDGE_ENGINE,
  DEFAULT_VERTICAL_DIR,
  KNOWLEDGE_ENGINE_PACKAGES,
  parseVerticalConfig,
  renderVerticalModule,
  resolveKnowledgeEngine,
  resolveVerticalDir,
  selectVertical,
  type KnowledgeEnginePackage,
} from '../vertical';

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

function writeConfig(dir: string, source: string) {
  writeFileSync(join(dir, 'config.json'), source);
}

const fixtureEngine: KnowledgeEnginePackage = {
  name: '@abrys/fixture-knowledge-engine',
  importSpecifier: resolve(
    repoRoot,
    'apps/desktop/test/fixtures/fixture-knowledge-engine/index.ts',
  ),
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('vertical selection', () => {
  test('unset uses Learning and relative paths resolve from the repository root', () => {
    expect(resolveVerticalDir(undefined, repoRoot)).toBe(resolve(repoRoot, DEFAULT_VERTICAL_DIR));
    expect(resolveVerticalDir('verticals/learning', repoRoot)).toBe(
      resolve(repoRoot, 'verticals/learning'),
    );
    expect(resolveVerticalDir('./verticals/learning/', repoRoot)).toBe(
      resolve(repoRoot, 'verticals/learning'),
    );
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

  test('virtual module contains only the exact validated prompt and one static engine import', () => {
    const dir = tempDir();
    const prompt = 'Line 1\n"quoted" \\ slash `tick` </script>';
    writePrompt(dir, `export const CHAT_SYSTEM_PROMPT: string = ${JSON.stringify(prompt)};`);
    const selected = selectVertical(dir, repoRoot);
    expect(selected.prompt).toBe(prompt);
    const code = renderVerticalModule(selected);
    expect(code).toBe(
      `export const CHAT_SYSTEM_PROMPT = ${JSON.stringify(prompt)};\n` +
        `export { buildMap, generateSummary, generateNotes, buildChatContext } from ${JSON.stringify('@abrys/learning-knowledge-engine')};\n`,
    );
    const match = /^export const CHAT_SYSTEM_PROMPT = (.*);\n/m.exec(code);
    expect(JSON.parse(match?.[1] ?? 'null')).toBe(selected.prompt);
    expect(code).not.toContain('import(');
  });

  test('rejects mutable or reassigned exports and executable statements', () => {
    const mutable = tempDir();
    writePrompt(
      mutable,
      "export let CHAT_SYSTEM_PROMPT: string = 'Valid';\nCHAT_SYSTEM_PROMPT = '';",
    );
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
    expect(() => selectVertical(join(tempDir(), 'missing'), repoRoot)).toThrow(
      'missing vertical directory',
    );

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

  test('the default Learning vertical selects its config engine without a diagnostic', () => {
    const selected = selectVertical(undefined, repoRoot);
    expect(selected.knowledgeEngine.name).toBe('@abrys/learning-knowledge-engine');
    expect(selected.knowledgeEngine.importSpecifier).toBe('@abrys/learning-knowledge-engine');
    expect(selected.configFile).toBe(join(resolve(repoRoot, DEFAULT_VERTICAL_DIR), 'config.json'));
    expect(selected.diagnostic).toBeNull();
  });

  test('a legacy prompt-only vertical defaults to the learning engine with a diagnostic', () => {
    const dir = tempDir();
    writePrompt(dir, "export const CHAT_SYSTEM_PROMPT: string = 'LEGACY PROMPT';");
    const selected = selectVertical(dir, repoRoot);
    expect(selected.knowledgeEngine).toBe(DEFAULT_KNOWLEDGE_ENGINE);
    expect(selected.diagnostic).toContain('has no config.json');
    expect(selected.diagnostic).toContain('@abrys/learning-knowledge-engine');
  });

  test('a config file selects the named allowlisted engine', () => {
    const dir = tempDir();
    writePrompt(dir, "export const CHAT_SYSTEM_PROMPT: string = 'CONFIG PROMPT';");
    writeConfig(dir, '{"knowledgeEngine": "@abrys/fixture-knowledge-engine"}');
    const selected = selectVertical(dir, repoRoot, [fixtureEngine]);
    expect(selected.knowledgeEngine).toBe(fixtureEngine);
    expect(selected.diagnostic).toBeNull();
    expect(renderVerticalModule(selected)).toContain(
      `from ${JSON.stringify(fixtureEngine.importSpecifier)}`,
    );
    expect(renderVerticalModule(selected)).not.toContain('@abrys/learning-knowledge-engine');
  });

  test('an explicit unknown package fails selection and names the allowlist', () => {
    const dir = tempDir();
    writePrompt(dir, "export const CHAT_SYSTEM_PROMPT: string = 'UNKNOWN PROMPT';");
    writeConfig(dir, '{"knowledgeEngine": "@abrys/unknown-knowledge-engine"}');
    expect(() => selectVertical(dir, repoRoot)).toThrow(
      'Unknown knowledgeEngine "@abrys/unknown-knowledge-engine"',
    );
    expect(() => selectVertical(dir, repoRoot)).toThrow('@abrys/learning-knowledge-engine');
  });

  test('config parsing rejects non-static and malformed shapes', () => {
    const configFile = 'config.json';
    expect(() => parseVerticalConfig('{', configFile)).toThrow('is not valid JSON');
    expect(() => parseVerticalConfig('[]', configFile)).toThrow('JSON object');
    expect(() => parseVerticalConfig('null', configFile)).toThrow('JSON object');
    expect(() => parseVerticalConfig('{}', configFile)).toThrow('exactly one knowledgeEngine');
    expect(() =>
      parseVerticalConfig('{"knowledgeEngine": "@abrys/x", "extra": true}', configFile),
    ).toThrow('no other fields');
    expect(() => parseVerticalConfig('{"knowledgeEngine": 42}', configFile)).toThrow(
      'non-empty package name',
    );
    expect(() => parseVerticalConfig('{"knowledgeEngine": ""}', configFile)).toThrow(
      'non-empty package name',
    );
    expect(() => parseVerticalConfig('{"knowledgeEngine": "@abrys/x"}', configFile)).not.toThrow();
    expect(parseVerticalConfig('{"knowledgeEngine": "@abrys/x"}', configFile)).toEqual({
      knowledgeEngine: '@abrys/x',
    });
    expect(() =>
      resolveKnowledgeEngine({ knowledgeEngine: '@abrys/x' }, KNOWLEDGE_ENGINE_PACKAGES),
    ).toThrow('Unknown knowledgeEngine');
  });

  test('a malformed config file in a vertical fails selection', () => {
    const dir = tempDir();
    writePrompt(dir, "export const CHAT_SYSTEM_PROMPT: string = 'BAD CONFIG';");
    writeConfig(dir, '{"knowledgeEngine":}');
    expect(() => selectVertical(dir, repoRoot)).toThrow('is not valid JSON');
  });
});
