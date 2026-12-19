import { useSession } from '../session';
import { ThreadActionsMenu } from './ThreadActionsMenu';
import { ThreadFrame } from './ThreadFrame';

export function ThreadList({
  items,
  count,
  pending,
  failed,
  onNew,
  preview,
  onOpen,
  onClose,
}: {
  items: readonly {
    id: string;
    title: string;
    detail?: string;
    badge?: React.ReactNode;
    meta?: React.ReactNode;
    onDelete?: () => void;
    deleteDisabled?: boolean;
  }[];
  preview?: React.ReactNode;
  count?: number;
  pending?: boolean;
  failed?: boolean;
  onNew?: () => void;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useSession();
  return (
    <ThreadFrame
      breadcrumbs={count === undefined ? [t('thread.all')] : [t('thread.all'), String(count)]}
      {...(onNew ? { onNew } : {})}
      preview={preview}
      onClose={onClose}
    >
      <div className="thread-list" data-testid="thread-list">
        {pending && (
          <p role="status" className="muted">
            {t('project.loading')}
          </p>
        )}
        {failed && (
          <p role="alert" className="note">
            {t('error.generic')}
          </p>
        )}
        {!items.length ? (
          !pending && !failed && <p className="muted">{t('thread.empty')}</p>
        ) : (
          <ul>
            {items.map((item) => (
              <li key={item.id} className="thread-list-item" data-testid="thread-item">
                <button
                  type="button"
                  className="thread-list-open"
                  data-testid="thread-open"
                  onClick={() => onOpen(item.id)}
                >
                  <span className="thread-list-heading">
                    <span className="thread-list-title">{item.title}</span>
                    {item.badge}
                  </span>
                  {item.detail && <span className="thread-list-summary">{item.detail}</span>}
                  {item.meta && <span className="thread-list-meta">{item.meta}</span>}
                </button>
                {item.onDelete && (
                  <div className="thread-list-actions">
                    <ThreadActionsMenu
                      testId="thread-item-actions"
                      onDelete={item.onDelete}
                      disabled={item.deleteDisabled ?? false}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </ThreadFrame>
  );
}
