import type { CoreCtx } from '../ctx';
import type { SqlDriver } from '../db/sqlDriver';
import { ulid } from '../domain/ulid';
import { memoryValue, replaceMemory } from '../db/repos/memoryRepo';
import { applyOperations, applyUndo, decodeMemory, memoryScope, operations, type ActiveMemoryEntry, type ArchivedMemoryEntry, type DeletedMemoryEntry, type MemoryEntry, type MemoryOperation, type MemoryScope, type MemoryState, type MemoryUndoRecord } from './rules';

export class MemoryConflict extends Error {
  constructor() { super('Memory revision changed'); }
}

const undoByContext = new WeakMap<CoreCtx, Map<string, MemoryUndoRecord>>();

function scopeKey(scope: MemoryScope): string {
  return scope.scope === 'application' ? 'application' : `project:${scope.projectId}`;
}

export function discardMemoryUndo(ctx: CoreCtx, scope: MemoryScope): void {
  undoByContext.get(ctx)?.delete(scopeKey(scope));
}

function discardMemoryUndoIfCurrent(ctx: CoreCtx, scope: MemoryScope, record: MemoryUndoRecord): void {
  const byScope = undoByContext.get(ctx);
  if (byScope?.get(scopeKey(scope)) === record) byScope.delete(scopeKey(scope));
}

/** Store one undo record after a transaction commits. A null record clears the scope. */
export function rememberUndo(ctx: CoreCtx, scope: MemoryScope, record: MemoryUndoRecord | null): void {
  if (record === null) {
    discardMemoryUndo(ctx, scope);
    return;
  }
  let byScope = undoByContext.get(ctx);
  if (!byScope) {
    byScope = new Map();
    undoByContext.set(ctx, byScope);
  }
  byScope.set(scopeKey(scope), record);
}

export function readMemory(ctx: CoreCtx, scope: MemoryScope): Promise<MemoryState>;
export function readMemory(ctx: CoreCtx, scope: MemoryScope, status: 'active'): Promise<{ revision: number; entries: ActiveMemoryEntry[] }>;
export function readMemory(ctx: CoreCtx, scope: MemoryScope, status: 'archived'): Promise<{ revision: number; entries: ArchivedMemoryEntry[] }>;
export function readMemory(ctx: CoreCtx, scope: MemoryScope, status: 'deleted'): Promise<{ revision: number; entries: DeletedMemoryEntry[] }>;
export function readMemory(ctx: CoreCtx, scope: MemoryScope, status?: MemoryEntry['status']): Promise<MemoryState>;
export async function readMemory(ctx: CoreCtx, scope: MemoryScope, status?: MemoryEntry['status']) {
  if (status !== undefined && status !== 'active' && status !== 'archived' && status !== 'deleted') {
    throw new Error('Invalid memory status');
  }
  const state = decodeMemory(await memoryValue(ctx.db, memoryScope.parse(scope)));
  return status ? { revision: state.revision, entries: state.entries.filter(e => e.status === status) } : state;
}

function requireRevision(expectedRevision: number): void {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new Error('Invalid memory revision');
  }
}

function requireSourceMessageId(sourceMessageId: string | undefined): void {
  if (sourceMessageId !== undefined && !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(sourceMessageId)) {
    throw new Error('Invalid memory source message');
  }
}

/**
 * Write one batch on the supplied driver handle. Callers own the
 * transaction. The direct API opens one. The model tool opens one and
 * runs its commit checks on the same handle. A trusted caller may supply
 * a source message ID. The public API never accepts one.
 */
export async function writeMemory(
  db: SqlDriver,
  scope: MemoryScope,
  batch: readonly MemoryOperation[],
  expectedRevision?: number,
  sourceMessageId?: string,
) {
  requireSourceMessageId(sourceMessageId);
  const newIds = batch.filter(op => op.operation === 'add').map(() => ulid());
  const before = await memoryValue(db, scope);
  const current = decodeMemory(before);
  if (expectedRevision !== undefined && current.revision !== expectedRevision) throw new MemoryConflict();
  const { state, ids, changed, undoRecord } = applyOperations(current, batch, newIds, sourceMessageId);
  if (changed) {
    const result = await replaceMemory(db, scope, before, JSON.stringify(state));
    if (result.rowsAffected !== 1) throw new MemoryConflict();
  }
  return { revision: state.revision, ids, status: changed ? 'applied' as const : 'unchanged' as const, undoRecord };
}

export async function changeMemory(ctx: CoreCtx, scope: MemoryScope, input: readonly MemoryOperation[], expectedRevision?: number) {
  if (expectedRevision !== undefined) requireRevision(expectedRevision);
  const target = memoryScope.parse(scope);
  const batch = operations.parse(input);
  const result = await ctx.db.transaction((tx) => writeMemory(tx, target, batch, expectedRevision));
  const { undoRecord, ...publicResult } = result;
  if (result.status === 'applied') rememberUndo(ctx, target, undoRecord);
  return publicResult;
}

export async function undoAvailability(ctx: CoreCtx, scope: MemoryScope): Promise<number | null> {
  const target = memoryScope.parse(scope);
  const record = undoByContext.get(ctx)?.get(scopeKey(target));
  if (!record) return null;
  const current = decodeMemory(await memoryValue(ctx.db, target));
  if (current.revision !== record.revision) {
    discardMemoryUndoIfCurrent(ctx, target, record);
    return null;
  }
  return record.revision;
}

export async function undoMemory(ctx: CoreCtx, scope: MemoryScope, expectedRevision: number) {
  requireRevision(expectedRevision);
  const target = memoryScope.parse(scope);
  const record = undoByContext.get(ctx)?.get(scopeKey(target));
  if (!record) throw new Error('No memory undo available');
  if (expectedRevision !== record.revision) throw new MemoryConflict();
  try {
    const result = await ctx.db.transaction(async (tx) => {
      const before = await memoryValue(tx, target);
      const current = decodeMemory(before);
      if (current.revision !== record.revision) {
        throw new MemoryConflict();
      }
      const restored = applyUndo(current, record.previous);
      const replaced = await replaceMemory(tx, target, before, JSON.stringify(restored));
      if (replaced.rowsAffected !== 1) {
        throw new MemoryConflict();
      }
      return { revision: restored.revision, ids: record.previous.map((item) => item.id), status: 'applied' as const };
    });
    discardMemoryUndoIfCurrent(ctx, target, record);
    return result;
  } catch (error) {
    if (error instanceof MemoryConflict) discardMemoryUndoIfCurrent(ctx, target, record);
    throw error;
  }
}
