import { countTokens } from '../context/tokens';
import type { MessageRole } from '../domain/types';
import type { KnowledgePassageSource } from './materialSources';
import type { KnowledgeSource } from './sources';
import type { KnowledgeSourceRef, KnowledgeSpan } from './types';

/** One scoped source. A message stream or a material stream. */
export type KnowledgeBatchableSource = KnowledgeSource | KnowledgePassageSource;

/**
 * Pure batch selection for the headless Knowledge V1 map update.
 *
 * This module writes no storage. It calls no provider. It does
 * not read a database. The caller supplies ordered scoped
 * sources, one checkpoint map per stream, and one explicit
 * text budget. The caller reserves room for prompt and output
 * overhead before it calls this function. The budget here
 * counts source text only, by countTokens.
 *
 * The result names one stream. It names the first stream in
 * input order that has an unseen or changed source. Items
 * keep source order. An adjacent user and assistant pair
 * stays together when both fit in the remaining budget.
 * A standalone item that does not fit the remaining budget
 * is split at a Unicode code point boundary. Each part uses
 * exact UTF-16 offsets. Each part keeps the source version.
 * A part key names the source key and its span. The whole
 * source version advances only when the final remaining
 * part is selected. A budget change may replay parts. It
 * must never skip text. Existing checkpoint keys stay in
 * nextSourceVersions. This function does not prune keys.
 * A material stream uses the material ID as the stream
 * key. A passage item has no created time or sequence.
 */

export type KnowledgeBatchInput = Readonly<{
  sources: readonly KnowledgeBatchableSource[];
  checkpoints: Readonly<Record<string, Readonly<Record<string, string>>>>;
  textBudgetTokens: number;
}>;

export type KnowledgeBatchItem = Readonly<{
  key: string;
  sourceKey: string;
  ref: KnowledgeSourceRef;
  text: string;
  role: MessageRole | 'material';
  usage: 'new' | 'context';
  streamKey: string;
  createdAt?: string;
  sequence?: number;
  tokenCount: number;
}>;

export type KnowledgeBatch = Readonly<{
  streamKey: string;
  items: readonly KnowledgeBatchItem[];
  usedTokens: number;
  textBudgetTokens: number;
  nextSourceVersions: Readonly<Record<string, string>>;
}>;

function copyRef(ref: KnowledgeSourceRef): KnowledgeSourceRef {
  if (ref.kind === 'message') {
    return {
      kind: 'message',
      chatId: ref.chatId,
      ...(ref.documentMaterialId ? { documentMaterialId: ref.documentMaterialId } : {}),
      threadId: ref.threadId,
      messageId: ref.messageId,
      version: ref.version,
      ...(ref.span ? { span: { start: ref.span.start, end: ref.span.end } } : {}),
    };
  }
  return {
    kind: 'passage',
    materialId: ref.materialId,
    version: ref.version,
    page: ref.page,
    span: { start: ref.span.start, end: ref.span.end },
  };
}

function bounds(source: KnowledgeBatchableSource): KnowledgeSpan {
  const start = source.ref.kind === 'passage' ? source.ref.span.start : source.ref.span?.start ?? 0;
  return { start, end: start + source.text.length };
}

function partKey(sourceKey: string, span: KnowledgeSpan): string {
  return `${sourceKey}:${span.start}:${span.end}`;
}

function isFullyProcessed(checkpoint: Readonly<Record<string, string>>, source: KnowledgeBatchableSource): boolean {
  return checkpoint[source.sourceKey] === source.ref.version;
}

function coveredEnd(checkpoint: Readonly<Record<string, string>>, source: KnowledgeBatchableSource): number {
  const { start: baseStart, end: baseEnd } = bounds(source);
  const prefix = `${source.sourceKey}:`;
  const parts: KnowledgeSpan[] = [];
  for (const [key, version] of Object.entries(checkpoint)) {
    if (version !== source.ref.version || !key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length).split(':');
    if (rest.length !== 2 || !/^\d+$/.test(rest[0] ?? '') || !/^\d+$/.test(rest[1] ?? '')) continue;
    const partStart = Number(rest[0]);
    const partEnd = Number(rest[1]);
    if (!Number.isSafeInteger(partStart) || !Number.isSafeInteger(partEnd)) continue;
    if (partStart < baseStart || partEnd > baseEnd || partEnd <= partStart) continue;
    parts.push({ start: partStart, end: partEnd });
  }
  parts.sort((left, right) => left.start - right.start || left.end - right.end);
  let covered = baseStart;
  for (const part of parts) {
    if (part.start !== covered) break;
    covered = part.end;
  }
  return covered;
}

function isPending(checkpoint: Readonly<Record<string, string>>, source: KnowledgeBatchableSource): boolean {
  if (isFullyProcessed(checkpoint, source)) return false;
  if (source.text.length === 0) return true;
  return coveredEnd(checkpoint, source) < bounds(source).end;
}

function wholeItem(source: KnowledgeBatchableSource, usage: 'new' | 'context'): KnowledgeBatchItem {
  const base: KnowledgeBatchItem = {
    key: source.sourceKey,
    sourceKey: source.sourceKey,
    ref: copyRef(source.ref),
    text: source.text,
    role: source.role,
    usage,
    streamKey: source.streamKey,
    tokenCount: countTokens(source.text),
  };
  return source.ref.kind === 'message'
    ? { ...base, createdAt: (source as KnowledgeSource).createdAt, sequence: (source as KnowledgeSource).sequence }
    : base;
}

function partItem(source: KnowledgeBatchableSource, span: KnowledgeSpan): KnowledgeBatchItem {
  const { start: baseStart } = bounds(source);
  const text = source.text.slice(span.start - baseStart, span.end - baseStart);
  const ref: KnowledgeSourceRef = source.ref.kind === 'passage'
    ? { kind: 'passage', materialId: source.ref.materialId, version: source.ref.version, page: source.ref.page, span: { start: span.start, end: span.end } }
    : {
        kind: 'message',
        chatId: source.ref.chatId,
        ...(source.ref.documentMaterialId ? { documentMaterialId: source.ref.documentMaterialId } : {}),
        threadId: source.ref.threadId,
        messageId: source.ref.messageId,
        version: source.ref.version,
        span: { start: span.start, end: span.end },
      };
  const base: KnowledgeBatchItem = {
    key: partKey(source.sourceKey, span),
    sourceKey: source.sourceKey,
    ref,
    text,
    role: source.role,
    usage: 'new',
    streamKey: source.streamKey,
    tokenCount: countTokens(text),
  };
  return source.ref.kind === 'message'
    ? { ...base, createdAt: (source as KnowledgeSource).createdAt, sequence: (source as KnowledgeSource).sequence }
    : base;
}

/** Split a source at a code point boundary and keep its exact source offsets. */
export function splitKnowledgeSource(
  source: KnowledgeBatchableSource,
): readonly [KnowledgeBatchableSource, KnowledgeBatchableSource] | null {
  const { start, end } = bounds(source);
  if (source.text.length <= 224) return null;
  const half = Math.floor(source.text.length / 2);
  const next = source.text.charCodeAt(half);
  const middle = start + (next >= 0xDC00 && next <= 0xDFFF ? half - 1 : half);
  const slice = (span: KnowledgeSpan): KnowledgeBatchableSource => {
    const { ref, text } = partItem(source, span);
    if (source.role === 'material' && ref.kind === 'passage') return { ...source, ref, text };
    if (source.role !== 'material' && ref.kind === 'message') return { ...source, ref, text };
    throw new Error('Knowledge source kind changed during split.');
  };
  return [slice({ start, end: middle }), slice({ start: middle, end })];
}

type FittingSelection = Readonly<{ item: KnowledgeBatchItem; complete: boolean }>;

function recordSelection(
  nextSourceVersions: Record<string, string>,
  source: KnowledgeBatchableSource,
  item: KnowledgeBatchItem,
  isPart: boolean,
): void {
  if (!isPart) {
    nextSourceVersions[source.sourceKey] = source.ref.version;
    return;
  }
  const span = item.ref.span;
  if (!span) return;
  nextSourceVersions[item.key] = source.ref.version;
  if (span.end === bounds(source).end) {
    nextSourceVersions[source.sourceKey] = source.ref.version;
  }
}

function fittingSelection(
  checkpoint: Readonly<Record<string, string>>,
  source: KnowledgeBatchableSource,
): KnowledgeBatchItem {
  const { start: baseStart } = bounds(source);
  const from = coveredEnd(checkpoint, source);
  if (from === baseStart) return wholeItem(source, 'new');
  return partItem(source, { start: from, end: bounds(source).end });
}

function prefixLengthForBudget(remainingText: string, remainingBudget: number): number {
  let prefix = '';
  for (const codePoint of remainingText) {
    const nextPrefix = prefix + codePoint;
    if (countTokens(nextPrefix) > remainingBudget) break;
    prefix = nextPrefix;
  }
  return prefix.length;
}

function standaloneSelection(
  checkpoint: Readonly<Record<string, string>>,
  source: KnowledgeBatchableSource,
  remainingBudget: number,
): FittingSelection | null {
  if (remainingBudget <= 0) return null;
  const { start: baseStart } = bounds(source);
  const from = coveredEnd(checkpoint, source);
  const remainingText = source.text.slice(from - baseStart);
  if (countTokens(remainingText) <= remainingBudget) {
    const item = fittingSelection(checkpoint, source);
    return { item, complete: true };
  }
  const length = prefixLengthForBudget(remainingText, remainingBudget);
  if (length <= 0) return null;
  const span: KnowledgeSpan = { start: from, end: from + length };
  return { item: partItem(source, span), complete: span.end === bounds(source).end };
}

export function selectNextKnowledgeBatch(input: KnowledgeBatchInput): KnowledgeBatch | null {
  if (!Number.isSafeInteger(input.textBudgetTokens) || input.textBudgetTokens <= 0) {
    throw new Error('Text budget must be a positive integer.');
  }
  let firstPending: KnowledgeBatchableSource | undefined;
  for (const source of input.sources) {
    if (isPending(input.checkpoints[source.streamKey] ?? {}, source)) {
      firstPending = source;
      break;
    }
  }
  if (!firstPending) return null;

  const streamKey = firstPending.streamKey;
  const checkpoint = input.checkpoints[streamKey] ?? {};
  const nextSourceVersions: Record<string, string> = { ...checkpoint };
  const streamSources = input.sources.filter((source) => source.streamKey === streamKey);
  const firstIndex = streamSources.findIndex((source) => isPending(checkpoint, source));
  if (firstIndex < 0) return null;

  const items: KnowledgeBatchItem[] = [];
  let usedTokens = 0;
  let index = firstIndex;

  while (index < streamSources.length) {
    const source = streamSources[index]!;
    if (!isPending(checkpoint, source)) {
      index += 1;
      continue;
    }
    const remainingBudget = input.textBudgetTokens - usedTokens;
    if (remainingBudget <= 0) break;
    const next = streamSources[index + 1];
    if (
      source.role === 'user'
      && next !== undefined
      && next.role === 'assistant'
      && isPending(checkpoint, next)
    ) {
      const userCost = countTokens(source.text.slice(coveredEnd(checkpoint, source) - bounds(source).start));
      const assistantCost = countTokens(next.text.slice(coveredEnd(checkpoint, next) - bounds(next).start));
      if (userCost + assistantCost <= remainingBudget) {
        const userItem = fittingSelection(checkpoint, source);
        const assistantItem = fittingSelection(checkpoint, next);
        recordSelection(nextSourceVersions, source, userItem, coveredEnd(checkpoint, source) !== bounds(source).start);
        recordSelection(nextSourceVersions, next, assistantItem, coveredEnd(checkpoint, next) !== bounds(next).start);
        items.push(userItem, assistantItem);
        usedTokens += userItem.tokenCount + assistantItem.tokenCount;
        index += 2;
        continue;
      }
      if (items.length > 0) break;
      const alone = standaloneSelection(checkpoint, source, remainingBudget);
      if (!alone) break;
      recordSelection(nextSourceVersions, source, alone.item, alone.item.key !== source.sourceKey);
      items.push(alone.item);
      usedTokens += alone.item.tokenCount;
      break;
    }
    const selection = standaloneSelection(checkpoint, source, remainingBudget);
    if (!selection) break;
    recordSelection(nextSourceVersions, source, selection.item, selection.item.key !== source.sourceKey);
    items.push(selection.item);
    usedTokens += selection.item.tokenCount;
    index += 1;
    if (!selection.complete) break;
  }

  if (items.length === 0) return null;

  const preceding = streamSources[firstIndex - 1];
  if (preceding && isFullyProcessed(checkpoint, preceding)) {
    const contextItem = wholeItem(preceding, 'context');
    if (contextItem.tokenCount <= input.textBudgetTokens - usedTokens) {
      items.unshift(contextItem);
      usedTokens += contextItem.tokenCount;
    }
  }

  return {
    streamKey,
    items,
    usedTokens,
    textBudgetTokens: input.textBudgetTokens,
    nextSourceVersions,
  };
}
