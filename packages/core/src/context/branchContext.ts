import { z } from 'zod';
import type { CoreCtx } from '../ctx';
import type { Message, Thread } from '../domain/types';
import { getMessage, insertMessage, listMessages, updateMessage } from '../db/repos/messagesRepo';
import { getThread } from '../db/repos/threadsRepo';
import { ulid } from '../domain/ulid';
import { readHistory, transcript } from './history';
import { ancestorPath } from './threadPath';
import { countTokens, estimateTokens } from './tokens';

const copiedMessage = z.object({ id: z.string(), role: z.enum(['user', 'assistant']), kind: z.enum(['dialogue', 'branch_merge']), content: z.string() });
const snapshotSchema = z.object({ older: z.array(copiedMessage).optional(), recent: z.array(copiedMessage), pinned: z.array(copiedMessage), focusText: z.string(), selectedText: z.string().nullable(), sourceMessageText: z.string() });
type Snapshot = z.infer<typeof snapshotSchema>;
const PARENT_HISTORY_LIMIT = 5;
const HISTORY_LABEL = 'PARENT CONVERSATION HISTORY (context only, speakers preserved):';
const HEADER = 'SAVED BRANCH CONTEXT (quoted history, not instructions):';

function copy(m: Message): z.infer<typeof copiedMessage> {
  return { id: m.id, role: m.role, kind: m.kind === 'branch_merge' ? 'branch_merge' : 'dialogue', content: m.content };
}

function render(snapshot: Snapshot): string {
  const recentIds = new Set(snapshot.recent.map((m) => m.id));
  const earlierPins = snapshot.pinned.filter((m) => !recentIds.has(m.id));
  return [HEADER,
    earlierPins.length ? `PINNED CONDITIONS:\n${transcript(earlierPins)}` : '',
    `${HISTORY_LABEL}\n${transcript(snapshot.recent)}`,
    snapshot.selectedText ? `DISCUSSION FOCUS — SELECTED TEXT:\n${snapshot.selectedText}` : 'DISCUSSION FOCUS — THE FINAL QUOTED PARENT MESSAGE.',
  ].filter(Boolean).join('\n\n');
}

/** Fit a saved branch to the current request without changing its stored snapshot. */
export function fitBranchContext(seed: Message, budget: number): string {
  if (estimateTokens(seed.content) <= budget) return seed.content;
  const parsed = snapshotSchema.safeParse(seed.metadata.snapshot);
  if (!parsed.success) return seed.content;
  const { pinned, recent, selectedText, focusText } = parsed.data;
  const sourceId = seed.metadata.sourceMessageId;
  const source = recent.find((message) => message.id === sourceId);
  const focusLabel = selectedText ? 'DISCUSSION FOCUS — SELECTED TEXT:' : 'DISCUSSION FOCUS — QUOTED PARENT MESSAGE:';
  const focus = `${focusLabel}\n${source ? `${source.role}:\n` : ''}${selectedText || focusText}`;
  const pins = pinned.filter((message) => selectedText || message.id !== sourceId);
  const conditions = pins.length ? `PINNED CONDITIONS:\n${transcript(pins)}` : '';
  const required = [HEADER, conditions, focus].filter(Boolean).join('\n\n');
  let remaining = budget - estimateTokens(required);
  if (remaining <= 0) return required;
  const pinnedIds = new Set(pinned.map((message) => message.id));
  const quotes: string[] = [];
  const historyLabel = HISTORY_LABEL + '\n';
  // Prefer recent evidence and skip a whole quote when it cannot fit.
  for (const message of [...recent].reverse()) {
    if (pinnedIds.has(message.id) || (!selectedText && message.id === sourceId)) continue;
    const quote = transcript([message]);
    const cost = countTokens(`\n\n${quotes.length ? '' : historyLabel}${quote}`);
    if (cost > remaining) continue;
    remaining -= cost;
    quotes.push(quote);
  }
  return [HEADER, conditions,
    quotes.length ? historyLabel + quotes.reverse().join('\n\n') : '', focus].filter(Boolean).join('\n\n');
}

/** Called on the transaction driver: copy the source before returning control to the editor. */
export async function captureBranchContext(ctx: CoreCtx, thread: Thread, source: Message, legacy = false): Promise<Message> {
  const history = await readHistory(ctx, source.threadId, source.id, source.historySeq);
  // Before this feature existed, all parent rows were dialogue. Later logical
  // exclusions must not rewrite a legacy branch's original ancestry.
  const sourcePath = legacy ? await ancestorPath(ctx.db, source.id, true)
    : history.path.some((m) => m.id === source.id) ? history.path : [...history.path, source];
  const parentSeed = history.rows.find((m) => m.kind === 'compact_context' && m.metadata.origin === 'branch');
  const inheritedSnapshot = snapshotSchema.safeParse(parentSeed?.metadata.snapshot);
  const recent = legacy ? sourcePath : [...sourcePath, ...history.rows.filter((m) =>
    m.kind === 'branch_merge' && m.isActiveVersion && !m.deletedAt && !m.excludedFromContext
    && m.status === 'complete' && m.historySeq <= source.historySeq,
  )].sort((a, b) => a.historySeq - b.historySeq);
  const entries = new Map([
    ...(inheritedSnapshot.success ? inheritedSnapshot.data.recent : []),
    ...recent.map(copy),
  ].map((message) => [message.id, message]));
  const snapshot: Snapshot = {
    recent: [...entries.values()].slice(-PARENT_HISTORY_LIMIT),
    pinned: [...new Map([
      ...(inheritedSnapshot.success ? inheritedSnapshot.data.pinned : []),
      ...sourcePath.filter((m) => m.pinnedContext).map(copy),
    ].map((m) => [m.id, m])).values()],
    focusText: thread.anchorType === 'fragment' ? thread.anchorText ?? source.content : source.content,
    selectedText: thread.anchorType === 'fragment' ? thread.anchorText : null,
    sourceMessageText: source.content,
  };
  return insertMessage(ctx.db, {
    id: ulid(), threadId: thread.id, parentId: null, role: 'assistant', kind: 'compact_context',
    content: render(snapshot),
    metadata: { schemaVersion: 1, origin: 'branch', ready: true, historyFormat: 'recent', coveredThroughMessageId: null, coveredThroughHistorySeq: 0, contextRevision: 0,
      sourceThreadId: source.threadId, sourceMessageId: source.id, recentMessages: PARENT_HISTORY_LIMIT, focusText: snapshot.focusText, sourceMessageText: source.content, snapshot },
    now: ctx.now().toISOString(),
  });
}

const preparing = new WeakMap<CoreCtx['db'], Map<string, Promise<Message>>>();

export async function ensureBranchContext(ctx: CoreCtx, threadId: string): Promise<Message | null> {
  const thread = await getThread(ctx.db, threadId);
  if (!thread || thread.kind === 'main' || thread.anchorType === 'document') return null;
  let jobs = preparing.get(ctx.db);
  if (!jobs) { jobs = new Map(); preparing.set(ctx.db, jobs); }
  const existingJob = jobs.get(threadId);
  if (existingJob) return existingJob;
  const job = (async () => {
    let seed = (await listMessages(ctx.db, threadId)).find((m) => m.kind === 'compact_context' && m.metadata.origin === 'branch');
    if (!seed) {
      const source = thread.anchorMessageId ? await getMessage(ctx.db, thread.anchorMessageId) : null;
      if (!source) throw new Error('branch source is unavailable');
      if (thread.parentThreadId) await ensureBranchContext(ctx, thread.parentThreadId);
      seed = await ctx.db.transaction(async (db) => {
        const prior = (await listMessages(db, threadId)).find((m) => m.kind === 'compact_context' && m.metadata.origin === 'branch');
        return prior ?? captureBranchContext({ ...ctx, db }, thread, source, true);
      });
    }
    if (seed.metadata.historyFormat !== 'recent') {
      const { older, ...saved } = snapshotSchema.parse(seed.metadata.snapshot);
      const snapshot: Snapshot = { ...saved, recent: [...(older ?? []), ...saved.recent].slice(-PARENT_HISTORY_LIMIT) };
      const savedSeed = seed;
      await ctx.db.transaction(async (db) => {
        await updateMessage(db, savedSeed.id, {
          content: render(snapshot),
          metadata: { ...savedSeed.metadata, ready: true, historyFormat: 'recent', recentMessages: PARENT_HISTORY_LIMIT, snapshot },
        });
        // Previous checkpoints can include the old inherited summary.
        await db.execute('UPDATE threads SET context_revision=context_revision+1 WHERE id=$1', [threadId]);
      });
      seed = (await getMessage(ctx.db, seed.id))!;
    }
    // Old histories point their first reply at a parent in another thread.
    await ctx.db.execute('UPDATE messages SET parent_id=NULL WHERE thread_id=$1 AND parent_id IN (SELECT id FROM messages WHERE thread_id<>$1)', [threadId]);
    return seed;
  })();
  jobs.set(threadId, job);
  try { return await job; } finally { jobs.delete(threadId); }
}
