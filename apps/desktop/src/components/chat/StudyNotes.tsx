import { exportConversationDocumentPdf, generateConversationDocument, getConversationDocument, listChatStudyNotes, listConversationDocumentParts, type DocumentGenerationError } from '@abrys/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ctx } from '../../app';
import { nativeDocumentWindows, openDocumentArtifact, showArtifactMenu } from '../../platform/documentWindow';
import { renderDocumentPdf } from '../../platform/documentPdf';
import { useSession } from '../../session';
import { Button } from '../ui/button';
import { Modal } from '../ui/Modal';

export function StudyNotes({ chatId, busy }: { chatId: string; busy: boolean }) {
  const { t } = useSession();
  const queries = useQueryClient();
  const documents = useQuery({ queryKey: ['conversation-documents', chatId], queryFn: async () => ({
    state: await getConversationDocument(ctx, chatId), parts: await listConversationDocumentParts(ctx, chatId), legacy: await listChatStudyNotes(ctx, chatId),
  }) });
  const [setup, setSetup] = useState(false);
  const [title, setTitle] = useState('');
  const [purpose, setPurpose] = useState('');
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState<{ stage: string; message: string } | null>(null);
  const menu = useRef<Awaited<ReturnType<typeof showArtifactMenu>> | null>(null);
  useEffect(() => () => { void menu.current?.close(); }, []);
  const entries = (documents.data?.parts ?? []).flatMap((part) => part.artifacts.map((artifact) => ({ id: artifact.id,
    title: `${part.title} · ${artifact.format === 'pdf' ? 'PDF' : 'Markdown'}${part.status === 'outdated' ? ` · ${t('document.outdated')}` : ''}` })));
  const materials = new Set(documents.data?.parts.map((part) => part.materialId));
  entries.push(...(documents.data?.legacy ?? []).filter((note) => !materials.has(note.id)).map((note) => ({ id: `legacy-${note.id}`, title: `${note.title} · Markdown` })));
  function failure(error: unknown) {
    const detail = error as Partial<DocumentGenerationError>;
    setError({ stage: detail.stage ?? 'source', message: error instanceof Error ? error.message : String(error) });
  }
  async function generate() {
    if (pending || busy) return;
    setPending(true); setError(null); setSetup(false);
    try {
      const result = await generateConversationDocument(ctx, { chatId, title: title.trim() || t('studyNote.defaultTitle'), purpose: purpose.trim() || undefined,
        onProgress: (value) => setProgress(`${t(`document.stage.${value.stage}`)} ${value.batch}/${value.total}`) });
      setProgress(result.created ? t('document.stage.pdf') : t('document.noNew'));
      await queries.invalidateQueries({ queryKey: ['conversation-documents', chatId] });
      const created = result.created ? result.parts.filter((part) => part.status === 'active').slice(-result.created) : [];
      for (const part of created) {
        for (const artifact of part.artifacts) {
          if (artifact.format === 'pdf' && !artifact.storageRef) await exportConversationDocumentPdf(ctx, artifact.id, renderDocumentPdf);
        }
      }
      if (result.created) setProgress(t('document.ready'));
      await Promise.all([queries.invalidateQueries({ queryKey: ['conversation-documents', chatId] }), queries.invalidateQueries({ queryKey: ['materials'] })]);
    } catch (error) { failure(error); }
    finally { setPending(false); }
  }
  const open = (id: string) => { void openDocumentArtifact(id, entries.find((entry) => entry.id === id)?.title ?? '').catch(failure); };
  return <div className="document-actions" data-testid="study-notes">
    <Button variant="ghost" size="action" disabled={busy || pending || documents.isPending} data-testid="create-document" onClick={() => documents.data?.state ? void generate() : setSetup(true)}>
      {t(documents.data?.state?.rebuild ? 'document.rebuild' : documents.data?.state ? 'document.continue' : 'document.create')}
    </Button>
    {entries.length ? nativeDocumentWindows ? <Button variant="ghost" size="action" onClick={(event) => {
      const rect = event.currentTarget.getBoundingClientRect();
      void (async () => {
        await menu.current?.close();
        menu.current = await showArtifactMenu(entries.map((entry) => ({ text: entry.title, action: () => open(entry.id) })), { x: rect.left, y: rect.bottom });
      })().catch(failure);
    }}>{t('document.artifacts')}</Button> : <select aria-label={t('document.artifacts')} data-testid="document-artifacts" value="" onChange={(event) => open(event.target.value)}>
      <option value="" disabled>{t('document.artifacts')}</option>{entries.map((entry) => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
    </select> : null}
    {progress ? <span className="document-progress" role="status">{progress}</span> : null}
    {error || documents.isError ? <p role="alert" className="document-error">{error ? `${t('document.error', { stage: t(`document.stage.${error.stage}`) })} ${error.message}` : t('error.generic')}</p> : null}
    {setup ? <Modal title={t('document.create')} onClose={() => setSetup(false)}>
      <form className="document-setup" onSubmit={(event) => { event.preventDefault(); void generate(); }}>
        <label>{t('studyNote.title')}<input value={title} placeholder={t('studyNote.defaultTitle')} onChange={(event) => setTitle(event.target.value)} /></label>
        <label>{t('document.purpose')}<textarea value={purpose} onChange={(event) => setPurpose(event.target.value)} /></label>
        <p className="muted">{t('document.allSources')}</p>
        <Button type="submit" disabled={pending} data-testid="create-study-note">{t('document.create')}</Button>
      </form>
    </Modal> : null}
  </div>;
}
