import { z } from 'zod';
import type { CoreCtx } from '../ctx';
import type { Message } from '../domain/types';
import { listMessages } from '../db/repos/messagesRepo';
import { ancestorPath } from './threadPath';

export const compactMetadata = z.object({
  schemaVersion: z.literal(1),
  origin: z.enum(['compaction', 'branch']),
  contextRevision: z.number().int().nonnegative(),
  coveredThroughMessageId: z.string().nullable(),
  coveredThroughHistorySeq: z.number().int().nonnegative(),
  ready: z.boolean().default(true),
}).passthrough();

export async function contextRevision(ctx: CoreCtx, threadId: string): Promise<number> {
  const rows = await ctx.db.select<{ context_revision: number }>('SELECT context_revision FROM threads WHERE id = $1', [threadId]);
  if (!rows[0]) throw new Error('thread not found');
  return rows[0].context_revision;
}

export async function readHistory(ctx: CoreCtx, threadId: string, pathStartId: string | null, boundary = Infinity) {
  const rows = await listMessages(ctx.db, threadId);
  const hasSeed = rows.some((m) => m.kind === 'compact_context' && m.metadata.origin === 'branch');
  const path = (await ancestorPath(ctx.db, pathStartId)).filter((m) => !hasSeed || m.threadId === threadId);
  const revision = await contextRevision(ctx, threadId);
  const checkpoint = [...rows].reverse().find((row) => {
    if (row.kind !== 'compact_context' || row.status !== 'complete' || !row.isActiveVersion || row.deletedAt || row.excludedFromContext) return false;
    const parsed = compactMetadata.safeParse(row.metadata);
    if (!parsed.success || !parsed.data.ready) return false;
    const meta = parsed.data;
    return meta.coveredThroughHistorySeq <= boundary && (meta.origin === 'branch'
      || meta.contextRevision === revision && (meta.coveredThroughMessageId === null || path.some((m) => m.id === meta.coveredThroughMessageId)));
  });
  const covered = checkpoint ? compactMetadata.parse(checkpoint.metadata).coveredThroughMessageId : null;
  const index = covered === null ? -1 : path.findIndex((m) => m.id === covered);
  const tail = path.filter((m, i) => i > index || m.pinnedContext);
  const merges = rows.filter((m) => m.kind === 'branch_merge' && m.isActiveVersion && !m.deletedAt && !m.excludedFromContext && m.status === 'complete'
    && m.historySeq <= boundary && (!checkpoint || m.historySeq > Number(checkpoint.metadata.coveredThroughHistorySeq)));
  // Legacy branches can still have a cross-thread prefix until their snapshot is prepared.
  const inherited = tail.filter((m) => m.threadId !== threadId);
  const own = [...tail.filter((m) => m.threadId === threadId), ...merges].sort((a, b) => a.historySeq - b.historySeq);
  return { path, rows, checkpoint: checkpoint ?? null, tail: [...inherited, ...own], revision };
}

export function transcript(messages: readonly Pick<Message, 'role' | 'content' | 'kind'>[]): string {
  return messages.map((m) => `${m.kind === 'branch_merge' ? 'SIDE CHAT SUMMARY' : m.role}:\n${m.content}`).join('\n\n');
}
