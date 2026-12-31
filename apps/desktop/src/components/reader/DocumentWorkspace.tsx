import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { projectChats, reader } from '../../app';
import { materialStatuses, useMaterialActions } from '../../hooks/useMaterials';
import {
  documentLocation, documentPreference, saveDocumentPreference,
  type BookId, type DocumentSearch, type DocumentView,
} from '../../lib/documentLocation';
import { useSession } from '../../session';
import { useDocumentUnread } from '../../stores/documentUnread';
import { RenameTitle } from '../TitleMenu';
import { UnreadDot } from '../UnreadDot';
import { ActionMenu } from '../ActionMenu';
import { DocumentChat } from './DocumentChat';
import { ReaderPage } from './ReaderPage';

const tabs = ['document', 'chat'] as const;

export function DocumentWorkspace({ projectId, materialId, search }: BookId & { search: DocumentSearch }) {
  const { t } = useSession();
  const navigate = useNavigate();
  const router = useRouter();
  const queries = useQueryClient();
  const materials = useMaterialActions(projectId);
  const material = materials.items.find((item) => item.id === materialId);
  const chats = useQuery({ queryKey: ['chats', 'project', projectId], queryFn: () => projectChats(projectId) });
  const bookChats = (chats.data ?? []).filter((chat) => chat.sourceMaterialId === materialId);
  const params = { projectId, materialId };
  const preferred = search.chatId ?? documentPreference(params).chatId;
  const selected = bookChats.find((chat) => chat.id === preferred) ??
    bookChats.toSorted((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))[0];
  const view = !search.source && !search.discussion && search.view === 'chat' && material ? 'chat' : 'document';
  const chatVisible = view === 'chat';
  const [visited, setVisited] = useState<Partial<Record<DocumentView, boolean>>>({});
  const [renaming, setRenaming] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const unread = useDocumentUnread((state) => bookChats.reduce(
    (sum, chat) => sum + chat.unreadCount + (state.responses[chat.id] ?? 0), 0,
  ));

  useEffect(() => {
    if (!material || chats.isPending) return;
    setVisited((previous) => previous[view] ? previous : { ...previous, [view]: true });
    if (!search.source && !search.discussion) saveDocumentPreference({ projectId, materialId }, view, selected?.id);
    if (chatVisible && selected) useDocumentUnread.getState().read(selected.id);
  }, [chatVisible, chats.isPending, material, materialId, projectId, search.discussion, search.source, selected, view]);

  function switchTo(tab: DocumentView, chatId = selected?.id) {
    if (tab === 'chat') {
      void navigate(documentLocation(params, { view: 'chat', ...(chatId ? { chatId } : {}) }));
    } else {
      void navigate(documentLocation(params, {
        ...(chatId ? { chatId } : {}),
        ...(search.discussion ? { discussion: search.discussion } : {}),
      }));
    }
  }

  async function finishDraft(chatId: string) {
    await queries.invalidateQueries({ queryKey: ['chats'] });
    if (router.state.location.pathname !== `/projects/${projectId}/read/${materialId}`) return;
    await navigate({
      ...documentLocation(params),
      search: (previous) => ({ ...previous, chatId }),
      replace: true,
    });
  }

  async function deleteDocument() {
    try {
      const hasHistory = bookChats.length || (await reader(projectId, materialId).discussions()).length;
      if (hasHistory && !window.confirm(t('reader.confirm'))) return;
      setDeleted(true);
      await materials.remove(materialId);
    } catch {
      setDeleted(false);
    }
  }

  return <div className="document-workspace">
    {material && <header className="document-header">
      <div className="topbar">
        <h1 className="document-title" data-testid="file-title" title={material.title}>{material.title}</h1>
        {material.status !== 'ready' && <span className={`material-status ${material.status}`} role="status"
          data-testid="material-status">{t(materialStatuses[material.status] ?? 'material.queued')}</span>}
        <ActionMenu title={material.title} disabled={materials.busy} actions={[
          { id: 'rename', label: t('nav.rename'), run: () => setRenaming(true) },
          { id: 'reindex', label: t('project.reindex'), disabled: material.status === 'parsing' || (material.status === 'needs_ocr' && material.kind !== 'pdf'),
            run: () => materials.reindex(materialId) },
          { id: 'delete', label: t('project.deleteMaterial'), run: () => void deleteDocument() },
        ]} />
      </div>
      <div className="project-tabs" role="tablist" aria-label={material.title}>
        {tabs.map((tab) => <button key={tab} id={`book-tab-${tab}`} data-testid={`book-tab-${tab}`}
          type="button" role="tab" aria-selected={view === tab} aria-controls={`book-panel-${tab}`}
          tabIndex={view === tab ? 0 : -1} onClick={() => switchTo(tab)}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            const next = event.key === 'Home' ? 'document' : event.key === 'End' ? 'chat' :
              tab === 'chat' ? 'document' : 'chat';
            event.preventDefault();
            switchTo(next);
            document.getElementById(`book-tab-${next}`)?.focus();
          }}>
          {t(`reader.tab.${tab}`)}
          {tab === 'chat' && <UnreadDot count={unread} label={t('unread.messages', { count: unread })} testId="book-tab-unread" />}
        </button>)}
      </div>
    </header>}
    {materials.failed && <p role="alert">{t('error.generic')}</p>}
    {deleted && !material && (
      <div className="document-actions">
        <button className="btn secondary" type="button" onClick={() => void navigate({ to: '/projects/$projectId', params: { projectId } })}>{t('project.open')}</button>
        {materials.restore && <button className="btn secondary" type="button" data-testid="undo-delete" onClick={materials.restore}>{t('project.undo')}</button>}
      </div>
    )}
    <div className="document-panels">
      <div className="document-panel" role={material ? 'tabpanel' : undefined}
        id="book-panel-document" aria-labelledby={material ? 'book-tab-document' : undefined} inert={chatVisible}>
        {(!chatVisible || visited.document) && (!deleted || material ? <ReaderPage {...params} {...search} visible={!chatVisible} /> : <p role="status">{t('reader.missing')}</p>)}
      </div>
      {material && <div className="document-panel" role="tabpanel"
        id="book-panel-chat" aria-labelledby="book-tab-chat" inert={!chatVisible}>
        {chats.isError ? <p role="alert">{t('error.generic')}</p> : null}
        {(chatVisible || visited.chat) && (chats.isPending ? <p role="status">{t('project.loading')}</p> : !chats.isError && (
          <DocumentChat projectId={projectId} materialId={materialId} chats={bookChats} selected={selected}
            visible={chatVisible} sourceThreadId={search.threadId} sourceMessageId={search.messageId} knowledgeMessage={search.knowledgeMessage}
            onSelectChat={(id) => switchTo('chat', id)} onDraftCreated={finishDraft}
            onResponse={useDocumentUnread.getState().receive} />
        ))}
      </div>}
    </div>
    {renaming && material && <RenameTitle title={material.title} label={t('reader.fileTitle')}
      onRename={(title) => materials.rename(materialId, title)} onClose={() => setRenaming(false)} />}
  </div>;
}
