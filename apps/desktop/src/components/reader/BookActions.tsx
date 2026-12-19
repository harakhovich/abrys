import { Link, useNavigate } from '@tanstack/react-router';
import { documentLocation, documentPreference, type BookId } from '../../lib/documentLocation';
import { useSession } from '../../session';
import { AppIcon } from '../AppIcon';
import { UnreadDot } from '../UnreadDot';

export function ReadBook({ projectId, materialId, title, active, unread = 0, openChat = false, onOpen }: BookId & {
  title: string;
  active?: boolean | undefined;
  unread?: number;
  openChat?: boolean;
  onOpen?: (() => void) | undefined;
}) {
  const { t } = useSession();
  const navigate = useNavigate();
  const params = { projectId, materialId };
  const location = () => documentLocation(params, openChat ? { ...documentPreference(params), view: 'chat' } : undefined);
  return (
    <Link
      className="chat-link"
      data-testid="read-book"
      title={title}
      aria-current={active ? 'page' : undefined}
      activeOptions={{ exact: true, includeSearch: false }}
      onClick={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onOpen?.();
        void navigate(location());
      }}
      {...location()}
    >
      <AppIcon name="file" size={16} />
      <span className="chat-title">{title}</span>
      <UnreadDot count={unread} label={t('unread.messages', { count: unread })} testId="book-unread" />
    </Link>
  );
}
