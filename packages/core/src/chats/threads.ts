import { resolveEffectiveProject } from '../context/buildTurn';
import type { CoreCtx } from '../ctx';
import { iso, notifyKnowledge } from '../ctx';
import { getMessage } from '../db/repos/messagesRepo';
import { getSetting, setSetting } from '../db/repos/settingsRepo';
import {
  getMainThread,
  getThread,
  insertThread,
  listThreadsByAnchor,
  listThreadsByChat,
  threadCounts,
  updateThread,
} from '../db/repos/threadsRepo';
import { getChat } from '../db/repos/chatsRepo';
import type { Thread, ThreadKind } from '../domain/types';
import { ulid } from '../domain/ulid';
import { complete } from '../llm/types';
import { repairFragment } from './anchors';
import { captureBranchContext } from '../context/branchContext';

const SUMMARY_QUEUE = 'threads.summary_queue';

export interface OpenThreadInput {
  chatId: string;
  anchor:
    | { type: 'message'; messageId: string }
    | { type: 'fragment'; messageId: string; start: number; end: number; text: string };
  kind?: ThreadKind;
  parentThreadId?: string;
}

export async function openThread(ctx: CoreCtx, input: OpenThreadInput): Promise<Thread> {
  const message = await getMessage(ctx.db, input.anchor.messageId);
  if (!message) throw new Error(`anchor message not found: ${input.anchor.messageId}`);
  const parentThreadId = input.parentThreadId ?? message.threadId;
  const parent = await getThread(ctx.db, parentThreadId);
  if (!parent || parent.chatId !== input.chatId || parent.id !== message.threadId || message.kind !== 'dialogue' || message.deletedAt
    || !['complete', 'stopped'].includes(message.status)) throw new Error('invalid thread anchor');
  const kind = input.kind ?? 'custom';
  let anchorStart: number | null = null;
  let anchorEnd: number | null = null;
  let anchorText: string | null = null;
  let anchorType: Thread['anchorType'] = 'message';
  if (input.anchor.type === 'fragment') {
    const repaired = repairFragment(message, input.anchor);
    anchorType = 'fragment';
    anchorStart = repaired.start;
    anchorEnd = repaired.end;
    anchorText = repaired.text;
  }
  const now = iso(ctx);
  const title = (anchorText ?? message.content).replace(/\s+/g, ' ').trim().slice(0, 80);
  return ctx.db.transaction(async (db) => {
  const thread = await insertThread(db, {
    id: ulid(),
    chatId: input.chatId,
    parentThreadId,
    kind,
    anchorType,
    anchorMessageId: message.id,
    anchorStart,
    anchorEnd,
    anchorText,
    forkMessageId: message.id,
    title,
    depth: (parent?.depth ?? 0) + 1,
    now,
  });
  await captureBranchContext({ ...ctx, db }, thread, message);
  return thread;
  });
}

export async function listThreads(ctx: CoreCtx, messageId: string): Promise<Thread[]> {
  return listThreadsByAnchor(ctx.db, messageId);
}

export async function listChatThreads(ctx: CoreCtx, chatId: string): Promise<Thread[]> {
  return listThreadsByChat(ctx.db, chatId);
}

export async function threadCountsFor(ctx: CoreCtx, messageIds: string[]) {
  return threadCounts(ctx.db, messageIds);
}

export async function closeThread(ctx: CoreCtx, threadId: string): Promise<Thread> {
  const thread = await getThread(ctx.db, threadId);
  if (!thread) throw new Error(`thread not found: ${threadId}`);
  const now = iso(ctx);
  try {
    const resolved = await ctx.providers.resolve('fast', { chatId: thread.chatId });
    const messages = await ctx.db.select<{ role: string; content: string }>(
      `SELECT role, content FROM messages WHERE thread_id = $1 AND kind = 'dialogue' AND excluded_from_context=0 AND deleted_at IS NULL AND status IN ('complete','stopped') ORDER BY created_at`,
      [threadId],
    );
    const transcript = messages.map((m) => `${m.role}: ${m.content}`).join('\n');
    const result = await complete(resolved.provider, {
      model: resolved.model,
      messages: [
        { role: 'system', content: 'Summarize in at most 280 characters.' },
        { role: 'user', content: transcript || thread.title || 'empty thread' },
      ],
      maxOutputTokens: resolved.params.maxOutputTokens,
      metadata: { task: 'summary', threadId, chatId: thread.chatId },
    });
    const summary = result.text.replace(/\s+/g, ' ').trim().slice(0, 280);
    return updateThread(ctx.db, threadId, { status: 'closed', summary, summaryAt: now, now });
  } catch {
    const queued = (await getSetting<string[]>(ctx.db, SUMMARY_QUEUE)) ?? [];
    if (!queued.includes(threadId)) await setSetting(ctx.db, SUMMARY_QUEUE, [...queued, threadId]);
    return updateThread(ctx.db, threadId, { status: 'closed', now });
  }
}

export async function summaryQueue(ctx: CoreCtx): Promise<string[]> {
  return (await getSetting<string[]>(ctx.db, SUMMARY_QUEUE)) ?? [];
}

export async function reopenThread(ctx: CoreCtx, threadId: string): Promise<Thread> {
  return updateThread(ctx.db, threadId, { status: 'open', now: iso(ctx) });
}

export async function deleteThread(ctx: CoreCtx, threadId: string): Promise<void> {
  const thread = await getThread(ctx.db, threadId);
  if (!thread) throw new Error('thread not found');
  if (thread.kind === 'main') throw new Error('main thread cannot be deleted');
  const { projectId } = await resolveEffectiveProject(ctx.db, threadId);
  await ctx.db.transaction(async (db) => {
    // Remove Merge summaries produced by this side thread and its descendants;
    // deleting the threads themselves cascades messages and nested threads.
    await db.execute(
      `WITH RECURSIVE descendants(id) AS (
        SELECT id FROM threads WHERE id = $1
        UNION SELECT t.id FROM threads t JOIN descendants d ON t.parent_thread_id = d.id
      ) DELETE FROM messages
       WHERE kind = 'branch_merge'
         AND json_extract(metadata_json, '$.sourceThreadId') IN (SELECT id FROM descendants)`,
      [threadId],
    );
    await db.execute('DELETE FROM threads WHERE id = $1', [threadId]);
    await db.execute('UPDATE threads SET context_revision = context_revision + 1 WHERE id = $1', [thread.parentThreadId]);
  });
  if (projectId) await notifyKnowledge(ctx, { kind: 'revoked', projectId });
}

export async function markThreadRead(ctx: CoreCtx, threadId: string, messageId?: string): Promise<void> {
  await updateThread(ctx.db, threadId, {
    unreadCount: 0,
    lastReadMessageId: messageId ?? null,
    now: iso(ctx),
  });
}

/** Acknowledge a chat's sidebar indicator without hiding unread dots inside its thread hub. */
export async function markChatRead(ctx: CoreCtx, chatId: string): Promise<void> {
  const chat = await getChat(ctx.db, chatId);
  if (!chat) throw new Error('chat not found');
  const now = new Date(ctx.now().getTime() + 1).toISOString();
  await ctx.db.execute('UPDATE chats SET last_read_at = $2, updated_at = $2 WHERE id = $1', [chatId, now]);
}

export async function mainThreadId(ctx: CoreCtx, chatId: string): Promise<string> {
  const main = await getMainThread(ctx.db, chatId);
  if (!main) throw new Error(`main thread missing for chat ${chatId}`);
  return main.id;
}
