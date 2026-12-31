import { useQuery } from '@tanstack/react-query';
import type { KnowledgeSpan } from '@abrys/core';
import { knowledgeFor } from '../../app';
import { useKnowledgeFeatures } from '../../hooks/useKnowledgeFeatures';
import { useSession } from '../../session';

type Props = Readonly<{ projectId: string; chatId: string; threadId: string; messageId: string; locator: string }>;

function readLocator(locator: string): { version: string; span?: KnowledgeSpan } | null {
  const [version, startText, endText, extra] = locator.split('/');
  if (!version || extra !== undefined) return null;
  if (startText === undefined && endText === undefined) return { version };
  if (!startText || !endText) return null;
  const start = Number(startText);
  const end = Number(endText);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) return null;
  return { version, span: { start, end } };
}

export function KnowledgeMessageExcerpt({ projectId, chatId, threadId, messageId, locator }: Props) {
  const { t } = useSession();
  const { data } = useKnowledgeFeatures();
  const enabled = Boolean(data?.map || data?.notes);
  const source = useQuery({
    enabled,
    queryKey: ['knowledge', projectId, 'message', chatId, threadId, messageId, locator],
    queryFn: ({ signal }) => {
      const parsed = readLocator(locator);
      if (!parsed) return null;
      return knowledgeFor(projectId).source({ ...parsed, kind: 'message', chatId, threadId, messageId }, signal);
    },
  });
  if (!enabled) return null;
  if (source.isPending) return <p className="banner" role="status">{t('project.loading')}</p>;
  if (source.data?.status !== 'available') return <p className="banner" role="status">{t('reader.missing')}</p>;
  return <blockquote className="banner" data-testid="knowledge-chat-source">{source.data.text}</blockquote>;
}
