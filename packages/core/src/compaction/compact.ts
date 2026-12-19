import type { CoreCtx } from '../ctx';
import { getMainThread } from '../db/repos/threadsRepo';
import { rollSummary } from './rolling';

export async function compactChat(ctx: CoreCtx, input: { chatId: string; force?: boolean }): Promise<{ created: number }> {
  const main = await getMainThread(ctx.db, input.chatId);
  return main ? rollSummary(ctx, { threadId: main.id, ...(input.force ? { force: true } : {}) }) : { created: 0 };
}
