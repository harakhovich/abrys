import { deleteMessage, type Message } from '@abrys/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ctx } from '../../app';
import { useSession } from '../../session';
import { AppIcon } from '../AppIcon';
import { MarkdownRenderer } from '../Markdown';
import { Button } from '../ui/button';
import { IconButton } from '../ui/IconButton';
import type { ThreadTarget } from '../ThreadPanel';

export function BranchMerge({ message, busy, onOpen }: { message: Message; busy: boolean; onOpen: (target: ThreadTarget) => void }) {
  const { t, locale } = useSession();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const sourceId = message.metadata.sourceThreadId;
  const anchorId = message.metadata.anchorMessageId;
  async function remove() {
    if (pending) return;
    setPending(true); setError(false);
    try { await deleteMessage(ctx, message.id); await queryClient.invalidateQueries({ queryKey: ['messages'] }); }
    catch { setError(true); }
    finally { setPending(false); }
  }
  return <details className="branch-merge" data-testid="branch-merge" data-message-id={message.id}>
    <summary><AppIcon name="thread" size={15} /><span>{t('thread.mergedSummary')}</span><AppIcon className="merge-chevron" name="chevronRight" size={12} /></summary>
    <div className="branch-merge-body">
      <MarkdownRenderer text={message.content} locale={locale} failed={t('render.failed')} diagramLater={t('render.diagramLater')} />
      <div className="branch-merge-actions">
        {typeof sourceId === 'string' && typeof anchorId === 'string' ? <Button variant="ghost" size="action" onClick={() => onOpen({ threadId: sourceId, messageId: anchorId })}>{t('thread.openSource')}</Button> : null}
        <IconButton icon="trash" label={t('thread.removeMerge')} disabled={busy || pending} data-testid="remove-merge" onClick={() => void remove()} />
      </div>
      {error ? <p role="alert" className="note">{t('error.generic')}</p> : null}
    </div>
  </details>;
}
