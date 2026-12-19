import { deleteConversationDocumentPart, exportConversationDocumentPdf, getConversationArtifact, getStandaloneChatStudyNote, isDocumentSourceAvailable, listConversationDocumentParts } from '@abrys/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { ctx } from '../app';
import { renderDocumentPdf } from '../platform/documentPdf';
import { listenForDocumentArtifact, openDocumentSource } from '../platform/documentWindow';
import { useSession } from '../session';
import { MarkdownRenderer } from './Markdown';
import { Button } from './ui/button';

export function DocumentViewer({ artifactId }: { artifactId: string }) {
  const { t, locale } = useSession();
  const queries = useQueryClient();
  const navigate = useNavigate();
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const subscription = listenForDocumentArtifact((id) => {
      void navigate({ to: '/artifacts/$artifactId', params: { artifactId: id } });
    }).catch(() => undefined);
    return () => { void subscription.then((unlisten) => unlisten?.()); };
  }, [navigate]);
  const document = useQuery({ queryKey: ['artifact', artifactId], queryFn: async () => {
    if (artifactId.startsWith('legacy-')) {
      const note = await getStandaloneChatStudyNote(ctx, artifactId.slice(7));
      return note ? { legacy: note, result: null, parts: [] } : null;
    }
    const result = await getConversationArtifact(ctx, artifactId);
    return result ? { legacy: null, result, parts: await listConversationDocumentParts(ctx, result.part.chatId) } : null;
  } });
  const artifact = document.data?.result?.artifact;
  useEffect(() => {
    let active = true;
    let url: string | null = null;
    setPdfUrl(null);
    if (artifact?.format === 'pdf' && artifact.storageRef) {
      void ctx.files.read(artifact.storageRef).then((bytes) => {
        if (!active) return;
        if (!bytes) { setError(t('document.pdfMissing')); return; }
        url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
        setPdfUrl(url);
      }).catch(() => { if (active) setError(t('document.pdfMissing')); });
    }
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [artifact?.format, artifact?.storageRef, t]);
  const body = document.data?.result?.part.body ?? document.data?.legacy?.body;
  const title = document.data?.result?.part.title ?? document.data?.legacy?.title;
  const source = document.data?.result?.part ?? document.data?.legacy;
  async function exportPdf() {
    setPending(true); setError('');
    try { await exportConversationDocumentPdf(ctx, artifactId, renderDocumentPdf); await document.refetch(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setPending(false); }
  }
  return <main className="document-viewer" data-testid="document-viewer" onClick={(event) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
    if (!link) return;
    const url = new URL(link.href, window.location.origin);
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/chats/')) return;
    event.preventDefault();
    const chatId = decodeURIComponent(url.pathname.slice('/chats/'.length));
    void (async () => {
      const available = await isDocumentSourceAvailable(ctx, chatId, url.searchParams.get('threadId') ?? '', url.searchParams.get('messageId') ?? '');
      if (!available) { setError(t('document.sourceMissing')); return; }
      await openDocumentSource(`${url.pathname}${url.search}`);
    })().catch(() => setError(t('document.sourceMissing')));
  }}>
    <header className="document-viewer-header"><h1>{title ?? t('document.artifacts')}</h1>
      {document.data?.result ? <>
        <p>{t('document.part', { number: document.data.result.part.partNumber })}</p>
        <label>{t('document.artifacts')}<select data-testid="viewer-artifacts" value={artifactId} onChange={(event) => {
          void navigate({ to: '/artifacts/$artifactId', params: { artifactId: event.target.value } });
        }}>
          {document.data.parts.flatMap((part) => part.artifacts.map((item) => <option key={item.id} value={item.id}>{part.title} · {item.format === 'pdf' ? 'PDF' : 'Markdown'}</option>))}
        </select></label>
        <Button variant="ghost" disabled={pending} onClick={() => {
          if (!window.confirm(t('document.deleteConfirm'))) return;
          setPending(true);
          void deleteConversationDocumentPart(ctx, document.data!.result!.part.id).then(async () => {
            await queries.invalidateQueries({ queryKey: ['artifact'] });
            await queries.invalidateQueries({ queryKey: ['conversation-documents'] });
          }).catch(() => setError(t('error.generic'))).finally(() => setPending(false));
        }}>{t('document.delete')}</Button>
      </> : null}
    </header>
    {document.isPending ? <p role="status">{t('document.loading')}</p> : null}
    {document.isError || (!document.isPending && !document.data) ? <p role="alert">{t('document.unavailable')}</p> : null}
    {document.data?.result?.part.status === 'outdated' ? <p className="banner">{t('document.outdated')}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
    {artifact?.format === 'pdf' ? <>
      {artifact.error ? <p role="alert">{t('document.pdfError')} {artifact.error}</p> : null}
      {!pdfUrl || error ? <Button disabled={pending} onClick={() => void exportPdf()}>{t('document.retryPdf')}</Button> : null}
      {pdfUrl ? <><a href={pdfUrl} download={`${title}.pdf`}>{t('document.downloadPdf')}</a><iframe className="document-pdf" title={title} src={pdfUrl} data-testid="document-pdf" /></> : null}
    </> : body ? <MarkdownRenderer text={body} locale={locale} failed={t('render.failed')} diagramLater={t('render.diagramLater')} /> : null}
    {source ? <Button variant="ghost" onClick={() => void openDocumentSource(`/chats/${encodeURIComponent(source.chatId)}`).catch(() => setError(t('error.generic')))}>{t('document.openChat')}</Button> : null}
  </main>;
}
