import type { MessageKind } from '../domain/types';
import type { ChatMessage, ModelCapabilities } from '../llm/types';
import { estimateTokens } from './tokens';

export type LayerId = 'system' | 'instructions' | 'memory' | 'summaries' | 'branch' | 'context' | 'path' | 'retrieved' | 'turn';
export type RetrievalMode = 'hybrid' | 'fts-only' | 'none';

export interface Item {
  id: string;
  layer: LayerId;
  role: Exclude<ChatMessage['role'], 'tool'>;
  content: string;
  pinned: boolean;
  priority: number;
  seq?: number;
  kind?: MessageKind;
  fit?: (maxTokens: number) => string;
  /** Reserve the tool schema only while its guidance is present. */
  toolSchemaTokens?: number;
}

export interface BudgetInput {
  caps: ModelCapabilities;
  maxOutputTokens: number;
  reserveTools?: number;
  userCap?: number;
  softTarget?: number;
}

export interface DroppedItem {
  id: string;
  layer: LayerId;
  tokens: number;
  reason: 'low_relevance' | 'summary_overflow' | 'inherited_overflow' | 'compacted' | 'fts_only' | 'memory_overflow' | 'write_guidance';
}

export interface MemoryScopeDiagnostics {
  scope: 'application' | 'project';
  projectId?: string;
  revision: number;
  complete: boolean;
  /** True only when this scope's write guidance survived assembly. */
  writeGuidanceIncluded: boolean;
  included: Array<{ id: string; tokens: number }>;
  omitted: Array<{ id: string; tokens: number; reason: 'memory_overflow' }>;
}

export interface MemoryDiagnostics {
  projectId: string | null;
  scopes: MemoryScopeDiagnostics[];
  complete: boolean;
}

export interface ContextSnapshot {
  budgetInput: number;
  reserveOutput: number;
  usedTokens: number;
  compacted: boolean;
  retrieval: RetrievalMode;
  layers: Array<{ layer: LayerId; items: Array<{ id: string; tokens: number; pinned: boolean }> }>;
  dropped: DroppedItem[];
  memory?: MemoryDiagnostics;
}

export const MEMORY_INCOMPLETE_NOTICE =
  'MEMORY INCOMPLETE: Some active memory entries were omitted because they did not fit in the context budget. Do not claim that no other memory rule exists.';

export class ContextTooSmallError extends Error {
  constructor(
    readonly pinnedTokens: number,
    readonly budget: number,
  ) {
    super(`Pinned context (${pinnedTokens} tokens) exceeds budget (${budget})`);
    this.name = 'ContextTooSmallError';
  }
}

export type Summarize = (block: Item[]) => Promise<Item>;

const ORDER: LayerId[] = ['system', 'instructions', 'memory', 'summaries', 'branch', 'context', 'path', 'retrieved', 'turn'];
const KEEP_RECENT = 6;

export function inputBudget(b: BudgetInput): number {
  const window = Math.min(b.userCap ?? Infinity, b.caps.contextWindow);
  const safety = Math.max(256, Math.floor(window * 0.03));
  const hard = window - b.maxOutputTokens - (b.reserveTools ?? 0) - safety;
  return Math.max(0, Math.min(hard, b.softTarget ?? hard));
}

const tok = (i: Item) => estimateTokens(i.content) + (i.toolSchemaTokens ?? 0);
const total = (items: Item[]) => items.reduce((s, i) => s + tok(i), 0);

export interface AssembleOptions {
  retrieval?: RetrievalMode;
  keepRecent?: number;
}

/**
 * Layered context assembly. Items are never cut mid-message.
 * Pinned items stay. Old path turns are replaced by a summary instead of being dropped.
 * The last 6 substantive path messages stay verbatim.
 * Mutable layers (summaries, retrieved passages, the new turn) are folded into the final user message
 * so the prefix stays stable across side threads (ADR-008).
 */
export async function assembleContext(
  input: Item[],
  budget: BudgetInput,
  summarize: Summarize,
  opts: AssembleOptions = {},
): Promise<{ messages: ChatMessage[]; snapshot: ContextSnapshot }> {
  const limit = inputBudget(budget);
  let items = [...input];
  const dropped: DroppedItem[] = [];
  let compacted = false;
  const retrieval = opts.retrieval ?? 'none';
  if (retrieval === 'fts-only') {
    dropped.push({ id: 'retrieval-mode', layer: 'retrieved', tokens: 0, reason: 'fts_only' });
  }

  const dropLowest = (layer: LayerId, reason: DroppedItem['reason']): boolean => {
    const candidates = items
      .filter((i) => i.layer === layer && !i.pinned)
      .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
    const victim = candidates[0];
    if (!victim) return false;
    items = items.filter((i) => i.id !== victim.id);
    dropped.push({ id: victim.id, layer, tokens: tok(victim), reason });
    return true;
  };

  // Drop write guidance first. Its drop is not a memory omission, so it
  // must not add the incomplete notice. Then drop passages, whole memory
  // entries, and summaries.
  while (total(items) > limit) {
    const guidance = items
      .filter((i) => i.toolSchemaTokens && !i.pinned)
      .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))[0];
    if (!guidance) break;
    items = items.filter((i) => i.id !== guidance.id);
    dropped.push({ id: guidance.id, layer: guidance.layer, tokens: tok(guidance), reason: 'write_guidance' });
  }

  // Drop passages first, then whole memory entries, then summaries.
  // Priorities assigned by the loader drop the last application entry
  // first, then earlier application entries, then the last project entry
  // first. Add the pinned incomplete notice once, with the first memory
  // drop, so later drops account for its tokens. dropLowest skips pinned
  // items, so the notice stays.
  for (const [layer, reason] of [
    ['retrieved', 'low_relevance'],
    ['memory', 'memory_overflow'],
    ['summaries', 'summary_overflow'],
  ] as const) {
    while (total(items) > limit && dropLowest(layer, reason)) {
      if (layer === 'memory' && !items.some((i) => i.id === 'memory-incomplete')) {
        items.push({
          id: 'memory-incomplete',
          layer: 'memory',
          role: 'system',
          content: MEMORY_INCOMPLETE_NOTICE,
          pinned: true,
          priority: 999,
        });
      }
    }
  }

  if (total(items) > limit) {
    const checkpoint = items.find((i) => i.layer === 'branch');
    if (checkpoint?.fit) {
      const content = checkpoint.fit(limit - total(items) + tok(checkpoint));
      const saved = tok(checkpoint) - estimateTokens(content);
      if (saved > 0) {
        items = items.map((i) => i === checkpoint ? { ...i, content } : i);
        dropped.push({ id: checkpoint.id, layer: checkpoint.layer, tokens: saved, reason: 'inherited_overflow' });
      }
    }
  }

  const pinnedTokens = total(items.filter((i) => i.pinned));
  if (pinnedTokens > limit) throw new ContextTooSmallError(pinnedTokens, limit);

  while (total(items) > limit) {
    const path = items.filter((i) => i.layer === 'path').sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    const substantive = path.filter((m) => m.kind !== 'branch_merge' && !m.id.startsWith('summary:'));
    const recent = new Set(substantive.slice(-(opts.keepRecent ?? KEEP_RECENT)).map((m) => m.id));
    const block: Item[] = [];
    for (const m of path) {
      // A checkpoint replaces a prefix. Never jump over protected recent turns
      // to compact a later Merge and then mark those turns as covered.
      if (recent.has(m.id)) break;
      if (m.pinned || m.id.startsWith('summary:')) {
        if (block.length) break;
        continue;
      }
      block.push(m);
    }
    if (block.length === 0) break;
    const summary = await summarize(block);
    const first = block[0]!;
    const last = block[block.length - 1]!;
    const insertAt = items.findIndex((i) => i.id === first.id);
    const blockIds = new Set(block.map((b) => b.id));
    items = items.filter((i) => !blockIds.has(i.id) && i.layer !== 'context');
    const summaryItem: Item = {
      id: summary.id || `summary:${first.id}..${last.id}`,
      layer: 'context',
      role: 'assistant',
      content: summary.content,
      pinned: true,
      priority: summary.priority ?? 100,
      seq: first.seq ?? 0,
    };
    items.splice(Math.max(0, insertAt), 0, summaryItem);
    for (const b of block) dropped.push({ id: b.id, layer: 'path', tokens: tok(b), reason: 'compacted' });
    compacted = true;
  }

  if (total(items) > limit) throw new ContextTooSmallError(total(items), limit);

  const ordered = ORDER.flatMap((layer) => items.filter((i) => i.layer === layer));
  return {
    messages: mergeForPrefix(ordered),
    snapshot: {
      budgetInput: limit,
      reserveOutput: budget.maxOutputTokens,
      usedTokens: total(ordered),
      compacted,
      retrieval,
      dropped,
      layers: ORDER.map((layer) => ({
        layer,
        items: ordered.filter((i) => i.layer === layer).map((i) => ({ id: i.id, tokens: tok(i), pinned: i.pinned })),
      })),
    },
  };
}

/** The stable prefix contains the system instructions and message path. */
function mergeForPrefix(items: Item[]): ChatMessage[] {
  const sys = items.filter((i) => i.layer === 'system' || i.layer === 'instructions' || i.layer === 'memory');
  const path = items.filter((i) => i.layer === 'path');
  const summaries = items.filter((i) => i.layer === 'summaries');
  const retrieved = items.filter((i) => i.layer === 'retrieved');
  const turn = items.filter((i) => i.layer === 'turn');
  const out: ChatMessage[] = [];
  const sysText = sys.map((i) => i.content).filter(Boolean).join('\n\n');
  if (sysText) out.push({ role: 'system', content: sysText });
  for (const m of items.filter((i) => i.layer === 'branch')) out.push({ role: 'user', content: m.content });
  for (const m of items.filter((i) => i.layer === 'context')) out.push({ role: 'assistant', content: m.content });
  for (const m of path) out.push({ role: m.role === 'system' ? 'user' : m.role, content: m.content });
  const tail: string[] = [];
  if (summaries.length) {
    tail.push(`NOTES FROM EARLIER SIDE THREADS:\n${summaries.map((s) => `- ${s.content}`).join('\n')}`);
  }
  if (retrieved.length) tail.push(`SOURCES:\n${retrieved.map((s) => s.content).join('\n\n')}`);
  if (turn.length) tail.push(turn.map((t) => t.content).join('\n\n'));
  if (tail.length) out.push({ role: 'user', content: tail.join('\n\n') });
  return out;
}
