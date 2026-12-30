import type { KnowledgeNote, KnowledgeScope, KnowledgeSourceRef } from '@abrys/core';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useSession } from '../../session';
import { MarkdownRenderer } from '../Markdown';
import { Button } from '../ui/button';
import {
  structuralKnowledgeSourceResolution,
  type KnowledgeSourceResolution,
} from './knowledgeMapSources';
import {
  createKnowledgeNotesReturnState,
  isKnowledgeNotesSectionStale,
  knowledgeNotesActiveSectionId,
  knowledgeNotesSourceOpenRequest,
  parseKnowledgeNotesAnchor,
  resolveKnowledgeNotesSource,
  restoreKnowledgeNotesReturnState,
  type KnowledgeErrorCode,
  type KnowledgeNoteStatus,
  type KnowledgeNotesReturnState,
  type KnowledgeNotesSourceOpenRequest,
} from './knowledgeNotesView';
import {
  saveKnowledgeNotesReturnState,
  takeKnowledgeNotesReturnState,
} from './knowledgeNotesViewState';
import './knowledgeNotes.css';

export type { KnowledgeNotesSourceOpenRequest } from './knowledgeNotesView';

export type KnowledgeNotesProps = Readonly<{
  projectId: string;
  scope: KnowledgeScope;
  note: KnowledgeNote | null;
  freshness: KnowledgeNoteStatus;
  staleSectionIds?: readonly string[];
  scopeTitle?: string | null;
  refreshing?: boolean;
  refreshErrorCode?: KnowledgeErrorCode | null;
  onRefresh?: () => void;
  hideRefreshAction?: boolean;
  resolveSource?: (ref: KnowledgeSourceRef) => KnowledgeSourceResolution;
  onOpenSource?: (request: KnowledgeNotesSourceOpenRequest) => void;
  onSelectSection?: (sectionId: string | null) => void;
}>;

type PendingRestore = Readonly<{ sectionId: string | null; scrollOffset: number }>;

export function KnowledgeNotes({
  projectId,
  scope,
  note,
  freshness,
  staleSectionIds = [],
  scopeTitle = null,
  refreshing = false,
  refreshErrorCode = null,
  onRefresh,
  hideRefreshAction = false,
  resolveSource,
  onOpenSource,
  onSelectSection,
}: KnowledgeNotesProps) {
  const { t, locale } = useSession();
  const [initialReturn] = useState<KnowledgeNotesReturnState | null>(() => {
    const taken = takeKnowledgeNotesReturnState(projectId, scope);
    return taken ? restoreKnowledgeNotesReturnState(projectId, scope, note, taken) : null;
  });
  const [activeSectionId, setActiveSectionId] = useState<string | null>(
    () => initialReturn?.sectionId ?? knowledgeNotesActiveSectionId(note, null),
  );
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(() =>
    initialReturn ? { sectionId: initialReturn.sectionId, scrollOffset: initialReturn.scrollOffset } : null,
  );
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef(new Map<string, HTMLElement>());

  const activeId = knowledgeNotesActiveSectionId(note, activeSectionId);

  useEffect(() => {
    if (!pendingRestore) return;
    const scroller = scrollerRef.current;
    const element = pendingRestore.sectionId ? sectionRefs.current.get(pendingRestore.sectionId) : undefined;
    if (element) element.focus();
    if (scroller) scroller.scrollTop = pendingRestore.scrollOffset;
    setPendingRestore(null);
  }, [pendingRestore]);

  function scrollToSection(sectionId: string) {
    const element = sectionRefs.current.get(sectionId);
    if (!element) return;
    const scroller = scrollerRef.current;
    setActiveSectionId(sectionId);
    onSelectSection?.(sectionId);
    const scrollTo = (): void => {
      if (!scroller) return;
      const relativeTop = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      scroller.scrollTop = Math.max(0, relativeTop - 16);
    };
    scrollTo();
    element.focus();
    scrollTo();
  }

  function handleAnchorClick(event: MouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof HTMLElement)) return;
    const anchor = event.target.closest('a[href]');
    if (!(anchor instanceof HTMLElement)) return;
    const parsed = parseKnowledgeNotesAnchor(anchor.getAttribute('href'));
    if (!parsed || !note) return;
    event.preventDefault();
    if (parsed.kind === 'section') {
      scrollToSection(parsed.sectionId);
      return;
    }
    const containing = anchor.closest('[data-knowledge-section-id]');
    if (!(containing instanceof HTMLElement)) return;
    const sectionId = containing.getAttribute('data-knowledge-section-id');
    if (!sectionId) return;
    const ref = resolveKnowledgeNotesSource(note, sectionId, parsed.key);
    if (!ref) return;
    const resolution = resolveSource ? resolveSource(ref) : structuralKnowledgeSourceResolution(ref);
    if (resolution.status !== 'available') return;
    const returnState = createKnowledgeNotesReturnState({
      projectId,
      scope,
      sectionId,
      scrollOffset: scrollerRef.current?.scrollTop ?? 0,
    });
    const request = knowledgeNotesSourceOpenRequest(projectId, ref, returnState);
    if (!request || !onOpenSource) return;
    saveKnowledgeNotesReturnState(projectId, scope, returnState);
    onOpenSource(request);
  }

  const freshnessText =
    freshness === 'fresh'
      ? t('knowledgeNotes.fresh')
      : freshness === 'stale' && staleSectionIds.length === 1
        ? t('knowledgeNotes.staleOne')
        : freshness === 'stale' && staleSectionIds.length > 1
          ? t('knowledgeNotes.staleSections', { count: staleSectionIds.length })
          : freshness === 'stale'
            ? t('knowledgeNotes.stale')
            : t('knowledgeNotes.missing');

  return (
    <section className="knowledge-notes" data-testid="knowledge-notes" aria-label={t('knowledgeNotes.title')}>
      <div className="knowledge-notes-header">
        <h2>{scope.kind === 'project' ? t('knowledgeNotes.projectTitle') : t('knowledgeNotes.cardTitle', { title: scopeTitle ?? scope.cardId })}</h2>
        <p className="knowledge-notes-status" data-testid="knowledge-notes-freshness" data-freshness={freshness}>
          {freshnessText}
        </p>
        {note ? (
          <p className="knowledge-notes-meta">
            {t('knowledgeNotes.generatedAt', { date: note.generatedAt })} · {t('knowledgeNotes.revision', { revision: note.revision })}
          </p>
        ) : null}
        {!hideRefreshAction && <Button variant="secondary" data-testid="knowledge-notes-refresh" disabled={refreshing} onClick={() => onRefresh?.()}>
          {t('knowledgeNotes.refresh')}
        </Button>}
      </div>
      {refreshing ? (
        <p role="status" className="knowledge-notes-status" data-testid="knowledge-notes-refreshing">
          {t('knowledgeNotes.refreshing')}
        </p>
      ) : null}
      {refreshErrorCode ? (
        <p role="alert" className="knowledge-notes-error" data-testid="knowledge-notes-refresh-error">
          {t(`knowledgeNotes.refreshError.${refreshErrorCode}`)}
        </p>
      ) : null}
      {!note ? (
        <p className="knowledge-notes-empty" data-testid="knowledge-notes-empty">
          {t('knowledgeNotes.missing')}
        </p>
      ) : (
        <div className="knowledge-notes-layout">
          <nav className="knowledge-notes-outline" aria-label={t('knowledgeNotes.outline')} data-testid="knowledge-notes-outline">
            <h3>{t('knowledgeNotes.outline')}</h3>
            <ul>
              {note.sections.map((section) => (
                <li key={section.id}>
                  <button
                    type="button"
                    className="knowledge-notes-outline-item"
                    data-testid={`knowledge-notes-outline-${section.id}`}
                    data-active={activeId === section.id}
                    aria-current={activeId === section.id ? 'true' : undefined}
                    onClick={() => scrollToSection(section.id)}
                  >
                    {section.title}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <div
            ref={scrollerRef}
            className="knowledge-notes-reading"
            data-testid="knowledge-notes-reading"
            aria-label={t('knowledgeNotes.reading')}
            tabIndex={0}
            onClick={handleAnchorClick}
          >
            {note.sections.map((section) => {
              const stale = isKnowledgeNotesSectionStale(staleSectionIds, section.id);
              return (
                <section
                  key={section.id}
                  id={`section-${section.id}`}
                  className="knowledge-notes-section"
                  data-knowledge-section-id={section.id}
                  data-testid={`knowledge-notes-section-${section.id}`}
                  data-stale={stale}
                  tabIndex={-1}
                  aria-label={section.title}
                  ref={(element) => {
                    if (element) sectionRefs.current.set(section.id, element);
                    else sectionRefs.current.delete(section.id);
                  }}
                >
                  <h3>{section.title}</h3>
                  {stale ? (
                    <p className="knowledge-notes-stale" data-testid={`knowledge-notes-section-stale-${section.id}`}>
                      {t('knowledgeNotes.staleSection')}
                    </p>
                  ) : null}
                  <MarkdownRenderer
                    text={section.markdown}
                    locale={locale}
                    failed={t('render.failed')}
                    diagramLater={t('render.diagramLater')}
                  />
                </section>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
