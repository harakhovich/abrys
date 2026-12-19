import type { CoreCtx } from '../../ctx';
import { getChat } from '../../db/repos/chatsRepo';
import { getMainThread, getThread } from '../../db/repos/threadsRepo';
import { listMessages } from '../../db/repos/messagesRepo';
import { sha256Hex } from '../../domain/ulid';
import { DocumentGenerationError, type DocumentSource, type SourcePositions } from './types';

/** The transaction belongs to the caller, and ends before any provider request. */
export async function readDocumentSources(ctx: CoreCtx, chatId: string, threadIds?: string[]) {
  const chat = await getChat(ctx.db, chatId);
  const main = await getMainThread(ctx.db, chatId);
  if (!chat || !main) throw new DocumentGenerationError('source', 'chat not found');
  const threads = await ctx.db.select<{ id: string }>('SELECT id FROM threads WHERE chat_id=$1 ORDER BY created_at,id', [chatId]);
  const ids = [main.id, ...new Set((threadIds ?? threads.map((t) => t.id)).filter((id) => id !== main.id))];
  const sources: DocumentSource[] = [];
  for (const id of ids) {
    const thread = await getThread(ctx.db, id);
    if (!thread || thread.chatId !== chatId) throw new DocumentGenerationError('source', 'source belongs to another chat');
    // Merge text repeats branch evidence. Only original dialogue is evidence.
    for (const message of await listMessages(ctx.db, id)) {
      if (message.kind !== 'dialogue' || !message.isActiveVersion || message.deletedAt || message.excludedFromContext
        || !['complete', 'stopped'].includes(message.status) || !message.content.trim()) continue;
      const revision = await sha256Hex(new TextEncoder().encode(JSON.stringify([
        message.id, message.content, message.role, message.status, message.parentId, message.versionOf, thread.anchorMessageId,
      ])));
      sources.push({ id: `M${message.id}`, key: `${id}:${message.versionOf ?? message.id}`, revision,
        messageId: message.id, threadId: id, parentMessageId: thread.anchorMessageId,
        sequence: message.historySeq, speaker: message.role, text: message.content });
    }
  }
  return { chat, sources };
}

export function sourcePositions(sources: DocumentSource[]): SourcePositions {
  const positions: SourcePositions = {};
  for (const source of sources) {
    const position = positions[source.threadId] ?? { sequence: 0, revisions: {} };
    position.sequence = Math.max(position.sequence, source.sequence);
    position.revisions[source.key] = source.revision;
    positions[source.threadId] = position;
  }
  return positions;
}

export function newDocumentSources(sources: DocumentSource[], positions: SourcePositions): DocumentSource[] {
  // A newly included side chat counts even if its parent is older than the last part.
  return sources.filter((source) => source.sequence > (positions[source.threadId]?.sequence ?? 0));
}

function referencedSources(text: string, earlier: ReadonlyMap<string, DocumentSource>): string[] {
  const ids = [...text.matchAll(/[?&]messageId=([^&#\s)]+)/g)].flatMap((match) => {
    try {
      const source = earlier.get(decodeURIComponent(match[1]!));
      return source ? [source.id] : [];
    } catch { return []; }
  });
  for (const quote of text.matchAll(/["«“]([^"»”\n]{12,180})["»”]/g)) {
    const cited = [...earlier.values()].reverse().find((message) => message.text.includes(quote[1]!));
    if (cited) ids.push(cited.id);
    if (ids.length >= 4) break;
  }
  return ids;
}

export function selectDocumentEvidence(sources: DocumentSource[], positions: SourcePositions, rebuildIds: ReadonlySet<string>) {
  const fresh = new Set(newDocumentSources(sources, positions).map((source) => source.id));
  const newIds = new Set<string>();
  const selected = new Set<string>();
  const previousByThread = new Map<string, string>();
  const byMessage = new Map(sources.map((source) => [source.messageId, source]));
  const hasEarlierParts = Object.keys(positions).length > 0;
  for (const source of sources) {
    const changed = positions[source.threadId]?.revisions[source.key] !== source.revision;
    if (fresh.has(source.id) || rebuildIds.has(source.id) || changed) {
      const previous = previousByThread.get(source.threadId);
      const anchor = !previous && source.parentMessageId ? byMessage.get(source.parentMessageId)?.id : undefined;
      if (previous) selected.add(previous);
      if (anchor) selected.add(anchor);
      if (source.speaker === 'user' && hasEarlierParts) {
        for (const id of referencedSources(source.text, byMessage)) selected.add(id);
      }
      selected.add(source.id);
      newIds.add(source.id);
    }
    previousByThread.set(source.threadId, source.id);
  }
  return { evidence: sources.filter((source) => selected.has(source.id)), newIds };
}

export function sourceLink(chatId: string, source: Pick<DocumentSource, 'threadId' | 'messageId'>): string {
  return `/chats/${encodeURIComponent(chatId)}?threadId=${encodeURIComponent(source.threadId)}&messageId=${encodeURIComponent(source.messageId)}`;
}
