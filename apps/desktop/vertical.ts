import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import ts from 'typescript';
import type { Plugin } from 'vite';

export const VERTICAL_ENV = 'ABRYS_VERTICAL_DIR';
export const DEFAULT_VERTICAL_DIR = 'verticals/learning';
export const VIRTUAL_VERTICAL_MODULE = 'virtual:abrys/vertical';
export const VERTICAL_PROMPT_FILE = 'prompts/chatSystemPrompt.ts';
export const VERTICAL_CONFIG_FILE = 'config.json';

/** One trusted knowledge engine package. The build emits a static import from it. */
export interface KnowledgeEnginePackage {
  readonly name: string;
  readonly importSpecifier: string;
}

/**
 * Static allowlist of knowledge engine packages. The build selects one
 * entry by name from a vertical config file. It never discovers packages
 * at runtime. Add a package here only after the package passes its own
 * typecheck against the KnowledgeEngine contract.
 */
export const KNOWLEDGE_ENGINE_PACKAGES: readonly KnowledgeEnginePackage[] = [
  { name: '@abrys/learning-knowledge-engine', importSpecifier: '@abrys/learning-knowledge-engine' },
];

export const DEFAULT_KNOWLEDGE_ENGINE: KnowledgeEnginePackage = KNOWLEDGE_ENGINE_PACKAGES[0]!;

export const KNOWLEDGE_ENGINE_EXPORTS = [
  'buildMap',
  'generateSummary',
  'generateNotes',
  'buildChatContext',
] as const;

export interface SelectedVertical {
  dir: string;
  promptFile: string;
  prompt: string;
  configFile: string;
  knowledgeEngine: KnowledgeEnginePackage;
  diagnostic: string | null;
}

/** Static JSON value. The config parser validates this shape at the boundary. */
export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** Accepted vertical config. It names one knowledge engine package. */
export interface VerticalConfig {
  readonly knowledgeEngine: string;
}

interface SourceFileWithDiagnostics extends ts.SourceFile {
  parseDiagnostics?: readonly ts.Diagnostic[];
}

export function resolveVerticalDir(raw: string | undefined, repoRoot: string): string {
  if (raw === undefined) return resolve(repoRoot, DEFAULT_VERTICAL_DIR);
  const value = raw.trim();
  if (!value) {
    throw new Error(
      `${VERTICAL_ENV} is empty. Set a vertical directory or unset it to use ${DEFAULT_VERTICAL_DIR}.`,
    );
  }
  return isAbsolute(value) ? resolve(value) : resolve(repoRoot, value);
}

/**
 * Read one exported const. The file is static prompt data only:
 * `export const CHAT_SYSTEM_PROMPT[: string] = "text"` or a template literal
 * without substitutions. Do not add other statements.
 */
export function readChatSystemPrompt(promptFile: string, source: string): string {
  const sourceFile = ts.createSourceFile(
    promptFile,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  ) as SourceFileWithDiagnostics;
  const syntaxError = sourceFile.parseDiagnostics?.[0];
  if (syntaxError) {
    const message = ts.flattenDiagnosticMessageText(syntaxError.messageText, ' ');
    throw new Error(`${promptFile} has a syntax error: ${message}`);
  }

  if (sourceFile.statements.length !== 1) {
    throw new Error(
      `${promptFile} must contain only one exported const CHAT_SYSTEM_PROMPT declaration and no other statements.`,
    );
  }
  const statement = sourceFile.statements[0]!;
  if (!ts.isVariableStatement(statement)) {
    throw new Error(
      `${promptFile} must contain only one exported const CHAT_SYSTEM_PROMPT declaration and no other statements.`,
    );
  }
  const modifiers = statement.modifiers ?? [];
  if (modifiers.length !== 1 || modifiers[0]!.kind !== ts.SyntaxKind.ExportKeyword) {
    throw new Error(`${promptFile} must export CHAT_SYSTEM_PROMPT with a single export modifier.`);
  }
  if (!(statement.declarationList.flags & ts.NodeFlags.Const)) {
    throw new Error(`${promptFile} must declare CHAT_SYSTEM_PROMPT with const.`);
  }
  if (statement.declarationList.declarations.length !== 1) {
    throw new Error(
      `${promptFile} must contain only one exported const CHAT_SYSTEM_PROMPT declaration and no other statements.`,
    );
  }
  const declaration = statement.declarationList.declarations[0]!;
  if (!ts.isIdentifier(declaration.name) || declaration.name.text !== 'CHAT_SYSTEM_PROMPT') {
    throw new Error(`${promptFile} must declare CHAT_SYSTEM_PROMPT.`);
  }
  if (declaration.type && declaration.type.kind !== ts.SyntaxKind.StringKeyword) {
    throw new Error(`${promptFile} must use the string type for CHAT_SYSTEM_PROMPT.`);
  }
  const initializer = declaration.initializer;
  if (
    !initializer ||
    (!ts.isStringLiteral(initializer) && !ts.isNoSubstitutionTemplateLiteral(initializer))
  ) {
    throw new Error(
      `${promptFile} must initialize CHAT_SYSTEM_PROMPT directly with a non-empty string literal or a template literal without substitutions.`,
    );
  }
  if (!initializer.text.trim()) {
    throw new Error(`${promptFile} exports an empty CHAT_SYSTEM_PROMPT.`);
  }
  return initializer.text;
}

function isJsonRecord(value: JsonValue): value is { readonly [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse one static vertical config file. The file must be a JSON object
 * with exactly one string field, knowledgeEngine. It must not contain
 * code. The caller resolves the name against the static allowlist.
 */
export function parseVerticalConfig(source: string, configFile: string): VerticalConfig {
  let parsed: JsonValue;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error(`${configFile} is not valid JSON.`);
  }
  if (!isJsonRecord(parsed)) {
    throw new Error(
      `${configFile} must contain a JSON object with exactly one knowledgeEngine field.`,
    );
  }
  const keys = Object.keys(parsed);
  if (keys.length !== 1 || keys[0] !== 'knowledgeEngine') {
    throw new Error(
      `${configFile} must contain exactly one knowledgeEngine field and no other fields.`,
    );
  }
  const name = parsed.knowledgeEngine;
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error(`${configFile} must set knowledgeEngine to a non-empty package name.`);
  }
  return { knowledgeEngine: name };
}

/** Resolve one config engine name against the static allowlist. */
export function resolveKnowledgeEngine(
  config: VerticalConfig,
  packages: readonly KnowledgeEnginePackage[],
): KnowledgeEnginePackage {
  const selected = packages.find((pkg) => pkg.name === config.knowledgeEngine);
  if (!selected) {
    const allowed = packages.map((pkg) => pkg.name).join(', ');
    throw new Error(
      `Unknown knowledgeEngine "${config.knowledgeEngine}". Allowed packages: ${allowed}.`,
    );
  }
  return selected;
}

export function selectVertical(
  raw: string | undefined,
  repoRoot: string,
  packages: readonly KnowledgeEnginePackage[] = KNOWLEDGE_ENGINE_PACKAGES,
): SelectedVertical {
  if (packages.length === 0) throw new Error('No knowledge engine packages are allowlisted.');
  const dir = resolveVerticalDir(raw, repoRoot);
  let dirStat;
  try {
    dirStat = statSync(dir);
  } catch {
    throw new Error(`${VERTICAL_ENV} points to a missing vertical directory: ${dir}`);
  }
  if (!dirStat.isDirectory()) {
    throw new Error(`${VERTICAL_ENV} must point to a vertical directory: ${dir}`);
  }
  const promptFile = join(dir, VERTICAL_PROMPT_FILE);
  let source: string;
  try {
    if (!statSync(promptFile).isFile()) throw new Error('not a file');
    source = readFileSync(promptFile, 'utf8');
  } catch {
    throw new Error(`Vertical directory "${dir}" is missing ${VERTICAL_PROMPT_FILE}.`);
  }
  const prompt = readChatSystemPrompt(promptFile, source);
  const configFile = join(dir, VERTICAL_CONFIG_FILE);
  const configStat = readStat(configFile);
  let knowledgeEngine: KnowledgeEnginePackage;
  let diagnostic: string | null = null;
  if (configStat?.isFile()) {
    knowledgeEngine = resolveKnowledgeEngine(
      parseVerticalConfig(readFileSync(configFile, 'utf8'), configFile),
      packages,
    );
  } else if (configStat !== null) {
    throw new Error(`${configFile} must be a file.`);
  } else {
    // Legacy prompt-only vertical. Keep the first allowlisted engine
    // and report the fallback once, at build or test setup time.
    knowledgeEngine = packages[0]!;
    diagnostic = `Vertical "${dir}" has no ${VERTICAL_CONFIG_FILE}. Using the default knowledge engine ${knowledgeEngine.name}.`;
  }
  return { dir, promptFile, prompt, configFile, knowledgeEngine, diagnostic };
}

function readStat(path: string): ReturnType<typeof statSync> | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

/**
 * Build a virtual module that contains only the validated prompt as JSON
 * data and one static re-export of the four KnowledgeEngine functions
 * from the selected package. The emitted import is a literal package
 * specifier from the static allowlist. No other module is imported.
 */
export function renderVerticalModule(vertical: SelectedVertical): string {
  const engineExports = KNOWLEDGE_ENGINE_EXPORTS.join(', ');
  return (
    `export const CHAT_SYSTEM_PROMPT = ${JSON.stringify(vertical.prompt)};\n` +
    `export { ${engineExports} } from ${JSON.stringify(vertical.knowledgeEngine.importSpecifier)};\n`
  );
}

export function verticalPlugin(vertical: SelectedVertical): Plugin {
  const resolvedId = `\0${VIRTUAL_VERTICAL_MODULE}`;
  return {
    name: 'abrys-vertical',
    enforce: 'pre',
    resolveId(id) {
      return id === VIRTUAL_VERTICAL_MODULE ? resolvedId : null;
    },
    load(id) {
      if (id !== resolvedId) return null;
      return renderVerticalModule(vertical);
    },
    configResolved(config) {
      if (vertical.diagnostic !== null) config.logger.warn(vertical.diagnostic);
    },
  };
}
