import { APP_ID } from '../brand';

export type DocumentView = 'document' | 'chat';

export interface DocumentSearch {
  view?: DocumentView;
  chatId?: string;
  threadId?: string;
  messageId?: string;
  knowledgeMessage?: string;
  discussion?: string;
  source?: string;
  marker?: number;
  knowledgeVersion?: string;
  knowledgePage?: number;
  knowledgeStart?: number;
  knowledgeEnd?: number;
}

export interface BookId {
  projectId: string;
  materialId: string;
}

function preferenceKey({ projectId, materialId }: BookId) {
  return `${APP_ID}.document.${projectId}.${materialId}`;
}

export function documentPreference(book: BookId): Pick<DocumentSearch, 'view' | 'chatId'> {
  try {
    const value = JSON.parse(localStorage.getItem(preferenceKey(book)) ?? '{}');
    return {
      ...(value.view === 'chat' ? { view: 'chat' } : {}),
      ...(typeof value.chatId === 'string' ? { chatId: value.chatId } : {}),
    };
  } catch {
    return {};
  }
}

export function saveDocumentPreference(book: BookId, view: DocumentView, chatId?: string) {
  try {
    localStorage.setItem(preferenceKey(book), JSON.stringify({ view, chatId }));
  } catch {
    // Tabs still work when local storage is unavailable.
  }
}

export function documentLocation(params: BookId, search: DocumentSearch = documentPreference(params)) {
  return { to: '/projects/$projectId/read/$materialId' as const, params, search };
}
