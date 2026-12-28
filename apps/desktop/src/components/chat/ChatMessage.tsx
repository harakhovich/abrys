import { deleteMessage, activateVersion, messageVersions, webSources, SEARCH_LIMITS, type SearchPhase, type SearchNotice as Notice, type WebSource, type Message } from '@abrys/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ctx } from '../../app';
import { useMessageBranching } from '../../hooks/useMessageBranching';
import type { MessageFragment } from '../../lib/messageSelection';
import { useSession } from '../../session';
import { MarkdownRenderer } from '../Markdown';
import { AppIcon } from '../AppIcon';
import { Button } from '../ui/button';
import { IconButton } from '../ui/IconButton';
import { MessageActionsMenu } from '../MessageActionsMenu';
import { ResponsePending } from '../ResponsePending';
import { SearchNotice } from './SearchNotice';
import { MessageSources } from './MessageSources';
import { MemoryOmissions } from './MemoryOmissions';
import { errorKey } from './chatErrors';

export function ChatMessage({
  message,
  scope = 'main',
  allowBranching = true,
  busy,
  waiting,
  searchPhase,
  searchNotice,
  liveSources,
  count,
  summary,
  liveText,
  onOpen,
  onNew,
  onRegenerate,
  onEdit,
}: {
  message: Message;
  scope?: 'main' | 'thread';
  allowBranching?: boolean;
  busy: boolean;
  waiting: boolean;
  searchPhase?: SearchPhase | null;
  searchNotice?: Notice | null;
  liveSources?: WebSource[] | null;
  count?: { n: number; unread: number };
  summary: string | null;
  liveText: string | null;
  onOpen: (id: string, preview: string) => void;
  onNew: (fragment?: MessageFragment) => void;
  onRegenerate: (id: string) => Promise<void>;
  onEdit: (id: string, text: string) => Promise<void>;
}) {
  const { t, locale } = useSession();
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState(false);
  function change(action: Promise<void>) {
    setActionError(false);
    void action.then(() => queryClient.invalidateQueries({ queryKey: ['messages'] })).catch(() => setActionError(true));
  }
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const versions = useQuery({
    queryKey: ['versions', message.id],
    enabled: message.role === 'assistant',
    queryFn: () => messageVersions(ctx, message.id),
  });
  const shown = liveText ?? message.content;
  const sources = liveSources?.length ? liveSources : webSources(message.metadata.webSources, SEARCH_LIMITS.results * SEARCH_LIMITS.callsPerTurn);
  const notices = Array.isArray(message.metadata.searchNotices) ? message.metadata.searchNotices.filter((n): n is Notice => typeof n === 'string' && ['unsupported', 'book_tools_unavailable', 'budget', 'invalid_call', 'auth', 'rate_limit', 'network', 'timeout', 'server', 'invalid_response', 'empty'].includes(n)) : [];
  const notice = searchNotice ?? notices.at(-1);
  const branching = useMessageBranching(shown, allowBranching && !editing && liveText === null, onNew, {
    onDelete: () => change(deleteMessage(ctx, message.id)), disabled: busy,
  });
  const siblings = versions.data ?? [];
  const index = Math.max(0, siblings.findIndex((item) => item.isActiveVersion));

  return (
    <article
      {...branching.messageProps}
      className={`msg ${message.role}`}
      data-message-id={message.id}
      aria-label={message.role === 'user' ? t('message.you') : t('message.tutor')}
      data-testid={scope === 'thread' ? 'thread-message' : message.role === 'assistant' ? 'assistant-message' : 'user-message'}
    >
      {editing ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void onEdit(message.id, draft).then(() => setEditing(false));
          }}
        >
          <textarea data-testid="edit-composer" value={draft} onChange={(event) => setDraft(event.target.value)} />
          <Button type="submit" data-testid="edit-save" disabled={busy}>
            {t('message.saveEdit')}
          </Button>
        </form>
      ) : waiting ? <ResponsePending phase={searchPhase} /> : (
        <MarkdownRenderer locale={locale} streaming={liveText !== null} text={shown} sourceUrls={sources.length ? sources.map((s) => s.url) : undefined} failed={t('render.failed')} diagramLater={t('render.diagramLater')} />
      )}
      {!waiting && searchPhase ? <ResponsePending phase={searchPhase} /> : null}
      {notice ? <SearchNotice notice={notice} /> : null}
      {message.role === 'assistant' ? <MessageSources messageId={message.id} webSources={sources}
        showDocuments={liveText === null && /\[S\d+\]/.test(shown)} /> : null}
      {message.role === 'assistant' && liveText === null && message.metadata.memoryOmitted === true
        ? <MemoryOmissions messageId={message.id} /> : null}
      {message.status === 'stopped' ? (
        <p className="muted" data-testid="stopped">
          {t('message.stopped')}
        </p>
      ) : null}
      {message.status === 'error' ? (
        <p className="note" data-testid="message-error">
          {t(errorKey(message.error ?? ''))}
        </p>
      ) : null}
      {message.excludedFromContext ? <p className="muted context-excluded" data-testid="excluded-message">{t('message.excluded')}</p> : null}
      {actionError ? <p role="alert" className="note">{t('error.generic')}</p> : null}
      <header style={liveText !== null ? { display: 'none' } : undefined}>
        <div className="actions">
          {allowBranching && (count?.n ?? 0) > 0 ? (
            <Button variant="ghost" size="action" className={`thread-count ${count && count.unread > 0 ? 'has-unread' : ''}`} data-testid="thread-count" aria-label={`${t('message.threads')}: ${count?.n}`} onClick={() => onOpen(message.id, shown)}>
              <AppIcon name="thread" size={16} /> {count?.n}
              {summary ? (
                <span className="thread-summary" data-testid="thread-summary">
                  {summary}
                </span>
              ) : null}
            </Button>
          ) : null}
          {message.role === 'user' ? (
            <IconButton icon="edit" label={t('message.edit')} data-testid="edit-message" disabled={busy} onClick={() => setEditing(true)} />
          ) : null}
          <IconButton icon="copy" label={t('message.copy')} data-testid="copy-message" onClick={() => void navigator.clipboard.writeText(shown)} />
          {message.role === 'assistant' ? (
            <IconButton icon="refresh" label={t('message.regenerate')} data-testid="regenerate" disabled={busy} onClick={() => void onRegenerate(message.id)} />
          ) : null}
          <MessageActionsMenu {...branching.menuProps} />
          {siblings.length > 1 ? (
            <span data-testid="version-label">
              <Button
                variant="ghost" size="action"
                disabled={busy}
                onClick={() => {
                  const prev = siblings[index - 1];
                  if (prev) void activateVersion(ctx, prev.id).then(() => queryClient.invalidateQueries({ queryKey: ['messages'] }));
                }}
              >
                ‹
              </Button>
              {t('message.version', { n: index + 1, m: siblings.length })}
              <Button
                variant="ghost" size="action"
                disabled={busy}
                onClick={() => {
                  const next = siblings[index + 1];
                  if (next) void activateVersion(ctx, next.id).then(() => queryClient.invalidateQueries({ queryKey: ['messages'] }));
                }}
              >
                ›
              </Button>
            </span>
          ) : null}
        </div>
      </header>
    </article>
  );
}
