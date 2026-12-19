import type { ReactNode } from 'react';
import { useMaterials } from '../../hooks/useMaterials';
import type { ChatListItem } from '../../lib/groupChats';
import { projectEntries } from '../../lib/projectEntries';
import { useSession } from '../../session';
import { useDocumentUnread } from '../../stores/documentUnread';
import { ReadBook } from '../reader/BookActions';

export function SidebarProjectRows({ projectId, chats, renderChat, activeMaterialId, onOpen }: {
  projectId: string;
  chats: ChatListItem[];
  renderChat: (chat: ChatListItem) => ReactNode;
  activeMaterialId: string | undefined;
  onOpen: () => void;
}) {
  const { t } = useSession();
  const materials = useMaterials(projectId);
  const responses = useDocumentUnread((state) => state.responses);
  const { documents, conversations } = projectEntries(chats, materials.data ?? []);
  const bookChats = documents.filter(({ chats }) => chats.length > 0);

  return <>
    {bookChats.map(({ material, chats: related }) => (
      <div key={material.id} className={`chat-row${activeMaterialId === material.id ? ' active' : ''}`} data-testid="sidebar-document">
        <ReadBook projectId={projectId} materialId={material.id} title={material.title} active={activeMaterialId === material.id}
          openChat onOpen={onOpen} unread={related.reduce((sum, chat) => sum + (chat.unreadCount ?? 0) + (responses[chat.id] ?? 0), 0)} />
      </div>
    ))}
    {conversations.map(renderChat)}
    {!materials.isPending && !bookChats.length && !conversations.length &&
      <p className="project-chats-placeholder">{t('project.emptyChats')}</p>}
  </>;
}
