import type { SearchPhase } from '@abrys/core';
import { useSession } from '../session';

const phaseLabels = {
  searching: 'search.searching',
  searching_document: 'search.searchingDocument',
  reading_page: 'search.readingPage',
  reading_document: 'search.readingDocument',
  generating: 'search.generating',
} as const satisfies Record<SearchPhase, string>;

export function ResponsePending({ preparing = false, phase }: { preparing?: boolean; phase?: SearchPhase | null }) {
  const { t } = useSession();
  return <div className="response-pending" data-testid="response-pending" role="status" aria-live="polite" aria-atomic="true">
    <span className="response-pending-dots" aria-hidden="true"><i /><i /><i /></span>
    <span>{t(preparing ? 'message.preparing' : phase ? phaseLabels[phase] : 'message.waitingForResponse')}</span>
  </div>;
}
