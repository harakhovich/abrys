import type { CoreCtx } from '../ctx';
import { iso } from '../ctx';
import { contextRevision, readHistory, transcript } from '../context/history';
import { ensureBranchContext } from '../context/branchContext';
import { summarizeHistory } from '../compaction/rolling';
import { insertMessage, lastActiveMessage, listMessages } from '../db/repos/messagesRepo';
import { getMainThread, getThread } from '../db/repos/threadsRepo';
import { ulid } from '../domain/ulid';
import type { Message } from '../domain/types';

export async function mergeThread(ctx: CoreCtx, threadId: string): Promise<Message> {
  const side = await getThread(ctx.db, threadId);
  if (!side || !side.chatId || side.kind === 'main') throw new Error('side conversation required');
  const main = await getMainThread(ctx.db, side.chatId);
  if (!main) throw new Error('main conversation not found');
  const seed = await ensureBranchContext(ctx, threadId);
  const head = await lastActiveMessage(ctx.db, threadId);
  if (!head) throw new Error('empty side conversation');
  const history = await readHistory(ctx, threadId, head.id);
  if (!history.path.length) throw new Error('empty side conversation');
  const key = `merge:${threadId}:${head.id}:${history.revision}`;
  const find = async (db: CoreCtx['db']) => (await listMessages(db, main.id)).find((m) => m.kind === 'branch_merge' && !m.deletedAt && m.metadata.key === key);
  const existing = await find(ctx.db);
  if (existing) return existing;
  const focus = typeof seed?.metadata.focusText === 'string' ? seed.metadata.focusText : '';
  const text = await summarizeHistory(ctx, threadId, [focus, ...history.path.map((m) => transcript([m]))].filter(Boolean), 'merge');
  return ctx.db.transaction(async (db) => {
    if (await contextRevision({ ...ctx, db }, threadId) !== history.revision || (await lastActiveMessage(db, threadId))?.id !== head.id) throw new Error('side conversation changed during merge');
    const duplicate = await find(db);
    if (duplicate) return duplicate;
    const after = await lastActiveMessage(db, main.id);
    return insertMessage(db, {
      id: ulid(), threadId: main.id, parentId: null, role: 'assistant', kind: 'branch_merge', content: text,
      metadata: { schemaVersion: 1, key, sourceThreadId: threadId, sourceHeadId: head.id, anchorMessageId: side.anchorMessageId, sourceTitle: side.title, afterMessageId: after?.id ?? null },
      now: iso(ctx),
    });
  });
}
