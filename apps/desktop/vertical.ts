import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import ts from 'typescript';
import type { Plugin } from 'vite';

export const VERTICAL_ENV = 'ABRYS_VERTICAL_DIR';
export const DEFAULT_VERTICAL_DIR = 'verticals/learning';
export const VIRTUAL_VERTICAL_MODULE = 'virtual:abrys/vertical';
export const VERTICAL_PROMPT_FILE = 'prompts/chatSystemPrompt.ts';

export interface SelectedVertical {
  dir: string;
  promptFile: string;
  prompt: string;
}

interface SourceFileWithDiagnostics extends ts.SourceFile {
  parseDiagnostics?: readonly ts.Diagnostic[];
}

export function resolveVerticalDir(raw: string | undefined, repoRoot: string): string {
  if (raw === undefined) return resolve(repoRoot, DEFAULT_VERTICAL_DIR);
  const value = raw.trim();
  if (!value) {
    throw new Error(`${VERTICAL_ENV} is empty. Set a vertical directory or unset it to use ${DEFAULT_VERTICAL_DIR}.`);
  }
  return isAbsolute(value) ? resolve(value) : resolve(repoRoot, value);
}

/**
 * Read one exported const. The file is static prompt data only:
 * `export const CHAT_SYSTEM_PROMPT[: string] = "text"` or a template literal
 * without substitutions. Do not add other statements.
 */
export function readChatSystemPrompt(promptFile: string, source: string): string {
  const sourceFile = ts.createSourceFile(promptFile, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS) as SourceFileWithDiagnostics;
  const syntaxError = sourceFile.parseDiagnostics?.[0];
  if (syntaxError) {
    const message = ts.flattenDiagnosticMessageText(syntaxError.messageText, ' ');
    throw new Error(`${promptFile} has a syntax error: ${message}`);
  }

  if (sourceFile.statements.length !== 1) {
    throw new Error(`${promptFile} must contain only one exported const CHAT_SYSTEM_PROMPT declaration and no other statements.`);
  }
  const statement = sourceFile.statements[0]!;
  if (!ts.isVariableStatement(statement)) {
    throw new Error(`${promptFile} must contain only one exported const CHAT_SYSTEM_PROMPT declaration and no other statements.`);
  }
  const modifiers = statement.modifiers ?? [];
  if (modifiers.length !== 1 || modifiers[0]!.kind !== ts.SyntaxKind.ExportKeyword) {
    throw new Error(`${promptFile} must export CHAT_SYSTEM_PROMPT with a single export modifier.`);
  }
  if (!(statement.declarationList.flags & ts.NodeFlags.Const)) {
    throw new Error(`${promptFile} must declare CHAT_SYSTEM_PROMPT with const.`);
  }
  if (statement.declarationList.declarations.length !== 1) {
    throw new Error(`${promptFile} must contain only one exported const CHAT_SYSTEM_PROMPT declaration and no other statements.`);
  }
  const declaration = statement.declarationList.declarations[0]!;
  if (!ts.isIdentifier(declaration.name) || declaration.name.text !== 'CHAT_SYSTEM_PROMPT') {
    throw new Error(`${promptFile} must declare CHAT_SYSTEM_PROMPT.`);
  }
  if (declaration.type && declaration.type.kind !== ts.SyntaxKind.StringKeyword) {
    throw new Error(`${promptFile} must use the string type for CHAT_SYSTEM_PROMPT.`);
  }
  const initializer = declaration.initializer;
  if (!initializer || (!ts.isStringLiteral(initializer) && !ts.isNoSubstitutionTemplateLiteral(initializer))) {
    throw new Error(`${promptFile} must initialize CHAT_SYSTEM_PROMPT directly with a non-empty string literal or a template literal without substitutions.`);
  }
  if (!initializer.text.trim()) {
    throw new Error(`${promptFile} exports an empty CHAT_SYSTEM_PROMPT.`);
  }
  return initializer.text;
}

export function selectVertical(raw: string | undefined, repoRoot: string): SelectedVertical {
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
  return { dir, promptFile, prompt };
}

/** Build a virtual module that contains only the validated prompt as JSON data. */
export function renderVerticalModule(prompt: string): string {
  return `export const CHAT_SYSTEM_PROMPT = ${JSON.stringify(prompt)};\n`;
}

export function verticalPlugin(vertical: SelectedVertical): Plugin {
  const resolvedId = `\0${VIRTUAL_VERTICAL_MODULE}`;
  return {
    name: 'abrys-vertical-prompt',
    enforce: 'pre',
    resolveId(id) {
      return id === VIRTUAL_VERTICAL_MODULE ? resolvedId : null;
    },
    load(id) {
      if (id !== resolvedId) return null;
      return renderVerticalModule(vertical.prompt);
    },
  };
}
