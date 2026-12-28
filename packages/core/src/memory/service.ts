import type { CoreCtx } from '../ctx';
import type { SqlDriver } from '../db/sqlDriver';
import { ulid } from '../domain/ulid';
import { memoryValue, replaceMemory } from '../db/repos/memoryRepo';
import { applyOperations, decodeMemory, memoryScope, operations, type ActiveMemoryEntry, type ArchivedMemoryEntry, type DeletedMemoryEntry, type MemoryEntry, type MemoryOperation, type MemoryScope, type MemoryState } from './rules';

export class MemoryConflict extends Error {
  constructor() { super('Memory revision changed'); }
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

function requireRevision(expectedRevision: number | undefined): void {
  if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) {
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
  const { state, ids, changed } = applyOperations(current, batch, newIds, sourceMessageId);
  if (changed) {
    const result = await replaceMemory(db, scope, before, JSON.stringify(state));
    if (result.rowsAffected !== 1) throw new MemoryConflict();
  }
  return { revision: state.revision, ids, status: changed ? 'applied' as const : 'unchanged' as const };
}

export async function changeMemory(ctx: CoreCtx, scope: MemoryScope, input: readonly MemoryOperation[], expectedRevision?: number) {
  requireRevision(expectedRevision);
  const target = memoryScope.parse(scope);
  const batch = operations.parse(input);
  return ctx.db.transaction((tx) => writeMemory(tx, target, batch, expectedRevision));
}
