import type { CoreCtx } from '../ctx';
import { resolveEffectiveProject } from '../context/buildTurn';
import { getMessage } from '../db/repos/messagesRepo';
import type { ToolCall } from '../llm/types';
import type { MemoryDiagnostics } from '../context/assembleContext';
import type { MemoryScope } from './rules';
import { MemoryConflict, rememberUndo, writeMemory } from './service';
import {
  memoryToolDefinitionFor,
  memoryToolName,
  parseMemoryToolOperations,
  toMemoryOperations,
  type MemoryTools,
} from './writePrompt';

interface MemoryTurn {
  expectedProjectId: string | null;
  threadId: string;
  turnMessageId: string;
  assistantId: string;
  /** Content of the version replaced by an edit. Absent for new turns. */
  previousContent?: string;
}

interface MemoryToolBinding extends MemoryTurn {
  scope: MemoryScope;
  expectedRevision: number;
  includedIds: readonly string[];
}

function result(status: 'applied' | 'unchanged' | 'conflict' | 'invalid_call' | 'not_saved', extra?: { ids?: readonly string[]; revision?: number }): string {
  return JSON.stringify({ status, ...(extra ?? {}) });
}

function parseCallArguments(call: ToolCall): unknown | null {
  try {
    return JSON.parse(call.arguments) as unknown;
  } catch {
    return null;
  }
}

async function commitBinding(ctx: CoreCtx, binding: MemoryToolBinding, call: ToolCall, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const operations = parseMemoryToolOperations(parseCallArguments(call));
  if (!operations) return result('invalid_call');
  try {
    const outcome = await ctx.db.transaction(async (tx) => {
      signal?.throwIfAborted();
      const userMessage = await getMessage(tx, binding.turnMessageId);
      if (
        !userMessage
        || userMessage.threadId !== binding.threadId
        || userMessage.role !== 'user'
        || userMessage.kind !== 'dialogue'
        || userMessage.deletedAt !== null
        || !userMessage.isActiveVersion
      ) return result('invalid_call');
      const assistant = await getMessage(tx, binding.assistantId);
      if (
        !assistant
        || assistant.threadId !== binding.threadId
        || assistant.role !== 'assistant'
        || assistant.kind !== 'dialogue'
        || assistant.deletedAt !== null
        || !assistant.isActiveVersion
        || assistant.status !== 'streaming'
        || assistant.parentId !== binding.turnMessageId
      ) return result('not_saved');
      let currentProjectId: string | null;
      try {
        currentProjectId = (await resolveEffectiveProject(tx, binding.threadId)).projectId;
      } catch {
        return result('conflict');
      }
      if (currentProjectId !== binding.expectedProjectId) return result('conflict');
      if (binding.scope.scope === 'project' && binding.scope.projectId !== binding.expectedProjectId) return result('conflict');
      const included = new Set(binding.includedIds);
      for (const operation of operations) {
        if (!userMessage.content.includes(operation.evidence)) return result('invalid_call');
        if (binding.previousContent !== undefined && binding.previousContent.includes(operation.evidence)) return result('invalid_call');
        if ('targets' in operation) {
          for (const target of operation.targets) {
            if (!included.has(target)) return result('invalid_call');
          }
        }
      }
      signal?.throwIfAborted();
      const applied = await writeMemory(tx, binding.scope, toMemoryOperations(operations), binding.expectedRevision, binding.turnMessageId);
      // Abort after the write rolls the transaction back.
      signal?.throwIfAborted();
      return applied;
    });
    if (typeof outcome === 'string') return outcome;
    // Record only after the transaction commits, so a later provider error keeps it.
    if (outcome.status === 'applied') rememberUndo(ctx, binding.scope, outcome.undoRecord);
    return result(outcome.status, { ids: outcome.ids, revision: outcome.revision });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof MemoryConflict) return result('conflict');
    return result('not_saved');
  }
}

export function createMemoryTools(ctx: CoreCtx, memory: MemoryDiagnostics, turn: MemoryTurn): MemoryTools | undefined {
  if (memory.projectId !== turn.expectedProjectId) return undefined;
  const byName = new Map<string, MemoryToolBinding>();
  for (const scope of memory.scopes) {
    if (!scope.complete || !scope.writeGuidanceIncluded) continue;
    if (scope.scope === 'project' && (!scope.projectId || scope.projectId !== turn.expectedProjectId)) continue;
    byName.set(memoryToolName(scope.scope), {
      ...turn,
      scope: scope.scope === 'project' ? { scope: 'project', projectId: scope.projectId! } : { scope: 'application' },
      expectedRevision: scope.revision,
      includedIds: scope.included.map((entry) => entry.id),
    });
  }
  if (!byName.size) return undefined;
  return {
    definitions: Array.from(byName.values(), (binding) => memoryToolDefinitionFor(binding.scope.scope)),
    async handle(call: ToolCall, signal?: AbortSignal): Promise<string> {
      signal?.throwIfAborted();
      const binding = byName.get(call.name);
      if (!binding) return result('invalid_call');
      return commitBinding(ctx, binding, call, signal);
    },
  };
}
