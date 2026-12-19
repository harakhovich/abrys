import type { WebSource } from '@abrys/core';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { sourcesForMessage } from '../../app';
import { useSession } from '../../session';
import { AppIcon } from '../AppIcon';
import { ExternalLink } from '../ExternalLink';

export function MessageSources({ messageId, webSources, showDocuments }: {
  messageId: string;
  webSources: WebSource[];
  showDocuments: boolean;
}) {
  const { t, locale } = useSession();
  const links = useQuery({
    queryKey: ['source-links', messageId],
    enabled: showDocuments,
    queryFn: () => sourcesForMessage(messageId),
  });
  const documents = showDocuments ? links.data ?? [] : [];
  const total = webSources.length + documents.length;
  if (!total) return null;

  return <details className="message-sources" data-testid="message-sources">
    <summary data-testid="sources-summary">
      <span className="message-sources-title">{t('search.sources')} {total}</span>
      <AppIcon name="chevronRight" size={14} className="message-sources-chevron" />
    </summary>
    <div className="message-sources-body">
      {webSources.length ? <section>
        <h4>{t('search.sourcesWeb')}</h4>
        <ul className="message-source-web" data-testid="web-sources">
          {webSources.map((source) => <li className="message-source-row" key={source.url}>
            <AppIcon name="search" size={14} className="message-source-kind" />
            <div className="message-source-content">
              <ExternalLink href={source.url} locale={locale}>{source.title || source.url}</ExternalLink>
              <span className="message-source-domain">{hostname(source.url)}</span>
              {source.snippet ? <p>{source.snippet}</p> : null}
            </div>
          </li>)}
        </ul>
      </section> : null}
      {documents.length ? <section data-testid="document-sources">
        <h4>{t('search.sourcesDocuments')}</h4>
        <ul className="message-source-documents">
          {documents.map((item) => <li key={item.marker}>
            {item.available ? <Link className="project-badge message-source-document" data-testid="citation" to="/projects/$projectId/read/$materialId"
              params={{ projectId: item.projectId, materialId: item.materialId }} search={{ source: messageId, marker: item.marker }}>
              <AppIcon name="file" size={14} />
              <span>[S{item.marker}] {item.title} · {item.page}</span>
            </Link> : <details className="message-source-unavailable">
              <summary><AppIcon name="file" size={14} /> [S{item.marker}] {item.title} · {item.page} · {t('reader.missing')}</summary>
              <p>{item.excerpt}</p>
            </details>}
          </li>)}
        </ul>
      </section> : null}
    </div>
  </details>;
}

function hostname(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
