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

function readStaticString(expression: ts.Expression, constants: Map<string, ts.Expression>, seen = new Set<string>()): string | undefined {
  if (ts.isStringLiteralLike(expression)) return expression.text;
  if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)) {
    return readStaticString(expression.expression, constants, seen);
  }
  if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = readStaticString(expression.left, constants, seen);
    const right = readStaticString(expression.right, constants, seen);
    return left !== undefined && right !== undefined ? left + right : undefined;
  }
  if (ts.isTemplateExpression(expression)) {
    let value = expression.head.text;
    for (const span of expression.templateSpans) {
      const part = readStaticString(span.expression, constants, seen);
      if (part === undefined) return undefined;
      value += part + span.literal.text;
    }
    return value;
  }
  if (ts.isIdentifier(expression)) {
    if (seen.has(expression.text)) return undefined;
    const initializer = constants.get(expression.text);
    if (!initializer) return undefined;
    const next = new Set(seen);
    next.add(expression.text);
    return readStaticString(initializer, constants, next);
  }
  return undefined;
}

export function readChatSystemPrompt(promptFile: string, source: string): string {
  const sourceFile = ts.createSourceFile(promptFile, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS) as SourceFileWithDiagnostics;
  const syntaxError = sourceFile.parseDiagnostics?.[0];
  if (syntaxError) {
    const message = ts.flattenDiagnosticMessageText(syntaxError.messageText, ' ');
    throw new Error(`${promptFile} has a syntax error: ${message}`);
  }
  const constants = new Map<string, ts.Expression>();
  let exportedExpression: ts.Expression | undefined;
  const reexportedLocals = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement)) {
      const exported = statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
        const name = declaration.name.text;
        if (!constants.has(name)) constants.set(name, declaration.initializer);
        if (exported && name === 'CHAT_SYSTEM_PROMPT') exportedExpression = declaration.initializer;
      }
    } else if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) {
        if (element.name.text !== 'CHAT_SYSTEM_PROMPT') continue;
        reexportedLocals.add(element.propertyName?.text ?? element.name.text);
      }
    }
  }
  if (!exportedExpression) {
    const local = reexportedLocals.values().next().value as string | undefined;
    if (local) exportedExpression = constants.get(local);
  }
  if (!exportedExpression) {
    throw new Error(`${promptFile} must export CHAT_SYSTEM_PROMPT as a static non-empty string.`);
  }
  const value = readStaticString(exportedExpression, constants);
  if (value === undefined) {
    throw new Error(`${promptFile} must export CHAT_SYSTEM_PROMPT as a static non-empty string.`);
  }
  if (!value.trim()) {
    throw new Error(`${promptFile} exports an empty CHAT_SYSTEM_PROMPT.`);
  }
  return value;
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

export function verticalPlugin(vertical: SelectedVertical): Plugin {
  const promptFile = resolve(vertical.promptFile);
  return {
    name: 'abrys-vertical-prompt',
    enforce: 'pre',
    resolveId(id) {
      return id === VIRTUAL_VERTICAL_MODULE ? promptFile : null;
    },
  };
}
