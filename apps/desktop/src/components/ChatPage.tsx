import type { Chat } from '@abrys/core';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { leaveKnowledgeChat, renameConversation } from '../app';
import { useSession } from '../session';
import { TitleMenu } from './TitleMenu';
import { ChatExperience } from './chat/ChatExperience';
import { StudyNotes } from './chat/StudyNotes';

export function ChatPage({
  chatId, isDraft = false, draftProjectId, sourceThreadId, sourceMessageId, knowledgeMessage, visible = true,
  createDraft, onDraftCreated, sourceMissing, onResponse,
}: {
  chatId: string;
  isDraft?: boolean;
  draftProjectId?: string;
  sourceThreadId?: string | undefined;
  sourceMessageId?: string | undefined;
  knowledgeMessage?: string | undefined;
  visible?: boolean;
  createDraft?: (() => Promise<Chat>) | undefined;
  onDraftCreated?: ((id: string) => Promise<unknown>) | undefined;
  sourceMissing?: boolean;
  onResponse?: ((chatId: string) => void) | undefined;
}) {
  const { t } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!chatId || isDraft || !visible) return;
    return () => { void leaveKnowledgeChat(chatId).catch(() => undefined); };
  }, [chatId, isDraft, visible]);

  async function finishDraft(id: string) {
    if (onDraftCreated) return onDraftCreated(id);
    await queryClient.invalidateQueries({ queryKey: ['chats'] });
    await navigate({ to: '/chats/$chatId', params: { chatId: id }, replace: true });
  }

  return <ChatExperience chatId={chatId} isDraft={isDraft} draftProjectId={draftProjectId}
    sourceThreadId={sourceThreadId} sourceMessageId={sourceMessageId} knowledgeMessage={knowledgeMessage} visible={visible}
    createDraft={createDraft} onDraftCreated={finishDraft} sourceMissing={sourceMissing} onResponse={onResponse}
    header={({ title, busy, isEmpty, hasChat }) => (
      <header className="topbar">
        {isDraft || !hasChat ? <strong data-testid="chat-title">{t('nav.newChat')}</strong> : (
          <TitleMenu
            key={chatId}
            title={title}
            titleLabel={t('nav.chatTitle')}
            testId="chat-title"
            onRename={async (next) => {
              await renameConversation(chatId, next);
              await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['chat', chatId] }),
                queryClient.invalidateQueries({ queryKey: ['chats'] }),
              ]);
            }}
          />
        )}
        {!isDraft && !isEmpty ? <StudyNotes key={chatId} chatId={chatId} busy={busy} /> : null}
      </header>
    )} />;
}
