import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { loadMemoryOmissions } from '../../app';
import { useSession } from '../../session';
import { AppIcon } from '../AppIcon';

export function MemoryOmissions({ messageId }: { messageId: string }) {
  const { t } = useSession();
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ['memory-omissions', messageId],
    queryFn: () => loadMemoryOmissions(messageId),
    enabled: open,
    retry: false,
    staleTime: Infinity,
  });
  const omittedScopes = query.data?.scopes.filter((scope) => scope.omitted.length > 0) ?? [];

  return (
    <details
      className="message-sources memory-omissions"
      data-testid="memory-omissions"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary data-testid="memory-omissions-summary">
        <span>{t('memory.omissions')}</span>
        <AppIcon name="chevronRight" size={14} className="message-sources-chevron" />
      </summary>
      {open ? (
        query.isPending ? <p role="status">{t('memory.loading')}</p> : query.isError ? (
          <p role="alert" data-testid="memory-omissions-error">{t('error.generic')}</p>
        ) : !query.data ? <p data-testid="memory-omissions-none">{t('memory.omissionsNoData')}</p> : !omittedScopes.length ? (
          <p data-testid="memory-omissions-none">{t('memory.omissionsNone')}</p>
        ) : (
          <div className="message-sources-body">
            <p>{t('memory.omissionsIncomplete')}</p>
            {omittedScopes.map((scope) => (
              <section key={scope.scope} data-testid={`memory-omissions-${scope.scope}`}>
                <h4>{t('memory.omissionsScope', {
                  scope: t(scope.scope === 'application' ? 'memory.scopeApplication' : 'memory.scopeProject'),
                  revision: scope.revision,
                })}</h4>
                <ul>
                  {scope.omitted.map((entry) => (
                    <li key={entry.id} data-testid={`memory-omission-${scope.scope}-${entry.id}`}>
                      {t('memory.omissionsEntry', { id: entry.id, tokens: entry.tokens, reason: t('memory.omissionReason') })}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )
      ) : null}
    </details>
  );
}
