import type { SearchNotice as Notice } from '@abrys/core';
import { useSession } from '../../session';

export function SearchNotice({ notice }: { notice: Notice }) {
  const { t } = useSession();
  return <p className="muted search-notice" data-testid="search-notice" role="status">{t(`search.notice.${notice}`)}</p>;
}
