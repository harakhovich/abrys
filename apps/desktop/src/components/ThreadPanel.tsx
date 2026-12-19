import {
  activeMessages,
  deleteThread,
  getThread,
  getMessage,
  listThreads,
  markThreadRead,
  openThread,
  type Thread,
} from '@abrys/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ctx } from '../app';
import { useSendMessage } from '../hooks/useSendMessage';
import { useSession } from '../session';
import { MarkdownRenderer } from './Markdown';
import { ThreadList } from './ThreadList';
import { ThreadFrame } from './ThreadFrame';
import { UnreadDot } from './UnreadDot';

export interface ThreadTarget {
  messageId: string;
  threadId: string | 'new' | 'list';
  focusMessageId?: string;
  fragment?: { start: number; end: number; text: string };
  preview?: string;
  /** Set when a thread was opened from the anchor's thread list. */
  fromHub?: boolean;
}

export function ThreadPanel({
  chatId,
  target,
  onChange,
  onClose,
}: {
  chatId: string;
  target: ThreadTarget;
  onChange: (target: ThreadTarget) => void;
  onClose: () => void;
}) {
  const { t, locale } = useSession();
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState(false);
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
    [locale],
  );
  const thread = useQuery({
    queryKey: ['thread', target.threadId],
    queryFn: async () => {
      if (target.threadId === 'new' || target.threadId === 'list') return null;
      const found = await getThread(ctx.db, target.threadId);
      if (!found || found.chatId !== chatId) throw new Error('thread not found in this chat');
      return found;
    },
  });
  const threads = useQuery({
    queryKey: ['threads', chatId, 'anchor', target.messageId],
    enabled: target.threadId === 'list',
    queryFn: () => listThreads(ctx, target.messageId),
  });
  const messages = useQuery({
    queryKey: ['messages', target.threadId],
    enabled: target.threadId !== 'new' && target.threadId !== 'list' && thread.data?.chatId === chatId,
    queryFn: () => activeMessages(ctx, target.threadId),
  });
  const anchorMessageId = thread.data?.anchorMessageId ?? target.messageId;
  const anchor = useQuery({
    queryKey: ['anchor-message', anchorMessageId],
    queryFn: () => getMessage(ctx.db, anchorMessageId),
  });
  const live = useSendMessage(
    chatId,
    target.threadId === 'new' || target.threadId === 'list' ? 'draft' : target.threadId,
  );
  const [text, setText] = useState('');
  const composer = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLElement>(null);
  const submitting = useRef(false);
  const [preparing, setPreparing] = useState(false);
  const [submissionError, setSubmissionError] = useState(false);
  const focusedMessage = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = target.focusMessageId;
    if (!id) {
      focusedMessage.current = null;
      return;
    }
    if (focusedMessage.current === id || !messages.data) return;
    const message = panel.current?.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
    if (message) {
      message.scrollIntoView({ block: 'center' });
      focusedMessage.current = id;
    }
  }, [target.focusMessageId, messages.data]);
  useEffect(() => {
    composer.current?.focus();
  }, [target.messageId, target.threadId, target.fragment?.start, target.fragment?.end]);

  useEffect(() => {
    if (target.threadId === 'new' || target.threadId === 'list') return;
    void markThreadRead(ctx, target.threadId)
      .then(async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['threads', chatId] }),
          queryClient.invalidateQueries({ queryKey: ['counts'] }),
          queryClient.invalidateQueries({ queryKey: ['chats'] }),
        ]);
      })
      .catch(() => undefined);
  }, [target.threadId, chatId, queryClient]);

  async function crumbs(current: Thread | null | undefined): Promise<Thread[]> {
    const chain: Thread[] = [];
    let cursor = current ?? null;
    while (cursor) {
      chain.unshift(cursor);
      cursor = cursor.parentThreadId ? await getThread(ctx.db, cursor.parentThreadId) : null;
    }
    return chain;
  }
  const breadcrumb = useQuery({
    queryKey: ['crumbs', thread.data?.id],
    enabled: Boolean(thread.data),
    queryFn: () => crumbs(thread.data),
  });

  async function submit() {
    const body = text.trim();
    if (!body || submitting.current || live.isSending || live.isBusy(target.threadId)) return;
    submitting.current = true;
    setPreparing(true);
    setSubmissionError(false);
    try {
      let threadId = target.threadId;
      if (threadId === 'new') {
        const created = await openThread(ctx, {
          chatId,
          anchor: target.fragment
            ? { type: 'fragment', messageId: target.messageId, ...target.fragment }
            : { type: 'message', messageId: target.messageId },
        });
        threadId = created.id;
        onChange({ ...target, threadId });
      }
      void live.sendTo({ chatId, threadId }, body);
      setText('');
    } catch {
      setSubmissionError(true);
    } finally {
      submitting.current = false;
      setPreparing(false);
    }
  }

  async function removeThread(threadId: string, after: () => void) {
    if (deleting || live.isBusy(threadId)) return;
    setDeleting(threadId);
    setDeleteError(false);
    try {
      await deleteThread(ctx, threadId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['threads', chatId] }),
        queryClient.invalidateQueries({ queryKey: ['messages'] }),
        queryClient.invalidateQueries({ queryKey: ['counts'] }),
        queryClient.invalidateQueries({ queryKey: ['chat-threads', chatId] }),
      ]);
      after();
    } catch {
      setDeleteError(true);
    } finally {
      setDeleting(null);
    }
  }

  if (target.threadId === 'list') {
    return (
      <ThreadList
        count={threads.data?.length ?? 0}
        pending={threads.isPending}
        failed={threads.isError || deleteError}
        onNew={() => onChange({ messageId: target.messageId, threadId: 'new', preview: target.preview })}
        preview={
          <MarkdownRenderer
            locale={locale}
            text={anchor.data?.content || target.preview || t('thread.onMessage')}
            failed={t('render.failed')}
            diagramLater={t('render.diagramLater')}
          />
        }
        items={(threads.data ?? []).map((item) => ({
          id: item.id,
          title: item.title || t('thread.onMessage'),
          ...(item.summary ? { detail: item.summary } : {}),
          badge:
            item.unreadCount > 0 ? (
              <UnreadDot
                count={item.unreadCount}
                label={t('unread.messages', { count: item.unreadCount })}
                testId="thread-unread"
              />
            ) : null,
          meta: (
            <>
              <span>{t('thread.replies', { count: item.replyCount })}</span>
              <span>{dateFormatter.format(new Date(item.lastActivityAt ?? item.createdAt))}</span>
            </>
          ),
          deleteDisabled: deleting !== null || live.isBusy(item.id),
          onDelete: () =>
            void removeThread(item.id, () => {
              if (!(threads.data ?? []).some((rest) => rest.id !== item.id)) onClose();
            }),
        }))}
        onOpen={(threadId) =>
          onChange({ messageId: target.messageId, threadId, preview: target.preview, fromHub: true })
        }
        onClose={onClose}
      />
    );
  }

  const backToList = () => onChange({ messageId: target.messageId, threadId: 'list', preview: target.preview });
  return (
    <ThreadFrame
      panel={panel}
      breadcrumbs={[t('nav.chats'), ...(breadcrumb.data ?? []).map((item) => item.title || t('message.threads'))]}
      onClose={onClose}
      {...(target.fromHub ? { onBack: backToList } : {})}
      {...(target.threadId !== 'new'
        ? {
            onDelete: () =>
              void removeThread(target.threadId, () => {
                if (target.fromHub && (threads.data ?? []).some((item) => item.id !== target.threadId)) backToList();
                else onClose();
              }),
          }
        : {})}
      deleteDisabled={deleting !== null || live.isSending}
      deleteFailed={deleteError}
      preview={
        <MarkdownRenderer
          locale={locale}
          text={
            target.fragment?.text ||
            thread.data?.anchorText ||
            anchor.data?.content ||
            target.preview ||
            t('thread.onMessage')
          }
          failed={t('render.failed')}
          diagramLater={t('render.diagramLater')}
        />
      }
      conversation={{
        chatId,
        threadId: target.threadId,
        messages: messages.data,
        live,
        preparing,
        submissionError: submissionError || thread.isError,
        onThread: onChange,
        empty: target.threadId === 'new' ? <p className="muted">{t('thread.empty')}</p> : null,
        composer: {
          disabled: target.threadId !== 'new' && !thread.data,
          text,
          onTextChange: setText,
          onSubmit: submit,
          inputRef: composer,
          model: { chatId, role: 'thread' },
        },
      }}
    />
  );
}
