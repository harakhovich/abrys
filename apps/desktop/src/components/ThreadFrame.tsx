import type { ComponentProps, ReactNode, RefObject } from 'react';
import { useSession } from '../session';
import { ChatConversation } from './chat/ChatConversation';
import { ThreadActionsMenu } from './ThreadActionsMenu';
import { IconButton } from './ui/IconButton';

interface FrameProps {
  panel?: RefObject<HTMLElement | null>;
  breadcrumbs: readonly string[];
  preview?: ReactNode;
  onBack?: () => void;
  onNew?: () => void;
  onDelete?: () => void;
  deleteDisabled?: boolean;
  deleteFailed?: boolean;
  onClose: () => void;
}

type ConversationProps = ComponentProps<typeof ChatConversation>;
type FrameContent =
  | {
      conversation: Omit<ConversationProps, 'composer'> & { composer: Omit<ConversationProps['composer'], 'scope'> };
      children?: never;
    }
  | { children: ReactNode; conversation?: never };

export function ThreadFrame({
  panel,
  breadcrumbs,
  preview,
  onBack,
  onNew,
  onDelete,
  deleteDisabled,
  deleteFailed,
  onClose,
  conversation,
  children,
}: FrameProps & FrameContent) {
  const { t } = useSession();
  return (
    <aside ref={panel} className="thread-panel chat" data-testid="thread-panel">
      <header className="topbar">
        {onBack && (
          <IconButton
            icon="back"
            iconSize={16}
            size="icon"
            label={t('thread.back')}
            data-testid="thread-back"
            onClick={onBack}
          />
        )}
        <div className="crumbs" data-testid="breadcrumbs">
          {breadcrumbs.map((label, index) => (
            <span className="crumb-label" key={index} title={label}>
              {label}
            </span>
          ))}
        </div>
        <div className="topbar-actions">
          {onNew && (
            <IconButton
              icon="plus"
              iconSize={16}
              size="icon"
              label={t('thread.new')}
              data-testid="new-thread"
              onClick={onNew}
            />
          )}
          {onDelete && (
            <ThreadActionsMenu testId="thread-actions" disabled={deleteDisabled ?? false} onDelete={onDelete} />
          )}
          <IconButton
            icon="close"
            iconSize={16}
            size="icon"
            label={t('a11y.close')}
            data-testid="thread-close"
            onClick={onClose}
          />
        </div>
      </header>
      {deleteFailed && (
        <p role="alert" className="note thread-delete-error">
          {t('error.generic')}
        </p>
      )}
      {preview && (
        <div data-testid="thread-anchor" className="thread-anchor-preview">
          {preview}
        </div>
      )}
      {conversation ? (
        <ChatConversation {...conversation} composer={{ ...conversation.composer, scope: 'thread' }} />
      ) : (
        children
      )}
    </aside>
  );
}
