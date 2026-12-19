import { mergeThread, estimateThreadTokens, listChatThreads, listThreads, threadCountsFor, type Message } from '@abrys/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ctx } from '../../app';
import type { useSendMessage } from '../../hooks/useSendMessage';
import { useSession } from '../../session';
import { IconButton } from '../ui/IconButton';
import { ResponsePending } from '../ResponsePending';
import type { ThreadTarget } from '../ThreadPanel';
import { ChatMessage } from './ChatMessage';
import { BranchMerge } from './BranchMerge';
import { Button } from '../ui/button';
import { ChatComposer, type ChatComposerProps } from './ChatComposer';


export function ChatConversation({ chatId, threadId, messages, live, preparing, submissionError, onThread, composer, empty }: {
  chatId: string;
  threadId: string;
  messages: Message[] | undefined;
  live: ReturnType<typeof useSendMessage>;
  preparing: boolean;
  submissionError: boolean;
  onThread: (target: ThreadTarget) => void;
  composer: Omit<ChatComposerProps, 'sending' | 'busy' | 'onStop' | 'error'>;
  empty?: ReactNode;
}) {
  const { t, locale } = useSession();
  const queryClient = useQueryClient();
  const [toolBusy, setToolBusy] = useState(false);
  const [toolError, setToolError] = useState(false);
  const scope = composer.scope ?? 'main';
  const busy = preparing || live.isSending || toolBusy;
  const counts = useQuery({
    queryKey: ['counts', (messages ?? []).map((message) => message.id).join(',')], enabled: Boolean(messages?.length),
    queryFn: () => threadCountsFor(ctx, (messages ?? []).map((message) => message.id)),
  });
  const threads = useQuery({ queryKey: ['chat-threads', chatId], enabled: Boolean(chatId && messages?.length), queryFn: () => listChatThreads(ctx, chatId) });
  const scroller = useRef<HTMLDivElement>(null);
  const scrollThread = useRef(threadId);
  const positioned = useRef(false);
  const announcedAssistant = useRef<string | null>(null);
  const pendingTurn = useRef<{ assistantId: string; userShown: boolean } | null>(null);
  const [showLatest, setShowLatest] = useState(false);
  const pendingInMessage = live.isWaitingForResponse && (messages ?? []).some((message) => message.id === live.streamingMessageId);
  const tokens = useMemo(() => estimateThreadTokens(messages ?? [], threadId,
    live.streamingMessageId && live.streamingText !== null ? { messageId: live.streamingMessageId, text: live.streamingText } : undefined),
  [messages, threadId, live.streamingMessageId, live.streamingText]);
  const formatter = useMemo(() => new Intl.NumberFormat(locale), [locale]);

  useLayoutEffect(() => {
    if (scrollThread.current !== threadId) {
      scrollThread.current = threadId;
      positioned.current = false;
      announcedAssistant.current = null;
      pendingTurn.current = null;
    }
    const node = scroller.current;
    if (!node || !messages) return;
    if (live.streamingMessageId && announcedAssistant.current !== live.streamingMessageId) {
      announcedAssistant.current = live.streamingMessageId;
      pendingTurn.current = { assistantId: live.streamingMessageId, userShown: false };
      positioned.current = true;
    }
    const pending = pendingTurn.current;
    if (pending) {
      const index = messages.findIndex((message) => message.id === pending.assistantId);
      const user = messages[index - 1];
      const userNode = user ? node.querySelector<HTMLElement>(`[data-message-id="${user.id}"]`) : null;
      const reply = node.querySelector<HTMLElement>(`[data-message-id="${pending.assistantId}"] .reading, [data-message-id="${pending.assistantId}"] .response-pending`);
      if (userNode && !pending.userShown) {
        const distance = userNode.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom + 24;
        if (distance > 0) node.scrollTop += distance;
        pending.userShown = true;
      }
      if (reply && (live.streamingText?.trim() || live.isWaitingForResponse)) {
        const distance = reply.getBoundingClientRect().top + 32 - node.getBoundingClientRect().bottom + 24;
        if (distance > 0) node.scrollTo({ top: node.scrollTop + distance, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        pendingTurn.current = null;
      }
      if (!live.isSending) pendingTurn.current = null;
    }
    if (!positioned.current && (!messages.length || !counts.isPending)) {
      node.scrollTop = node.scrollHeight;
      positioned.current = true;
    }
    setShowLatest(node.scrollHeight - node.scrollTop - node.clientHeight > 80);
  }, [messages, threadId, live.streamingText, live.streamingMessageId, live.isSending, live.isWaitingForResponse, counts.isPending]);

  function openMessage(messageId: string, preview: string) {
    void listThreads(ctx, messageId).then((found) => {
      // One thread opens directly; several threads first show the anchor's thread hub.
      const threadId = found.length === 1 ? found[0]!.id : found.length ? 'list' : 'new';
      onThread({ messageId, threadId, preview: preview.slice(0, 180) });
    });
  }
  return <>
    <div className="transcript" ref={scroller} data-testid={scope === 'thread' ? 'thread-transcript' : 'transcript'} tabIndex={0}
      onScroll={() => { const node = scroller.current; if (node) setShowLatest(node.scrollHeight - node.scrollTop - node.clientHeight > 80); }}
      onWheel={() => { pendingTurn.current = null; positioned.current = true; }}
      onTouchMove={() => { pendingTurn.current = null; positioned.current = true; }}
      onPointerDown={() => { pendingTurn.current = null; }}
      onKeyDown={(event) => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) pendingTurn.current = null; }}>
      <div className="transcript-inner">
        {!messages?.length && !busy ? empty : null}
        {(messages ?? []).map((message) => message.kind === 'branch_merge' ? <BranchMerge key={message.id} message={message} busy={busy} onOpen={onThread} /> : <ChatMessage key={message.id} message={message} scope={scope} allowBranching={scope === 'main'} busy={busy}
          searchPhase={live.streamingMessageId === message.id ? live.searchPhase : null}
          searchNotice={live.streamingMessageId === message.id ? live.searchNotice : null}
          liveSources={live.streamingMessageId === message.id ? live.searchSources : null}
          waiting={live.isWaitingForResponse && live.streamingMessageId === message.id}
          liveText={live.streamingMessageId === message.id ? live.streamingText : null}
          count={counts.data?.find((row) => row.anchorMessageId === message.id)}
          summary={threads.data?.find((item) => item.anchorMessageId === message.id && item.summary)?.summary ?? null}
          onOpen={openMessage}
          onNew={(fragment) => onThread({ messageId: message.id, threadId: 'new', preview: message.content.slice(0, 180), ...(fragment ? { fragment } : {}) })}
          onRegenerate={live.regenerate} onEdit={live.edit} />)}
        {(preparing || live.isWaitingForResponse) && !pendingInMessage ? <div className="msg assistant"><ResponsePending preparing={preparing} phase={live.searchPhase} /></div> : null}
      </div>
    </div>
    <ChatComposer {...composer} busy={busy} sending={live.isSending} onStop={live.stop}
      error={submissionError ? <p className="note" role="alert">{t('error.generic')}</p> : null}>
      {showLatest ? <IconButton icon="down" size="icon" label={t('chat.scrollLatest')} className="scroll-latest" data-testid={scope === 'thread' ? 'thread-scroll-latest' : 'scroll-latest'}
        onClick={() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })} /> : null}
      <p className="chat-token-count" data-testid={scope === 'thread' ? 'thread-token-count' : 'chat-token-count'} data-tokens={tokens} title={t('chat.tokensHint')}>{t('chat.tokenCount', { count: formatter.format(tokens) })}</p>
      {chatId && scope === 'thread' && (messages ?? []).some((m) => m.kind === 'dialogue' && m.role === 'assistant' && m.status === 'complete') ? <div className="conversation-tools">
        <Button variant="ghost" size="action" disabled={busy} data-testid="merge-thread" onClick={() => {
          setToolBusy(true); setToolError(false);
          void mergeThread(ctx, threadId).then(() => queryClient.invalidateQueries({ queryKey: ['messages'] })).catch(() => setToolError(true)).finally(() => setToolBusy(false));
        }}>{t(toolBusy ? 'thread.merging' : 'thread.merge')}</Button>
      </div> : null}
      {toolError ? <p role="alert" className="note">{t('error.generic')}</p> : null}
      {composer.children}
    </ChatComposer>
  </>;
}
