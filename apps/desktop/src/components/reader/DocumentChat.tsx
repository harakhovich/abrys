import type { Chat } from '@abrys/core';
import { reader } from '../../app';
import { useSession } from '../../session';
import { ChatExperience } from '../chat/ChatExperience';

export function DocumentChat({
  projectId, materialId, chats, selected, visible, sourceThreadId, sourceMessageId, knowledgeMessage,
  onSelectChat, onDraftCreated, onResponse,
}: {
  projectId: string;
  materialId: string;
  chats: Chat[];
  selected: Chat | undefined;
  visible: boolean;
  sourceThreadId?: string | undefined;
  sourceMessageId?: string | undefined;
  knowledgeMessage?: string | undefined;
  onSelectChat: (id: string) => void;
  onDraftCreated: (id: string) => Promise<unknown>;
  onResponse?: ((chatId: string) => void) | undefined;
}) {
  const { t } = useSession();

  return <ChatExperience key={selected?.id ?? 'book-draft'} chatId={selected?.id ?? materialId} isDraft={!selected}
    draftProjectId={projectId} createDraft={() => reader(projectId, materialId).startChat()}
    onDraftCreated={onDraftCreated} visible={visible}
    sourceThreadId={sourceThreadId} sourceMessageId={sourceMessageId} knowledgeMessage={knowledgeMessage} onResponse={onResponse}
    header={() => chats.length > 1 ? <div className="document-chat-toolbar">
      <select className="document-chat-conversations" aria-label={t('reader.conversations')} value={selected?.id ?? ''}
        onChange={(event) => onSelectChat(event.currentTarget.value)}>
        {chats.map((chat) => <option key={chat.id} value={chat.id}>
          {chat.title} · {new Date(chat.createdAt).toLocaleString()}
        </option>)}
      </select>
    </div> : null} />;
}
