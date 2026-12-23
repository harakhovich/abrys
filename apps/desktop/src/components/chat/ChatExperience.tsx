import {
  activeMessages,
  type Chat,
  createChat,
  deleteChat,
  getChat,
  listConfiguredProviders,
  listMemory,
  mainThreadId,
  markChatRead,
  updateChat,
} from '@abrys/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ctx, isMockMode } from '../../app';
import { installedModelsKey, listInstalledModels } from '../../localModels';
import { useSendMessage } from '../../hooks/useSendMessage';
import { useSession } from '../../session';
import { ThreadPanel, type ThreadTarget } from '../ThreadPanel';
import { Button } from '../ui/button';
import { ChatConversation } from './ChatConversation';

export type ChatChromeState = {
  title: string;
  busy: boolean;
  isEmpty: boolean;
  hasChat: boolean;
};

export function ChatExperience({
  chatId, isDraft = false, draftProjectId, sourceThreadId, sourceMessageId, visible = true,
  createDraft, onDraftCreated, onResponse, sourceMissing, header,
}: {
  chatId: string;
  isDraft?: boolean;
  draftProjectId?: string;
  sourceThreadId?: string | undefined;
  sourceMessageId?: string | undefined;
  visible?: boolean;
  createDraft?: (() => Promise<Chat>) | undefined;
  onDraftCreated?: ((id: string) => Promise<unknown>) | undefined;
  onResponse?: ((chatId: string) => void) | undefined;
  sourceMissing?: boolean;
  header: (state: ChatChromeState) => ReactNode;
}) {
  const { t } = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const thread = useQuery({ queryKey: ['main-thread', chatId], enabled: !isDraft, queryFn: () => mainThreadId(ctx, chatId) });
  const threadId = thread.data ?? '';
  const messages = useQuery({
    queryKey: ['messages', threadId],
    enabled: Boolean(threadId),
    queryFn: () => activeMessages(ctx, threadId),
  });
  const providers = useQuery({ queryKey: ['providers'], queryFn: () => listConfiguredProviders(ctx) });
  const installed = useQuery({ queryKey: installedModelsKey, queryFn: ({ signal }) => listInstalledModels(signal) });
  const chat = useQuery({ queryKey: ['chat', chatId], enabled: !isDraft, queryFn: () => getChat(ctx.db, chatId) });
  const projectId = isDraft ? draftProjectId : chat.data?.projectId;
  const remembered = useQuery({
    queryKey: ['memory', projectId],
    enabled: Boolean(projectId),
    queryFn: () => listMemory(ctx, projectId ?? null),
  });
  const live = useSendMessage(chatId, threadId || 'pending');
  const [text, setText] = useState('');
  const [draftModel, setDraftModel] = useState<string | null>(null);
  const submitting = useRef(false);
  const [preparing, setPreparing] = useState(false);
  const [submissionError, setSubmissionError] = useState(false);
  const [panel, setPanel] = useState<ThreadTarget | null>(null);
  const lastResponse = messages.data?.findLast((message) => message.role === 'assistant' && message.status === 'complete')?.id;
  const seenResponse = useRef<string | undefined>(undefined);
  const loadedResponses = useRef(false);
  useEffect(() => {
    if (!messages.data) return;
    if (loadedResponses.current && lastResponse && lastResponse !== seenResponse.current && !visible) onResponse?.(chatId);
    seenResponse.current = lastResponse;
    loadedResponses.current = true;
  }, [messages.data, lastResponse, visible, onResponse, chatId]);
  useEffect(() => {
    // Opening the main chat acknowledges its sidebar indicator; individual side
    // threads keep their own unread dots until they are opened.
    if (!visible || isDraft || !chat.data?.unreadCount) return;
    void markChatRead(ctx, chatId).then(async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['chat', chatId] }),
        queryClient.invalidateQueries({ queryKey: ['chats'] }),
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
      ]);
    }).catch(() => undefined);
  }, [chatId, isDraft, chat.data?.unreadCount, queryClient, visible]);
  useEffect(() => {
    if (threadId && sourceThreadId && sourceMessageId && sourceThreadId !== threadId) {
      setPanel({ threadId: sourceThreadId, messageId: sourceMessageId, focusMessageId: sourceMessageId });
    }
  }, [threadId, sourceThreadId, sourceMessageId]);
  const sourcePositioned = useRef<string | null>(null);
  useLayoutEffect(() => {
    const key = sourceThreadId && sourceMessageId ? `${sourceThreadId}:${sourceMessageId}` : null;
    if (!key) sourcePositioned.current = null;
    if (key !== sourcePositioned.current && sourceThreadId === threadId && sourceMessageId && messages.data) {
      const element = document.querySelector(`[data-message-id="${CSS.escape(sourceMessageId)}"]`);
      if (element) { element.scrollIntoView({ block: 'center' }); sourcePositioned.current = key; }
    }
  }, [sourceThreadId, sourceMessageId, threadId, messages.data]);
  const mainChat = useRef<HTMLElement>(null);
  const readingPosition = useRef<{ scroller: HTMLElement; anchor: HTMLElement; top: number } | null>(null);
  const readingAnchor = useRef<HTMLElement | null>(null);

  function changePanel(target: ThreadTarget | null) {
    const transcript = mainChat.current?.querySelector<HTMLElement>('.transcript');
    if (transcript) {
      const message = target ? Array.from(transcript.querySelectorAll<HTMLElement>('.msg'))
        .find((element) => element.dataset.messageId === target.messageId) : null;
      const anchor = message?.querySelector<HTMLElement>('.actions') ?? readingAnchor.current;
      if (anchor && transcript.contains(anchor)) {
        readingPosition.current = { scroller: transcript, anchor, top: anchor.getBoundingClientRect().top };
        readingAnchor.current = anchor;
      }
    }
    setPanel(target);
  }

  useLayoutEffect(() => {
    // Keep the originating message in place when the side panel reflows the main chat.
    const position = readingPosition.current;
    if (position && position.scroller.contains(position.anchor)) {
      position.scroller.scrollTop += position.anchor.getBoundingClientRect().top - position.top;
    }
    readingPosition.current = null;
  }, [panel]);

  async function submit() {
    const body = text.trim();
    if (!body || (!isDraft && !threadId) || submitting.current || live.isSending || live.isBusy(threadId)) return;
    submitting.current = true;
    setPreparing(true);
    setSubmissionError(false);
    let createdId: string | null = null;
    let dispatched = false;
    try {
      let target = { chatId, threadId };
      if (isDraft) {
        const created = await (createDraft ? createDraft() : createChat(ctx, projectId ? { projectId } : {}));
        createdId = created.id;
        target = { chatId: created.id, threadId: created.mainThreadId! };
        queryClient.setQueryData(['main-thread', created.id], target.threadId);
        if (draftModel) await updateChat(ctx.db, created.id, { modelOverride: draftModel, now: ctx.now().toISOString() });
      }
      void live.sendTo(target, body);
      dispatched = true;
      setText('');
      if (isDraft) await onDraftCreated?.(target.chatId);
    } catch {
      if (createdId && !dispatched) await deleteChat(ctx, createdId);
      setSubmissionError(true);
    } finally {
      submitting.current = false;
      setPreparing(false);
    }
  }

  const isEmpty = (messages.data?.length ?? 0) === 0;
  const busy = preparing || live.isSending;

  return (
    <div className="workspace">
      <section ref={mainChat} className={`chat${isEmpty ? ' is-empty' : ''}`} data-testid="chat-surface">
        {header({ title: chat.data?.title || t('nav.newChat'), busy, isEmpty, hasChat: Boolean(chat.data) })}
        {sourceMissing && <p className="banner" role="status">{t('reader.missing')}</p>}
        {(remembered.data ?? []).some((item) => item.status === 'active') ? (
          <p className="banner" data-testid="active-memory" style={{ margin: '0 16px' }}>
            {(remembered.data ?? []).filter((item) => item.status === 'active').map((item) => item.content).join(' · ')}
          </p>
        ) : null}
        {isMockMode ? (
          <div className="banner" data-testid="banner" style={{ margin: '0 16px' }}>
            {t('banner.practice')}
          </div>
        ) : !providers.data?.length && !installed.data?.length && !installed.isPending ? (
          <div className="banner banner-action" data-testid="banner" style={{ margin: '0 16px' }}>
            <span>{t('banner.noModel')}</span>
            <Button variant="secondary" size="action" data-testid="open-model-settings"
              onClick={() => void navigate({ to: '/settings', search: { tab: 'models' } })}>
              {t('banner.openSettings')}
            </Button>
          </div>
        ) : null}
        <ChatConversation chatId={chatId} threadId={threadId || 'draft'} messages={messages.data} live={live}
          preparing={preparing} submissionError={submissionError} onThread={changePanel}
          empty={<div className="empty"><h2>{t('chat.emptyTitle')}</h2><p className="muted">{t('chat.emptyBody')}</p></div>}
          composer={{ text, onTextChange: setText, onSubmit: submit, disabled: !isDraft && !threadId,
            model: { chatId, isDraft, draftProjectId, draftModel, onDraftModelChange: setDraftModel },
          }} />
      </section>
      {panel ? <ThreadPanel chatId={chatId} target={panel} onChange={changePanel} onClose={() => changePanel(null)} /> : null}
    </div>
  );
}
