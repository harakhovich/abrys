import type { CoreCtx } from '../ctx';
import { getChat } from '../db/repos/chatsRepo';
import { getMainThread, getThread, listThreadsByChat } from '../db/repos/threadsRepo';
import { lastActiveMessage, listMessages } from '../db/repos/messagesRepo';
import { contextRevision, readHistory, transcript } from '../context/history';
import { summarizeHistory } from '../compaction/rolling';
import { createKnowledgeNote } from './knowledgeNote';

export async function createChatStudyNote(ctx: CoreCtx, input: { chatId: string; title: string; threadIds?: string[] }): Promise<{ id: string; title: string; body: string }> {
  const chat = await getChat(ctx.db, input.chatId);
  const main = await getMainThread(ctx.db, input.chatId);
  const title = input.title.trim();
  if (!chat || !main || !title) throw new Error('chat and note title required');
  const ids = [main.id, ...new Set((input.threadIds ?? (await listThreadsByChat(ctx.db, chat.id)).map((thread) => thread.id)).filter((id) => id !== main.id))];
  const texts: string[] = [];
  const references: string[] = [];
  const versions: Array<{ id: string; head: string | null; revision: number }> = [];
  for (const id of ids) {
    const thread = await getThread(ctx.db, id);
    if (!thread || thread.chatId !== chat.id) throw new Error('study note source belongs to another chat');
    const head = await lastActiveMessage(ctx.db, id);
    const history = await readHistory(ctx, id, head?.id ?? null);
    const own = history.path.filter((m) => m.threadId === id);
    const merges = (await listMessages(ctx.db, id)).filter((m) => m.kind === 'branch_merge' && m.isActiveVersion && !m.excludedFromContext && !m.deletedAt);
    if (own.length || merges.length) {
      const label = references.length + 1;
      for (const message of [...own, ...merges].sort((a, b) => a.historySeq - b.historySeq)) texts.push(`[${label}]\n${transcript([message])}`);
      const url = `/chats/${encodeURIComponent(chat.id)}?threadId=${encodeURIComponent(id)}&messageId=${encodeURIComponent(head?.id ?? '')}`;
      references.push(`[${label}](${url})`);
    }
    versions.push({ id, head: head?.id ?? null, revision: history.revision });
  }
  if (!texts.length) throw new Error('no study material in selected conversations');
  const content = await summarizeHistory(ctx, main.id, texts, 'note');
  const body = `${content}\n\n---\n\n${references.join(' · ')}`;
  return ctx.db.transaction(async (db) => {
    for (const source of versions) {
      if (await contextRevision({ ...ctx, db }, source.id) !== source.revision || ((await lastActiveMessage(db, source.id))?.id ?? null) !== source.head) throw new Error('study note sources changed during generation');
    }
    const note = await createKnowledgeNote({ ...ctx, db }, { projectId: chat.projectId, title, body, chatId: chat.id });
    return { ...note, title, body };
  });
}

export async function listChatStudyNotes(ctx: CoreCtx, chatId: string): Promise<Array<{ id: string; title: string; body: string }>> {
  return ctx.db.select(`SELECT m.id, m.title, p.text AS body FROM materials m JOIN pages p ON p.material_id=m.id AND p.page_no=1
    WHERE m.kind='knowledge_note' AND m.origin_chat_id=$1 ORDER BY m.created_at DESC, m.id DESC`, [chatId]);
}

export async function getStandaloneChatStudyNote(ctx: CoreCtx, materialId: string): Promise<{ id: string; chatId: string; title: string; body: string } | null> {
  const rows = await ctx.db.select<{ id: string; chatId: string; title: string; body: string }>(`SELECT m.id,m.origin_chat_id AS chatId,m.title,p.text AS body
    FROM materials m JOIN pages p ON p.material_id=m.id AND p.page_no=1 WHERE m.id=$1 AND m.kind='knowledge_note' AND m.origin_chat_id IS NOT NULL`, [materialId]);
  return rows[0] ?? null;
}

export async function isDocumentSourceAvailable(ctx: CoreCtx, chatId: string, threadId: string, messageId: string): Promise<boolean> {
  const rows = await ctx.db.select<{ id: string }>(`SELECT m.id FROM messages m JOIN threads t ON t.id=m.thread_id
    WHERE m.id=$1 AND m.thread_id=$2 AND t.chat_id=$3 AND m.deleted_at IS NULL AND m.is_active_version=1 AND m.excluded_from_context=0`, [messageId, threadId, chatId]);
  return rows.length > 0;
}
