import { z } from 'zod';

const text = z.string().trim().min(1);
const id = z.string().ulid();
const statement = { context: text, content: text };
export const memoryScope = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('application') }).strict(),
  z.object({ scope: z.literal('project'), projectId: z.string().trim().min(1) }).strict(),
]);
export type MemoryScope = z.infer<typeof memoryScope>;

// Stored text is written already trimmed. Reject padded stored text instead
// of silently normalizing it on the next write.
const storedText = z.string().min(1).refine((value) => value.trim() === value);
const storedEntry = z.union([
  z.object({ id, context: storedText, content: storedText, category: storedText.optional(), sourceMessageId: storedText.optional(),
    status: z.enum(['active', 'archived']) }).strict(),
  z.object({ id, status: z.literal('deleted') }).strict(),
]);
export type MemoryEntry = z.infer<typeof storedEntry>;
export type MemoryState = { revision: number; entries: MemoryEntry[] };
export type ActiveMemoryEntry = MemoryEntry & { status: 'active'; context: string; content: string };
export type ArchivedMemoryEntry = MemoryEntry & { status: 'archived'; context: string; content: string };
export type DeletedMemoryEntry = { id: string; status: 'deleted' };
const stored = z.object({
  revision: z.number().int().safe().nonnegative(),
  entries: z.array(storedEntry),
}).strict();

const targets = z.array(id).length(1);
export const addOperation = z.object({ operation: z.literal('add'), ...statement, category: text.optional() }).strict();
export const updateOperation = z.object({ operation: z.literal('update'), targets, ...statement }).strict();
export const mergeOperation = z.object({ operation: z.literal('merge'), targets: z.array(id).min(2), ...statement }).strict();
export const archiveOperation = z.object({ operation: z.literal('archive'), targets }).strict();
export const operations = z.array(z.discriminatedUnion('operation', [
  addOperation,
  updateOperation,
  mergeOperation,
  archiveOperation,
  z.object({ operation: z.literal('restore'), targets }).strict(),
  z.object({ operation: z.literal('delete'), targets, confirmed: z.literal(true) }).strict(),
])).min(1);
export type MemoryOperation = z.infer<typeof operations>[number];
export type MemoryUndoPrevious = { id: string; entry: MemoryEntry | null };
export interface MemoryUndoRecord { revision: number; previous: MemoryUndoPrevious[]; }

function validate(entries: readonly MemoryEntry[]) {
  const ids = new Set<string>();
  const active = new Set<string>();
  for (const item of entries) {
    if (ids.has(item.id)) throw new Error('Duplicate memory ID');
    ids.add(item.id);
    if (item.status !== 'active') continue;
    const key = JSON.stringify([item.context, item.content]);
    if (active.has(key)) throw new Error('Duplicate active entry');
    active.add(key);
  }
}

export function decodeMemory(value: string | null): MemoryState {
  if (value === null) return { revision: 0, entries: [] };
  try {
    const state = stored.parse(JSON.parse(value));
    validate(state.entries);
    return state;
  } catch {
    throw new Error('Invalid stored memory');
  }
}

export function applyOperations(state: MemoryState, batch: readonly MemoryOperation[], newIds: readonly string[], sourceMessageId?: string) {
  const entries = state.entries.slice();
  const ids = new Set<string>();
  const previous: MemoryUndoPrevious[] = [];
  let next = 0;
  for (const op of batch) {
    if (op.operation === 'add') {
      const existing = entries.find(e => e.status === 'active' && e.context === op.context && e.content === op.content);
      const key = newIds[next++]!;
      ids.add(existing?.id ?? key);
      if (existing) continue;
      entries.push({ id: key, status: 'active', context: op.context, content: op.content,
        ...(op.category ? { category: op.category } : {}), ...(sourceMessageId ? { sourceMessageId } : {}) });
      previous.push({ id: key, entry: null });
      continue;
    }
    for (const [position, key] of op.targets.entries()) {
      const index = entries.findIndex(e => e.id === key);
      const item = entries[index];
      if (!item || item.status === 'deleted' || ids.has(key)) throw new Error('Invalid memory target');
      ids.add(key);
      if (op.operation === 'delete') {
        entries[index] = { id: key, status: 'deleted' };
      } else if (op.operation === 'restore') {
        if (item.status !== 'archived') throw new Error('Entry is not archived');
        entries[index] = { ...item, status: 'active' };
      } else {
        if (item.status !== 'active') throw new Error('Entry is not active');
        if (op.operation === 'archive' || position > 0) {
          entries[index] = { ...item, status: 'archived' };
        } else {
          if (item.context === op.context && item.content === op.content) continue;
          const updated = { ...item, context: op.context, content: op.content };
          if (sourceMessageId) updated.sourceMessageId = sourceMessageId;
          else delete updated.sourceMessageId;
          entries[index] = updated;
        }
      }
      previous.push({ id: key, entry: item });
    }
  }
  validate(entries);
  const changed = previous.length > 0;
  const revision = state.revision + Number(changed);
  if (!Number.isSafeInteger(revision)) throw new Error('Memory revision limit');
  // A permanent deletion invalidates undo for the entire batch.
  const undoRecord = batch.some(op => op.operation === 'delete') ? null : { revision, previous };
  return { state: { revision, entries }, ids: [...ids], changed, undoRecord };
}

export function applyUndo(state: MemoryState, previous: readonly MemoryUndoPrevious[]): MemoryState {
  const entries = state.entries.slice();
  for (const item of previous) {
    const index = entries.findIndex((entry) => entry.id === item.id);
    if (index < 0) throw new Error('Invalid memory undo target');
    if (item.entry === null) entries.splice(index, 1);
    else entries[index] = { ...item.entry };
  }
  validate(entries);
  const revision = state.revision + 1;
  if (!Number.isSafeInteger(revision)) throw new Error('Memory revision limit');
  return { revision, entries };
}
