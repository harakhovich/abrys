import type { CoreCtx } from '../ctx';
import { iso } from '../ctx';
import { getMessage, updateMessage } from '../db/repos/messagesRepo';

export async function setMessageExcluded(ctx: CoreCtx, messageId: string, excluded: boolean): Promise<void> {
  await ctx.db.transaction(async (db) => {
    const message = await getMessage(db, messageId);
    if (!message || message.kind === 'compact_context' || message.deletedAt) throw new Error('message not available');
    await updateMessage(db, messageId, { excludedFromContext: excluded });
    await db.execute('UPDATE threads SET context_revision=context_revision+1 WHERE id=$1', [message.threadId]);
  });
}

/** Keep structural links and independent snapshots; remove only from this conversation. */
export async function deleteMessage(ctx: CoreCtx, messageId: string): Promise<void> {
  await ctx.db.transaction(async (db) => {
    const message = await getMessage(db, messageId);
    if (!message || message.kind === 'compact_context') throw new Error('message not available');
    if (message.deletedAt) return;
    await updateMessage(db, messageId, { deletedAt: iso(ctx), excludedFromContext: true });
    await db.execute('UPDATE threads SET context_revision=context_revision+1 WHERE id=$1', [message.threadId]);
  });
}
