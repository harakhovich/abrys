import { documentLocation, type DocumentSearch } from './documentLocation';
import type { KnowledgeSourceLocator } from '../components/knowledge/knowledgeMapSources';

/**
 * Existing route locations for knowledge sources.
 *
 * A message opens the chat route with its thread and
 * message. The chat route opens the thread panel when
 * the thread is not the main thread and scrolls to the
 * message when it is. A passage opens the existing
 * material reader for its project and material.
 *
 * No new route is added. A message span stays in the
 * open request. The chat route has no span parameter.
 * A passage page and span stay in the open request.
 * The reader route has no page parameter for a source
 * reference.
 */
export type KnowledgeSourceLocation =
  | Readonly<{
      kind: 'message';
      to: '/chats/$chatId';
      params: Readonly<{ chatId: string }>;
      search: Readonly<{ threadId: string; messageId: string }>;
    }>
  | Readonly<{
      kind: 'passage';
      to: '/projects/$projectId/read/$materialId';
      params: Readonly<{ projectId: string; materialId: string }>;
      search: DocumentSearch;
    }>;

export function knowledgeSourceLocation(
  projectId: string,
  locator: KnowledgeSourceLocator,
): KnowledgeSourceLocation {
  if (locator.kind === 'message') {
    return {
      kind: 'message',
      to: '/chats/$chatId',
      params: { chatId: locator.chatId },
      search: { threadId: locator.threadId, messageId: locator.messageId },
    };
  }
  const location = documentLocation({ projectId, materialId: locator.materialId }, locator.kind === 'document-message'
    ? { view: 'document', discussion: locator.threadId, messageId: locator.messageId } : {});
  return {
    kind: 'passage',
    to: location.to,
    params: { projectId, materialId: locator.materialId },
    search: location.search,
  };
}
