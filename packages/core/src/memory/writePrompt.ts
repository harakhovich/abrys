import { z } from 'zod';
import type { ToolCall, ToolDefinition } from '../llm/types';
import { addOperation, archiveOperation, mergeOperation, updateOperation, type MemoryOperation } from './rules';

export const PROJECT_MEMORY_WRITE_TOOL = 'change_project_memory';
export const APPLICATION_MEMORY_WRITE_TOOL = 'change_application_memory';

export function memoryToolName(scope: 'application' | 'project'): string {
  return scope === 'project' ? PROJECT_MEMORY_WRITE_TOOL : APPLICATION_MEMORY_WRITE_TOOL;
}

export const PROJECT_MEMORY_WRITE_PROMPT =
  'Decide what to save in the project. ' +
  'Would losing this statement make a later project answer less useful or force the user to repeat an important decision? ' +
  'Use only the current user message. Skip speculation, quotations, secrets, temporary requests, and tool results. ' +
  'Do not turn a request for all projects into a project entry. ' +
  'Compare the statement with the enabled project field and active project entries. Skip an equivalent statement. ' +
  'If the scope or intent is unclear, ask a question. Make no change. ' +
  'For a new lasting decision, use add. For a clear correction, update the existing ID. ' +
  'In context, state the subject and when the entry applies. In content, state what to remember. ' +
  'Preserve conditions, units, and negation. Copy the supporting words into evidence. ' +
  'Merge compatible entries only when the user asks to combine them. Keep different cases separate. ' +
  'Archive a rule when the user explicitly asks to stop using it. Only the user can delete it permanently. ' +
  'Put all project changes in one operations array. Call change_project_memory once. ' +
  'Never supply a scope, project ID, revision, source ID, or confirmation. ' +
  'Wait for the tool result. For applied, say what changed. Use the new values for the rest of this answer. ' +
  'For unchanged, do not claim a new save. For conflict, explain that the data changed. Do not repeat the old call. ' +
  'For invalid_call or not_saved, say that the change was not saved. ' +
  'If the required tool is unavailable, do not promise that you saved anything. ' +
  'Never describe an archive as permanent deletion.';

const evidence = z.string().refine((value) => value.trim().length > 0);

export const memoryToolOperations = z.array(z.discriminatedUnion('operation', [
  addOperation.extend({ evidence }).strict(),
  updateOperation.extend({ evidence }).strict(),
  mergeOperation.extend({ evidence }).strict(),
  archiveOperation.extend({ evidence }).strict(),
])).min(1);

export type MemoryToolOperation = z.infer<typeof memoryToolOperations>[number];

const memoryToolArguments = z.object({ operations: memoryToolOperations }).strict();

function operationSchema(operation: string, required: string[], properties: Record<string, unknown>): Record<string, unknown> {
  return { type: 'object', additionalProperties: false, required, properties: { operation: { type: 'string', enum: [operation] }, ...properties } };
}

const textProperty = { type: 'string', minLength: 1 };
const evidenceProperty = { type: 'string', minLength: 1 };

function memoryToolDefinition(name: string, description: string): ToolDefinition {
  const targetItems = { type: 'array', items: { type: 'string' } };
  return {
    name,
    description,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['operations'],
      properties: {
        operations: {
          type: 'array',
          minItems: 1,
          items: {
            anyOf: [
              operationSchema('add', ['operation', 'context', 'content', 'evidence'], {
                context: textProperty, content: textProperty, category: textProperty, evidence: evidenceProperty,
              }),
              operationSchema('update', ['operation', 'targets', 'context', 'content', 'evidence'], {
                targets: { ...targetItems, minItems: 1, maxItems: 1 }, context: textProperty, content: textProperty, evidence: evidenceProperty,
              }),
              operationSchema('merge', ['operation', 'targets', 'context', 'content', 'evidence'], {
                targets: { ...targetItems, minItems: 2 }, context: textProperty, content: textProperty, evidence: evidenceProperty,
              }),
              operationSchema('archive', ['operation', 'targets', 'evidence'], {
                targets: { ...targetItems, minItems: 1, maxItems: 1 }, evidence: evidenceProperty,
              }),
            ],
          },
        },
      },
    },
  };
}

export function memoryToolDefinitionFor(scope: 'application' | 'project'): ToolDefinition {
  return scope === 'project'
    ? memoryToolDefinition(PROJECT_MEMORY_WRITE_TOOL, 'Change memory for the current project. Send one operations array. Each operation needs exact evidence from the current user message. Do not send a scope, project ID, revision, source ID, or confirmation.')
    : memoryToolDefinition(APPLICATION_MEMORY_WRITE_TOOL, 'Change application memory that applies across projects. Send one operations array. Each operation needs exact evidence from the current user message. Do not send a scope, project ID, revision, source ID, or confirmation.');
}

export interface MemoryTools {
  definitions: ToolDefinition[];
  handle: (call: ToolCall, signal?: AbortSignal) => Promise<string>;
}

/**
 * Validate tool arguments before any write. This function is pure.
 * It rejects extra fields, forbidden operations, and duplicate targets.
 * Evidence matching and target membership are checked at commit.
 */
export function parseMemoryToolOperations(raw: unknown): MemoryToolOperation[] | null {
  const parsed = memoryToolArguments.safeParse(raw);
  if (!parsed.success) return null;
  const seen = new Set<string>();
  for (const operation of parsed.data.operations) {
    if ('targets' in operation) {
      for (const target of operation.targets) {
        if (seen.has(target)) return null;
        seen.add(target);
      }
    }
  }
  return parsed.data.operations;
}

export function toMemoryOperations(operations: readonly MemoryToolOperation[]): MemoryOperation[] {
  return operations.map((operation) => {
    const { evidence: _evidence, ...rest } = operation;
    return rest;
  });
}
