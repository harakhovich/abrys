import { deleteChat, updateChat } from '@abrys/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { ctx, projectChats } from '../../app';
import { useSession } from '../../session';
import { ChatListRow } from '../ChatListRow';
import { MoveChatDialog } from './MoveChatDialog';
import { useMaterials } from '../../hooks/useMaterials';
import { projectEntries } from '../../lib/projectEntries';

export function ProjectChats({ projectId }: { projectId: string }) {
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
  return <section className="project-panel">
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
  </section>;
}
