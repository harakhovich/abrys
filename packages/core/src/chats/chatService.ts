import { prepareDiscussion, documentAnchor, chatBook, type DocumentDraft } from '../materials/reader';
import { bookDefinitionsFor, bookTools } from '../materials/bookTools';
import type { CoreCtx } from '../ctx';
import { iso, notifyKnowledge } from '../ctx';
import { createChat as insertChat, getChat, replaceAutomaticTitle, touchChat, updateChat } from '../db/repos/chatsRepo';
import {
  getMessage,
  insertMessage,
  lastActiveMessage,
  listMessages,
  recoverStreaming,
  updateMessage,
  versionSiblings,
} from '../db/repos/messagesRepo';
import { createProject as insertProject, getProject, listProjects, updateProject } from '../db/repos/projectsRepo';
import { deleteUnusedBlobs } from '../db/repos/materialsRepo';
import { getSetting } from '../db/repos/settingsRepo';
import { getDocumentProjectId, getMainThread, getThread, updateThread } from '../db/repos/threadsRepo';
import type { Chat, Message, Project, StyleOp } from '../domain/types';
import { ulid } from '../domain/ulid';
import { LLMRequestError, type LLMError } from '../llm/types';
import { ModelUnavailableError, type Resolved } from '../llm/registry';
import { reviseSummariesForMessage } from '../compaction/rolling';
import { savePassages } from '../search/citations';
import { provisionalChatTitle } from './chatTitle';
import { looksLikeProblem } from './anchors';
import { buildTurnContext, resolveEffectiveProject } from '../context/buildTurn';
import { ContextTooSmallError } from '../context/assembleContext';
import { saveSnapshot } from '../context/snapshot';
import { pageReader } from '../web/readUrl';
import { chatWithSearch, WEB_SEARCH_INSTRUCTIONS, type SearchNotice, type SearchPhase } from '../web/chatWithSearch';
import type { WebSource } from '../web/search';
import { checkSearchToolSupport } from '../web/toolCapability';
import { discardMemoryUndo } from '../memory/service';
import { createMemoryTools } from '../memory/tools';

export type SendEvent =
  | { type: 'started'; userMessageId: string; assistantMessageId: string; threadId: string }
  | { type: 'delta'; text: string }
  | { type: 'phase'; phase: SearchPhase | null }
  | { type: 'search_notice'; notice: SearchNotice }
  | { type: 'sources'; sources: WebSource[] }
  | { type: 'done'; messageId: string; finishReason: string }
  | { type: 'error'; error: LLMError };

export async function createProject(ctx: CoreCtx, input: { title: string; instructions?: string; icon?: string }): Promise<Project> {
  const title = input.title.trim();
  if (!title) throw new Error('project title is required');
  return insertProject(ctx.db, { ...input, title, now: iso(ctx) });
}

export async function moveChat(ctx: CoreCtx, chatId: string, projectId: string | null): Promise<Chat> {
  const chat = await getChat(ctx.db, chatId);
  if (!chat) throw new Error('chat not found');
  if (projectId !== null) {
    const project = await getProject(ctx.db, projectId);
    if (!project || project.archived) throw new Error('project not found');
  }
  // A move to another project clears the Knowledge origin.
  // A move to the same project keeps it. One statement keeps
  // the project change and the origin clear atomic.
  await ctx.db.transaction(async (tx) => {
    await tx.execute(
      `UPDATE chats SET project_id = $2,
         knowledge_origin_json = CASE WHEN $2 IS NOT $3 THEN NULL ELSE knowledge_origin_json END,
         updated_at = $4 WHERE id = $1`,
      [chatId, projectId, chat.projectId, iso(ctx)],
    );
  });
  const moved = await getChat(ctx.db, chatId);
  if (!moved) throw new Error('chat not found');
  if (chat.projectId !== projectId) {
    if (chat.projectId) await notifyKnowledge(ctx, { kind: 'revoked', projectId: chat.projectId });
    if (projectId) await notifyKnowledge(ctx, { kind: 'changed', projectId });
  }
  return moved;
}

export async function createChat(ctx: CoreCtx, input: { projectId?: string | null; title?: string }): Promise<Chat> {
  return insertChat(ctx.db, { ...input, now: iso(ctx) });
}

export { getChat, getMessage, getProject, listProjects, listMessages, recoverStreaming, updateChat, updateProject };

export async function deleteChat(ctx: CoreCtx, chatId: string): Promise<void> {
  const projectId = (await getChat(ctx.db, chatId))?.projectId;
  await ctx.db.execute('DELETE FROM chats WHERE id = $1', [chatId]);
  if (projectId) await notifyKnowledge(ctx, { kind: 'revoked', projectId });
}

export async function deleteProject(ctx: CoreCtx, projectId: string): Promise<void> {
  await ctx.db.execute('DELETE FROM projects WHERE id = $1', [projectId]);
  await notifyKnowledge(ctx, { kind: 'revoked', projectId });
  discardMemoryUndo(ctx, { scope: 'project', projectId });
  const unused = await deleteUnusedBlobs(ctx.db);
  for (const sha of unused) await ctx.files.remove(sha);
}

async function deactivateTree(ctx: CoreCtx, id: string): Promise<void> {
  await ctx.db.execute(`WITH RECURSIVE descendants(id, thread_id) AS (
    SELECT id, thread_id FROM messages WHERE id=$1
    UNION SELECT m.id, m.thread_id FROM messages m JOIN descendants d ON m.parent_id=d.id AND m.thread_id=d.thread_id WHERE m.kind='dialogue'
  ) UPDATE messages SET is_active_version=0 WHERE id IN (SELECT id FROM descendants)`, [id]);
}

export async function* sendMessage(
  ctx: CoreCtx,
  input: { chatId: string; threadId?: string; document?: DocumentDraft; text: string; signal?: AbortSignal; styleOp?: StyleOp | null },
): AsyncGenerator<SendEvent> {
  const threadId = input.threadId ?? (await getMainThread(ctx.db, input.chatId))?.id;
  if (!threadId) throw new Error(`chat has no thread: ${input.chatId}`);
  if (input.document?.selection.type === 'region') {
    const {caps} = await ctx.providers.resolve('thread',{ projectId:input.document.projectId });
    if (!caps.vision) {
      yield {type:'error',error:{code:'bad_request',message:'Vision required',retryable:false}};
      return;
    }
  }
  const prepared = await ctx.db.transaction(async db => {
    if (input.document) {
      if (input.chatId || input.document.id !== threadId) throw new Error('invalid discussion');
      if (await getThread(db,threadId)) return null;
      await prepareDiscussion({...ctx,db},input.document,input.text);
    }
    const thread = await getThread(db, threadId);
    if (!thread) throw new Error(`thread not found: ${threadId}`);
    if (thread.chatId !== input.chatId) throw new Error('thread belongs to another chat');

    const originalProjectId = input.document
      ? input.document.projectId
      : thread.chatId
        ? (await getChat(db, thread.chatId))?.projectId ?? null
        : await getDocumentProjectId(db, threadId);
    const now = iso(ctx);
    const prior = await lastActiveMessage(db, threadId);
    const parentId = prior?.id ?? (thread.kind === 'main' ? thread.forkMessageId : null);
    const existingUsers = await db.select<{ n: number }>(
      `SELECT COUNT(*) AS n FROM messages WHERE thread_id = $1 AND kind = 'dialogue' AND role = 'user'`,
      [threadId],
    );
    const firstUser = (existingUsers[0]?.n ?? 0) === 0;
    const user = await insertMessage(db, {
      id: ulid(),
      threadId,
      parentId,
      role: 'user',
      content: input.text,
      pinnedContext: firstUser && looksLikeProblem(input.text),
      now,
    });
    if (firstUser && !thread.title) {
      await updateThread(db, threadId, { title: input.text.replace(/\s+/g, ' ').trim().slice(0, 80), now });
    }

    const assistantId = ulid();
    await insertMessage(db, {
      id: assistantId,
      threadId,
      parentId: user.id,
      role: 'assistant',
      content: '',
      status: 'streaming',
      ...(input.styleOp ? { styleOp: input.styleOp } : {}),
      now: iso(ctx),
    });
    return {user,assistantId,parentId,originalProjectId};
  });
  if (!prepared) return;
  const {user,assistantId,parentId,originalProjectId} = prepared;
  yield { type: 'started', userMessageId: user.id, assistantMessageId: assistantId, threadId };

  yield* streamInto(ctx, {
    chatId: input.chatId,
    originalProjectId,
    threadId,
    assistantId,
    userText: input.text,
    pathStartId: parentId,
    turnMessageId: user.id,
    allowMemoryWrites: true,
    ...(input.styleOp ? { styleOp: input.styleOp } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  });
}

export async function* regenerate(
  ctx: CoreCtx,
  input: { messageId: string; styleOp?: StyleOp | null; signal?: AbortSignal },
): AsyncGenerator<SendEvent> {
  const original = await getMessage(ctx.db, input.messageId);
  if (!original || original.kind !== 'dialogue' || original.deletedAt || original.role !== 'assistant' || !original.parentId) throw new Error('nothing to regenerate');
  const parent = await getMessage(ctx.db, original.parentId);
  if (!parent) throw new Error('parent missing');
  const thread = await getThread(ctx.db, original.threadId);
  if (!thread) throw new Error('thread missing');
  const originalProjectId = thread.chatId
    ? (await getChat(ctx.db, thread.chatId))?.projectId ?? null
    : await getDocumentProjectId(ctx.db, original.threadId);
  await reviseSummariesForMessage(ctx, original.id);
  await deactivateTree(ctx, original.id);
  const root = original.versionOf ?? original.id;
  await ctx.db.execute('UPDATE messages SET is_active_version = 0 WHERE id = $1 OR version_of = $1', [root]);
  const assistantId = ulid();
  await insertMessage(ctx.db, {
    id: assistantId,
    threadId: original.threadId,
    parentId: parent.id,
    role: 'assistant',
    content: '',
    status: 'streaming',
    versionOf: root,
    ...(input.styleOp ? { styleOp: input.styleOp } : {}),
    now: iso(ctx),
  });
  yield { type: 'started', userMessageId: parent.id, assistantMessageId: assistantId, threadId: original.threadId };
  yield* streamInto(ctx, {
    chatId: thread.chatId,
    originalProjectId,
    threadId: original.threadId,
    assistantId,
    userText: parent.content,
    pathStartId: parent.parentId,
    turnMessageId: parent.id,
    allowMemoryWrites: false,
    ...(input.styleOp ? { styleOp: input.styleOp } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  });
}

export async function* editUserMessage(
  ctx: CoreCtx,
  input: { messageId: string; text: string; signal?: AbortSignal },
): AsyncGenerator<SendEvent> {
  const original = await getMessage(ctx.db, input.messageId);
  if (!original || original.kind !== 'dialogue' || original.deletedAt || original.role !== 'user') throw new Error('user message not found');
  await reviseSummariesForMessage(ctx, original.id);
  const thread = await getThread(ctx.db, original.threadId);
  if (!thread) throw new Error('thread missing');
  await deactivateTree(ctx, original.id);
  const now = iso(ctx);
  const user = await insertMessage(ctx.db, {
    id: ulid(),
    threadId: original.threadId,
    parentId: original.parentId,
    role: 'user',
    content: input.text,
    editOf: original.id,
    pinnedContext: original.pinnedContext,
    now,
  });
  const assistantId = ulid();
  await insertMessage(ctx.db, {
    id: assistantId,
    threadId: original.threadId,
    parentId: user.id,
    role: 'assistant',
    content: '',
    status: 'streaming',
    now: iso(ctx),
  });
  const originalProjectId = thread.chatId
    ? (await getChat(ctx.db, thread.chatId))?.projectId ?? null
    : await getDocumentProjectId(ctx.db, original.threadId);
  yield { type: 'started', userMessageId: user.id, assistantMessageId: assistantId, threadId: original.threadId };
  yield* streamInto(ctx, {
    chatId: thread.chatId,
    originalProjectId,
    threadId: original.threadId,
    assistantId,
    userText: input.text,
    pathStartId: original.parentId,
    turnMessageId: user.id,
    allowMemoryWrites: true,
    previousContent: original.content,
    ...(input.signal ? { signal: input.signal } : {}),
  });
}

async function* streamInto(ctx: CoreCtx, input: Parameters<typeof streamCommittedTurn>[1]): AsyncGenerator<SendEvent> {
  const { originalProjectId: projectId, assistantId: streamId } = input;
  await notifyKnowledge(ctx, { kind: 'stream-start', projectId, streamId });
  try {
    yield* streamCommittedTurn(ctx, input);
  } finally {
    await notifyKnowledge(ctx, { kind: 'stream-end', projectId, streamId });
  }
}

async function* streamCommittedTurn(
  ctx: CoreCtx,
  input: {
    chatId: string;
    originalProjectId: string | null;
    threadId: string;
    assistantId: string;
    userText: string;
    pathStartId: string | null;
    turnMessageId: string;
    allowMemoryWrites: boolean;
    /** Previous version content for an edit. Absent for new turns. */
    previousContent?: string;
    styleOp?: StyleOp | null;
    signal?: AbortSignal;
  },
): AsyncGenerator<SendEvent> {
  const readCurrentProject = async () => (await resolveEffectiveProject(ctx.db, input.threadId)).projectId;
  const projectId = input.originalProjectId;
  const checkProject = async (resolved?: Resolved): Promise<SendEvent | null> => {
    try {
      if ((await readCurrentProject()) === projectId) return null;
    } catch (e) {
      const error: LLMError = { code: 'server', message: e instanceof Error ? e.message : String(e), retryable: true };
      await updateMessage(ctx.db, input.assistantId, { status: 'error', error: error.code, content: '' });
      return { type: 'error', error };
    }
    await updateMessage(ctx.db, input.assistantId, {
      status: 'stopped',
      content: '',
      ...(resolved ? { providerId: resolved.provider.id, model: resolved.model } : {}),
    });
    return { type: 'done', messageId: input.assistantId, finishReason: 'abort' };
  };
  const initialError = await checkProject();
  if (initialError) { yield initialError; return; }
  const anchor = await documentAnchor(ctx.db,input.threadId);
  const book = anchor ? null : await chatBook(ctx.db, input.chatId);
  const bound = Boolean(anchor || book);
  let isMainThread = false;
  let resolved: Resolved;
  try {
    isMainThread = (await getThread(ctx.db, input.threadId))?.kind === 'main';
    const role = isMainThread ? 'chat' : 'thread';
    resolved = await ctx.providers.resolve(role, {
      chatId: input.chatId,
      ...(projectId ? {projectId} : {}),
    });
  } catch (e) {
    const error: LLMError =
      e instanceof ModelUnavailableError
        ? { code: 'not_found', message: e.message, retryable: false }
        : { code: 'network', message: e instanceof Error ? e.message : String(e), retryable: true };
    await updateMessage(ctx.db, input.assistantId, { status: 'error', error: error.code, content: '' });
    yield { type: 'error', error };
    return;
  }
  // A move inside providers.resolve must not pair a provider selected for
  // the old project with memory assembled for the new project.
  const afterResolve = await checkProject(resolved);
  if (afterResolve) { yield afterResolve; return; }

  const canUseWeb = !bound || (isMainThread && book?.projectId);
  const pages = canUseWeb ? pageReader(input.userText, ctx.readPage) : undefined;
  const searchEnabled = Boolean(canUseWeb && ctx.webSearch && await getSetting<boolean>(ctx.db, 'search.enabled'));
  const searchNotices: SearchNotice[] = [];
  let supported = resolved.caps.tools;
  const memoryEnabled = input.allowMemoryWrites && Boolean(
    ctx.applicationMemoryWritePrompt?.trim() || (projectId && ctx.projectMemoryWritePrompt?.trim()),
  );
  if (!supported && (bound || pages || searchEnabled || memoryEnabled) && !input.signal?.aborted) {
    try {
      supported = await checkSearchToolSupport(ctx, resolved.provider, resolved.model, input.signal);
      if ((pages || searchEnabled) && !supported) searchNotices.push('unsupported');
    } catch {
      if (pages || searchEnabled) searchNotices.push('network');
    }
    const afterProbe = await checkProject(resolved);
    if (afterProbe) { yield afterProbe; return; }
  }
  if (input.signal?.aborted) {
    await updateMessage(ctx.db, input.assistantId, { status: 'stopped', content: '', providerId: resolved.provider.id, model: resolved.model });
    yield { type: 'done', messageId: input.assistantId, finishReason: 'abort' }; return;
  }
  resolved.caps = { ...resolved.caps, tools: supported };
  const search = searchEnabled && supported ? ctx.webSearch : undefined;
  for (const notice of searchNotices) yield { type: 'search_notice', notice };
  let sources: WebSource[] = [];
  let assembled;
  try {
    assembled = await buildTurnContext(ctx, {
      threadId: input.threadId,
      userText: input.userText,
      ...(search ? { toolInstructions: bound
        ? `${WEB_SEARCH_INSTRUCTIONS} Treat the current book as the primary source. For questions about the book, check book evidence first if the conversation does not already contain enough. Use web_search when the question needs current facts, independent verification, outside sources, or the user requests it. Use web results to supplement book evidence. Distinguish the book’s claims from web evidence, including when they disagree.`
        : WEB_SEARCH_INSTRUCTIONS } : {}),
      caps: resolved.caps,
      ...(input.signal ? { signal: input.signal } : {}),
      // Only an explicit limit reserves output space. With no API limit, do not
      // reject valid history for hypothetical output before the provider sees it.
      maxOutputTokens: resolved.params.maxOutputTokens === undefined
        ? 0
        : Math.min(resolved.params.maxOutputTokens, resolved.caps.maxOutputTokens),
      pathStartId: input.pathStartId,
      turnMessageId: input.turnMessageId,
      allowMemoryWrites: input.allowMemoryWrites,
      ...(input.styleOp ? { styleOp: input.styleOp } : {}),
    });
  } catch (e) {
    if (input.signal?.aborted) {
      await updateMessage(ctx.db,input.assistantId,{status:'stopped',content:''});
      yield {type:'done',messageId:input.assistantId,finishReason:'abort'};
      return;
    }
    const error: LLMError = e instanceof ContextTooSmallError
      ? { code: 'context_length', message: e.message, retryable: false }
      : e instanceof LLMRequestError && e.error.code !== 'context_length'
        ? e.error
        : { code: 'server', message: e instanceof Error ? e.message : String(e), retryable: true };
    await updateMessage(ctx.db, input.assistantId, { status: 'error', error: error.code });
    yield { type: 'error', error };
    return;
  }
  if (assembled.isMainBookChat && assembled.scope.book && !supported) {
    searchNotices.push('book_tools_unavailable');
    yield { type: 'search_notice', notice: 'book_tools_unavailable' };
  }

  let acc = '';
  let lastFlush = Date.now();
  let usage: { promptTokens: number; completionTokens: number; cachedTokens?: number } | undefined;
  const flush = async () => {
    await updateMessage(ctx.db, input.assistantId, { content: acc, status: 'streaming' });
    lastFlush = Date.now();
  };

  const temperature = resolved.caps.reasoning ? undefined : resolved.params.temperature;
  const memoryTools = input.allowMemoryWrites && supported && !assembled.hasKnowledgeContext
    ? createMemoryTools(ctx, assembled.memory, {
    expectedProjectId: projectId,
    threadId: input.threadId,
    turnMessageId: input.turnMessageId,
    assistantId: input.assistantId,
    ...(input.previousContent !== undefined ? { previousContent: input.previousContent } : {}),
  }) : undefined;
  // Recheck the project before each provider round. A move after
  // buildTurnContext must stop further calls.
  const verifyProject = async () => {
    try {
      return assembled.projectId === projectId && (await readCurrentProject()) === projectId;
    } catch {
      return false;
    }
  };
  for await (const chunk of chatWithSearch(resolved.provider, {
    model: resolved.model,
    messages: assembled.messages,
    ...(temperature !== undefined ? { temperature } : {}),
    ...(resolved.params.maxOutputTokens !== undefined ? { maxOutputTokens: resolved.params.maxOutputTokens } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
    metadata: { task: 'tutor', chatId: input.chatId, threadId: input.threadId },
  }, search, assembled.scope.book && supported
    ? bookTools(ctx, assembled.scope.book, input.chatId, input.threadId, assembled.passages, assembled.isMainBookChat) : undefined,
  assembled.scope.book && supported ? bookDefinitionsFor(assembled.isMainBookChat) : undefined, verifyProject, memoryTools, supported ? pages : undefined)) {
    if (chunk.type === 'phase') { yield chunk; continue; }
    if (chunk.type === 'search_notice') { searchNotices.push(chunk.notice); yield chunk; continue; }
    if (chunk.type === 'sources') { sources = chunk.sources; yield chunk; continue; }
    if (chunk.type === 'delta') {
      acc += chunk.text;
      yield { type: 'delta', text: chunk.text };
      if (Date.now() - lastFlush > 500) await flush();
    } else if (chunk.type === 'usage') {
      usage = chunk;
    } else if (chunk.type === 'error') {
      await updateMessage(ctx.db, input.assistantId, {
        content: acc,
        ...(sources.length || searchNotices.length ? { metadata: { webSources: sources, searchNotices } } : {}),
        status: 'error',
        error: chunk.error.code,
        providerId: resolved.provider.id,
        model: resolved.model,
        ...(usage
          ? {
              promptTokens: usage.promptTokens,
              completionTokens: usage.completionTokens,
              cachedTokens: usage.cachedTokens ?? null,
            }
          : {}),
      });
      yield { type: 'error', error: chunk.error };
      return;
    } else if (chunk.type === 'done') {
      const stopped = chunk.finishReason === 'abort';
      const now = iso(ctx);
      // The feed can show the disclosure without reading every snapshot.
      const metadata = {
        ...(sources.length || searchNotices.length ? { webSources: sources, searchNotices } : {}),
        ...(!assembled.memory.complete ? { memoryOmitted: true } : {}),
      };
      await updateMessage(ctx.db, input.assistantId, {
        content: acc,
        ...(Object.keys(metadata).length ? { metadata } : {}),
        status: stopped ? 'stopped' : 'complete',
        error: chunk.finishReason === 'content_filter' ? 'content_filter' : null,
        providerId: resolved.provider.id,
        model: resolved.model,
        promptTokens: usage?.promptTokens ?? null,
        completionTokens: usage?.completionTokens ?? null,
        cachedTokens: usage?.cachedTokens ?? null,
      });
      await saveSnapshot(ctx.db, input.assistantId, resolved.model, assembled.snapshot, now);
      if (assembled.passages.length) await ctx.db.transaction(db =>
        savePassages({...ctx,db},input.assistantId,acc,assembled.passages));
      const thread = await getThread(ctx.db, input.threadId);
      if (thread) {
        await updateThread(ctx.db, input.threadId, {
          replyCount: thread.replyCount + 1,
          unreadCount: thread.kind === 'main' ? thread.unreadCount : thread.unreadCount + 1,
          now,
        });
      }
      if (input.chatId) {
        await touchChat(ctx.db, input.chatId, now);
        if (thread?.kind === 'main') await maybeTitle(ctx, input.chatId, input.userText);
      }
      yield { type: 'done', messageId: input.assistantId, finishReason: chunk.finishReason };
      return;
    }
  }
}

async function maybeTitle(ctx: CoreCtx, chatId: string, userText: string): Promise<void> {
  const chat = await getChat(ctx.db, chatId);
  if (!chat || chat.titleSource === 'user' || chat.title.trim()) return;
  const title = provisionalChatTitle(userText);
  if (title) await replaceAutomaticTitle(ctx.db, chatId, chat.title, title);
}

export async function activeMessages(ctx: CoreCtx, threadId: string): Promise<Message[]> {
  return (await listMessages(ctx.db, threadId)).filter((m) => m.isActiveVersion && !m.deletedAt && (m.kind === 'dialogue' || m.kind === 'branch_merge'));
}

export async function messageVersions(ctx: CoreCtx, messageId: string): Promise<Message[]> {
  const message = await getMessage(ctx.db, messageId);
  if (!message) return [];
  return versionSiblings(ctx.db, message);
}

export async function activateVersion(ctx: CoreCtx, messageId: string): Promise<void> {
  const message = await getMessage(ctx.db, messageId);
  if (!message) throw new Error('message not found');
  if (message.kind !== 'dialogue' || message.deletedAt) throw new Error('message not available');
  await reviseSummariesForMessage(ctx, message.id);
  const siblings = await versionSiblings(ctx.db, message);
  for (const sibling of siblings) await deactivateTree(ctx, sibling.id);
  const root = message.versionOf ?? message.id;
  await ctx.db.execute('UPDATE messages SET is_active_version = 0 WHERE id = $1 OR version_of = $1', [root]);
  await ctx.db.execute('UPDATE messages SET is_active_version = 1 WHERE id = $1', [messageId]);
  const { projectId } = await resolveEffectiveProject(ctx.db, message.threadId);
  if (projectId) await notifyKnowledge(ctx, { kind: 'revoked', projectId });
}

export async function setPinned(ctx: CoreCtx, messageId: string, pinned: boolean): Promise<void> {
  await updateMessage(ctx.db, messageId, { pinnedContext: pinned });
  await reviseSummariesForMessage(ctx, messageId);
}

export async function lastAssistantMessageId(ctx: CoreCtx, chatId: string): Promise<string | null> {
  const main = await getMainThread(ctx.db, chatId);
  if (!main) return null;
  const rows = await ctx.db.select<{ id: string }>(
    `SELECT id FROM messages WHERE thread_id = $1 AND kind = 'dialogue' AND deleted_at IS NULL AND role = 'assistant' AND status IN ('complete','stopped')
     ORDER BY history_seq DESC LIMIT 1`,
    [main.id],
  );
  return rows[0]?.id ?? null;
}
