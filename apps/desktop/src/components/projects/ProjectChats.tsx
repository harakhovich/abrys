import { createChat, deleteChat, updateChat, type ModelRef } from '@abrys/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { ctx, projectChats, selectProjectModel } from '../../app';
import { useSession } from '../../session';
import { ChatListRow } from '../ChatListRow';
import { MoveChatDialog } from './MoveChatDialog';
import { useMaterials } from '../../hooks/useMaterials';
import { useSendMessage } from '../../hooks/useSendMessage';
import { newChatLocation } from '../../lib/newChat';
import { projectEntries } from '../../lib/projectEntries';
import { ChatComposer } from '../chat/ChatComposer';

export function useProjectChatDraft(projectId: string) {
  const navigate = useNavigate();
  const queries = useQueryClient();
  const sending = useSendMessage();
  const [question, setQuestion] = useState('');
  const creating = useRef(false);

  const change = useMutation({
    mutationFn: (ref: ModelRef | null) => selectProjectModel(projectId, ref),
    onSuccess: async () => {
      await queries.invalidateQueries({ queryKey: ['project', projectId] });
    },
  });
  const creation = useMutation({
    mutationFn: async () => {
      const text = question.trim();
      if (!text) {
        await navigate(newChatLocation(projectId));
        return null;
      }
      const chat = await createChat(ctx, { projectId });
      if (text && chat.mainThreadId) {
        void sending.sendTo({ chatId: chat.id, threadId: chat.mainThreadId }, text);
      }
      return chat;
    },
    onSuccess: async (chat) => {
      if (!chat) return;
      await queries.invalidateQueries({ queryKey: ['chats'] });
      await navigate({ to: '/chats/$chatId', params: { chatId: chat.id } });
    },
    onSettled: () => {
      creating.current = false;
    },
  });

  return {
    question,
    setQuestion,
    startChat: () => {
      if (creating.current) return;
      creating.current = true;
      creation.mutate();
    },
    setModel: (ref: ModelRef | null) => change.mutate(ref),
    busy: creation.isPending || change.isPending,
    failed: creation.isError || change.isError,
  };
}

export function ProjectChats({ projectId, projectTitle, draft }: Readonly<{
  projectId: string;
  projectTitle: string;
  draft: ReturnType<typeof useProjectChatDraft>;
}>) {
  const { t, locale } = useSession();
  const queries = useQueryClient();
  const navigate = useNavigate();
  const chats = useQuery({ queryKey: ['chats', 'project', projectId], queryFn: () => projectChats(projectId) });
  const [moving, setMoving] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const refresh = (id: string) => Promise.all([
    queries.invalidateQueries({ queryKey: ['chats'] }),
    queries.invalidateQueries({ queryKey: ['chat', id] }),
  ]);
  const materials = useMaterials(projectId);
  const { conversations } = projectEntries(chats.data ?? [], materials.data ?? []);
  return <>
    <ChatComposer
      text={draft.question}
      onTextChange={draft.setQuestion}
      onSubmit={draft.startChat}
      onStop={() => undefined}
      sending={false}
      busy={draft.busy}
      submitTestId="project-chat"
      placeholder={t('project.newChatPlaceholder', { project: projectTitle })}
      model={{
        chatId: '',
        isDraft: true,
        draftProjectId: projectId,
        draftModel: null,
        onProjectModelChange: draft.setModel,
      }}
    />
    {draft.failed && <p className="note" role="alert">{t('error.generic')}</p>}
    <section className="project-panel">
      <div className="project-section-heading"><h2>{t('project.chats')}</h2></div>
      {error ? <p role="alert" className="note">{t('error.generic')}</p> : null}
      {!conversations.length && !materials.isPending && !chats.isPending ? <p className="project-empty">{t('project.emptyChats')}</p> : null}
      <div className="project-chat-list" data-testid="project-chat-list">
        {conversations.map((chat) => <div key={chat.id} className="project-chat-item" data-testid="project-chat-row">
          <ChatListRow chat={chat} active={false} label={t}
            onOpen={(id) => void navigate({ to: '/chats/$chatId', params: { chatId: id } })}
            onRename={(id, title) => void updateChat(ctx.db, id, { title, titleSource: 'user', now: ctx.now().toISOString() }).then(() => refresh(id)).catch(() => setError(true))}
            onMove={setMoving}
            onDelete={(id) => {
              if (window.confirm(t('nav.delete'))) void deleteChat(ctx, id).then(() => refresh(id)).catch(() => setError(true));
            }} />
          <time className="project-chat-date" dateTime={chat.lastActivityAt}>{new Date(chat.lastActivityAt).toLocaleDateString(locale)}</time>
        </div>)}
      </div>
      {moving ? <MoveChatDialog chatId={moving} onClose={() => setMoving(null)} /> : null}
    </section>
  </>;
}
