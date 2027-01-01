import type { KnowledgeNote, KnowledgeScope, KnowledgeSourceRef } from '@abrys/core';
import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useSession } from '../../session';
import { AppIcon } from '../AppIcon';
import { MarkdownRenderer } from '../Markdown';
import { Button } from '../ui/button';
import { structuralKnowledgeSourceResolution, type KnowledgeSourceResolution } from './knowledgeMapSources';
import {
  createKnowledgeNotesReturnState, knowledgeNotesCitationNumbers, knowledgeNotesScopeKey,
  knowledgeNotesSourceOpenRequest, parseKnowledgeNotesAnchor, resolveKnowledgeNotesCitation,
  restoreKnowledgeNotesReturnState, type KnowledgeErrorCode, type KnowledgeNoteStatus, type KnowledgeNotesSourceOpenRequest,
} from './knowledgeNotesView';
import { saveKnowledgeNotesReturnState, takeKnowledgeNotesReturnState } from './knowledgeNotesViewState';
import type { NotesSearchMatch, NotesSearchSection } from './knowledgeSearch';
import './knowledgeNotes.css';

export type { KnowledgeNotesSourceOpenRequest } from './knowledgeNotesView';

export type KnowledgeNotesProps = Readonly<{
  projectId: string;
  scope: KnowledgeScope;
  note: KnowledgeNote | null;
  freshness: KnowledgeNoteStatus;
  incompleteBookCoverage?: boolean;
  freshnessReason?: 'new-discussions' | 'updated-material' | undefined;
  onSearchIndex?: (sections: readonly NotesSearchSection[]) => void;
  searchMatch?: NotesSearchMatch | null;
  scopeTitle?: string | null;
  refreshing?: boolean;
  refreshErrorCode?: KnowledgeErrorCode | null;
  onRefresh?: () => void;
  resolveSource?: (ref: KnowledgeSourceRef) => KnowledgeSourceResolution;
  loadSource?: (ref: KnowledgeSourceRef) => Promise<KnowledgeSourceResolution>;
  onOpenSource?: (request: KnowledgeNotesSourceOpenRequest) => void;
  onSelectSection?: (sectionId: string | null) => void;
  projectTitle?: string;
  onCancel?: () => void;
  returnLink?: ReactNode;
  projectLayout?: boolean;
}>;

const notesSearchBlocks = ':is(p, li, pre, th, td, h3, h4, h5, h6)';

function searchText(element: HTMLElement): string {
  return (element.innerText ?? element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

type Heading = Readonly<{ id: string; title: string; level: number; sectionId: string }>;

function sectionTop(scroller: HTMLElement, element: HTMLElement) {
  return element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
}

function relativeDate(value: string | undefined, locale: string, now: number): string | null {
  const date = value ? Date.parse(value) : NaN;
  if (!Number.isFinite(date)) return null;
  const minutes = Math.round((date - now) / 60_000);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (Math.abs(minutes) < 60) return format.format(minutes, 'minute');
  if (Math.abs(minutes) < 1440) return format.format(Math.round(minutes / 60), 'hour');
  if (Math.abs(minutes) < 43_200) return format.format(Math.round(minutes / 1440), 'day');
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date);
}

function Citation({ number, source, load, onOpen }: Readonly<{
  number: number | undefined; source: KnowledgeSourceResolution | undefined;
  load?: () => Promise<KnowledgeSourceResolution>; onOpen: () => void;
}>) {
  const { t } = useSession();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [previewPlacement, setPreviewPlacement] = useState({ alignEnd: false, below: false });
  const [dismissed, setDismissed] = useState(false);
  const [preview, setPreview] = useState<KnowledgeSourceResolution>();
  const [pending, setPending] = useState(false);
  const request = useRef<Promise<KnowledgeSourceResolution> | null>(null);
  const current = preview ?? source;
  const unavailable = !number || current?.status === 'unavailable';
  const label = unavailable ? t('knowledgeNotes.citationUnavailable') : t('knowledgeNotes.citation', { number: number ?? 0 });
  async function check(open = false) {
    if (unavailable) return;
    if (!load || preview) {
      if (open) onOpen();
      return;
    }
    request.current ??= load().catch(() => ({ status: 'unavailable' as const }));
    setPending(true);
    const result = await request.current;
    setPreview(result);
    setPending(false);
    if (open && result.status === 'available') onOpen();
  }
  function reveal() {
    const button = trigger.current;
    const rect = button?.getBoundingClientRect();
    const frame = button?.closest('.knowledge-notes-reading')?.getBoundingClientRect();
    if (rect && frame) setPreviewPlacement({ alignEnd: rect.left + 272 > frame.right, below: rect.top - frame.top < 132 });
    setDismissed(false);
    void check();
  }
  return <span className="knowledge-notes-citation" data-align-end={previewPlacement.alignEnd}
    data-below={previewPlacement.below} data-dismissed={dismissed}>
    <button ref={trigger} type="button" className="knowledge-notes-citation-mark" aria-label={label} aria-describedby={id}
      aria-disabled={unavailable || undefined}
      onFocus={reveal} onMouseEnter={reveal} onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          setDismissed(true);
        }
      }}
      onClick={() => void check(true)}>
      [{number ?? '–'}]
    </button>
    <span id={id} role="tooltip" className="knowledge-notes-citation-preview">
      {current?.status === 'available' ? <>
        <strong>{current.title ?? label}</strong>
        {current.text && <span>{current.text.slice(0, 320)}</span>}
      </> : pending ? t('knowledgeNotes.sourceLoading') : label}
    </span>
  </span>;
}

export function KnowledgeNotes({
  projectId, scope, note, freshness, freshnessReason, incompleteBookCoverage, searchMatch, onSearchIndex, scopeTitle, projectTitle,
  refreshing = false, refreshErrorCode = null, onRefresh, onCancel,
  resolveSource, loadSource, onOpenSource, onSelectSection, returnLink, projectLayout = false,
}: KnowledgeNotesProps) {
  const { t, locale } = useSession();
  const outlineId = useId();
  const scopeKey = knowledgeNotesScopeKey(scope);
  const scroller = useRef<HTMLDivElement>(null);
  const document = useRef<HTMLElement>(null);
  const start = useRef(true);
  const contents = useRef<HTMLDivElement>(null);
  const contentsButton = useRef<HTMLButtonElement>(null);
  const [contentsOpen, setContentsOpen] = useState(false);
  const [headings, setHeadings] = useState<readonly Heading[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [wordCount, setWordCount] = useState(0);
  const numbers = useMemo(() => knowledgeNotesCitationNumbers(note), [note]);

  useLayoutEffect(() => {
    const root = scroller.current;
    const article = document.current;
    if (!root || !article) return;
    const searchIndex: NotesSearchSection[] = [];
    const entries: Heading[] = [];
    let text = '';
    for (const section of article.querySelectorAll<HTMLElement>('[data-knowledge-section-id]')) {
      const sectionId = section.dataset.knowledgeSectionId;
      if (!sectionId) continue;
      const title = section.querySelector<HTMLElement>(':scope > header > h2');
      if (title) entries.push({ id: section.id, title: title.textContent ?? '', level: 2, sectionId });
      const markdown = section.querySelector<HTMLElement>('.reading');
      if (onSearchIndex && markdown && title) {
        const paragraphs = [...markdown.querySelectorAll<HTMLElement>(notesSearchBlocks)].map(searchText).filter(Boolean);
        searchIndex.push({ id: sectionId, title: title.textContent ?? '', paragraphs: paragraphs.length ? paragraphs : [searchText(markdown)] });
      }
      if (markdown) text += ' ' + searchText(markdown);
      markdown?.querySelectorAll<HTMLElement>('h3,h4,h5,h6').forEach((heading, index) => {
        heading.id = `section-${sectionId}-heading-${index + 1}`;
        heading.dataset.notesHeading = '';
        heading.tabIndex = -1;
        entries.push({ id: heading.id, title: heading.textContent ?? '', level: Number(heading.tagName.slice(1)), sectionId });
      });
    }
    onSearchIndex?.(searchIndex);
    setHeadings(entries);
    setWordCount(text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0);
    setActiveId((previous) => entries.some((entry) => entry.id === previous) ? previous : entries[0]?.id ?? null);
  }, [note, onSearchIndex, projectId, scope]);

  useLayoutEffect(() => {
    const root = scroller.current;
    const article = document.current;
    if (!start.current || !root || !article || !note || headings.length === 0) return;
    start.current = false;
    const saved = takeKnowledgeNotesReturnState(projectId, scope);
    const restored = saved ? restoreKnowledgeNotesReturnState(projectId, scope, note, saved) : null;
    const hash = article.ownerDocument.defaultView?.location.hash.slice(1);
    const id = restored?.sectionId ? `section-${restored.sectionId}` : hash;
    const heading = id ? article.ownerDocument.getElementById(id) : null;
    if (restored) {
      root.scrollTop = heading && restored.sectionOffset !== undefined
        ? sectionTop(root, heading) + restored.sectionOffset : restored.scrollOffset;
      heading?.focus({ preventScroll: true });
    } else if (heading && article.contains(heading)) {
      root.scrollTop = Math.max(0, sectionTop(root, heading) - 24);
    } else return;
    setActiveId(heading?.id ?? headings[0]?.id ?? null);
  }, [headings, note, projectId, scope]);

  useEffect(() => {
    const root = scroller.current;
    const article = document.current;
    if (!root || !article || headings.length < 2 || typeof IntersectionObserver === 'undefined') return;
    const anchors = [...article.querySelectorAll<HTMLElement>('[data-notes-heading]')];
    const updateActive = () => {
      const top = root.getBoundingClientRect().top + 28;
      const active = anchors.findLast((anchor) => anchor.getBoundingClientRect().top <= top) ?? anchors[0];
      setActiveId(active?.id ?? null);
    };
    const observer = new IntersectionObserver(updateActive, { root, rootMargin: '-24px 0px 0px 0px' });
    for (const anchor of anchors) observer.observe(anchor.querySelector(':scope > header > h2') ?? anchor);
    root.addEventListener('scrollend', updateActive);
    return () => {
      observer.disconnect();
      root.removeEventListener('scrollend', updateActive);
    };
  }, [headings]);

  useEffect(() => {
    if (!contentsOpen) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !contents.current?.contains(event.target)) setContentsOpen(false);
    }
    const wide = window.matchMedia('(min-width: 1200px)');
    function resize() {
      if (wide.matches) setContentsOpen(false);
    }
    window.document.addEventListener('pointerdown', dismiss);
    wide.addEventListener('change', resize);
    return () => {
      window.document.removeEventListener('pointerdown', dismiss);
      wide.removeEventListener('change', resize);
    };
  }, [contentsOpen]);

  function jump(id: string, query = '') {
    const root = scroller.current;
    const target = document.current?.ownerDocument.getElementById(id);
    if (!root || !target || !document.current?.contains(target)) return;
    const matchesText = (element: HTMLElement) => searchText(element).toLowerCase().includes(query.toLowerCase());
    const passage = query ? [...target.querySelectorAll<HTMLElement>(`.reading ${notesSearchBlocks}`)].find(matchesText) : null;
    const top = Math.max(0, sectionTop(root, passage ?? target) - 24);
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !root.scrollTo) root.scrollTop = top;
    else root.scrollTo({ top, behavior: 'smooth' });
    const hash = `#${id}`;
    if (window.location.hash !== hash) window.history.replaceState(window.history.state, '', hash);
    setContentsOpen(false);
    setActiveId(id);
    onSelectSection?.(target.closest<HTMLElement>('[data-knowledge-section-id]')?.dataset.knowledgeSectionId ?? null);
    target.focus({ preventScroll: true });
  }

  const openSearchMatch = useEffectEvent((match: NotesSearchMatch) => jump(`section-${match.sectionId}`, match.query));
  useEffect(() => {
    if (searchMatch) openSearchMatch(searchMatch);
  }, [searchMatch]);

  function crossReference(event: MouseEvent<HTMLElement>) {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest('a[href]');
    const parsed = parseKnowledgeNotesAnchor(link?.getAttribute('href'));
    if (parsed?.kind !== 'section') return;
    event.preventDefault();
    jump(`section-${parsed.sectionId}`);
  }

  function openSource(sectionId: string, ref: KnowledgeSourceRef) {
    const root = scroller.current;
    const anchor = document.current?.ownerDocument.getElementById(`section-${sectionId}`);
    const state = createKnowledgeNotesReturnState({
      projectId, scope, sectionId,
      scrollOffset: root?.scrollTop ?? 0,
      sectionOffset: root && root.clientHeight > 0 && anchor ? root.scrollTop - sectionTop(root, anchor) : undefined,
    });
    const request = knowledgeNotesSourceOpenRequest(projectId, ref, state);
    if (!request || !onOpenSource) return;
    saveKnowledgeNotesReturnState(projectId, scope, state);
    onOpenSource(request);
  }

  const title = scopeTitle || t('knowledgeMap.navNotes');
  const updated = relativeDate(note?.generatedAt, locale, Date.now());
  const metadata = [
    scope.kind === 'card' ? projectTitle : null,
    wordCount > 0 ? t('knowledgeNotes.minutes', { count: Math.max(1, Math.ceil(wordCount / 220)) }) : null,
    updated ? t('knowledgeNotes.updated', { time: updated }) : null,
  ].filter(Boolean).join(' · ');
  const hasOutline = headings.length >= 2;
  const showUpdate = !refreshing && (Boolean(refreshErrorCode) || Boolean(onRefresh && (freshness === 'stale' || !note)));

  const outlineItems = <ul>{headings.map((heading) => <li key={heading.id} data-level={heading.level}>
    <a href={`#${heading.id}`} className="knowledge-notes-outline-item"
      data-testid={heading.level === 2 ? `knowledge-notes-outline-${heading.sectionId}` : `knowledge-notes-outline-${heading.id}`}
      aria-current={activeId === heading.id ? 'location' : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        jump(heading.id);
      }}>{heading.title}</a>
  </li>)}</ul>;

  return <section className="knowledge-notes" data-testid="knowledge-notes" aria-label={t('knowledgeNotes.title')} data-scope={scopeKey}
    data-project-layout={projectLayout || undefined}>
    <div ref={scroller} className="knowledge-notes-reading" data-testid="knowledge-notes-reading" aria-label={t('knowledgeNotes.reading')}
      data-has-outline={hasOutline} tabIndex={0}>
      <div className="knowledge-notes-layout" data-has-outline={hasOutline}>
        {hasOutline && <nav className="knowledge-notes-outline knowledge-notes-rail" data-testid="knowledge-notes-outline"
          aria-label={t('knowledgeNotes.onThisPage')}>
          <div className="knowledge-notes-outline-label">{t('knowledgeNotes.onThisPage')}</div>
          {outlineItems}
        </nav>}
        <article className="knowledge-notes-document" ref={document} onClick={crossReference}>
          <header className="knowledge-notes-document-header">
            {returnLink && <div className="knowledge-notes-return">{returnLink}</div>}
            {!projectLayout && <h1>{title}</h1>}
            {(metadata || hasOutline) && <div className="knowledge-notes-meta">
              {metadata && <span>{metadata}</span>}
              {hasOutline && <div className="knowledge-notes-contents" ref={contents} onKeyDown={(event) => {
                if (event.key !== 'Escape' || !contentsOpen) return;
                event.stopPropagation();
                setContentsOpen(false);
                contentsButton.current?.focus();
              }}>
                {metadata && <span aria-hidden="true">·</span>}
                <Button ref={contentsButton} variant="ghost" size="action" aria-expanded={contentsOpen}
                  aria-controls={outlineId} onClick={() => setContentsOpen(!contentsOpen)}>
                  <AppIcon name="menu" size={14} /> {t('knowledgeNotes.contents')}
                </Button>
                {contentsOpen && <nav id={outlineId} className="knowledge-notes-outline knowledge-notes-popover"
                  aria-label={t('knowledgeNotes.contents')}>{outlineItems}</nav>}
              </div>}
            </div>}
            {incompleteBookCoverage && <p className="knowledge-notes-status">{t('knowledgeActions.bookCoverage')}</p>}
            {!note && !refreshing && <p className="knowledge-notes-empty" data-testid="knowledge-notes-empty">
              {t(scope.kind === 'card' && !onRefresh ? 'knowledgeNotes.emptyArchivedCard'
                : scope.kind === 'card' ? 'knowledgeNotes.emptyCard' : 'knowledgeNotes.emptyDocument')}
            </p>}
            {!projectLayout && (showUpdate || refreshing || freshness === 'stale') && <div className="knowledge-notes-status-row">
              {refreshing ? <>
                <span role="status" className="knowledge-notes-status" data-testid="knowledge-notes-refreshing">
                  {t(note ? 'knowledgeNotes.refreshing' : 'knowledgeNotes.preparing')}
                </span>
                {onCancel && <Button variant="ghost" size="action" onClick={onCancel}>{t('knowledgeActions.cancel')}</Button>}
              </> : <>
                {refreshErrorCode ? <span role="alert" className="knowledge-notes-status" data-testid="knowledge-notes-refresh-error">
                  {t(!note && refreshErrorCode === 'unavailable'
                    ? 'knowledgeNotes.generateFailed'
                    : `knowledgeNotes.refreshError.${refreshErrorCode}`)}
                  {note && ` ${t('knowledgeNotes.previousStillShown')}`}
                </span> : freshness === 'stale' && <span className="knowledge-notes-status" data-testid="knowledge-notes-freshness">
                  {t(freshnessReason === 'new-discussions' ? 'knowledgeNotes.newDiscussions' : freshnessReason === 'updated-material'
                    ? 'knowledgeNotes.updatedMaterial' : 'knowledgeNotes.newMaterial')}
                </span>}
                {showUpdate && onRefresh && <Button variant="secondary" size="action" data-testid="knowledge-notes-refresh" onClick={onRefresh}>
                  {t(note ? 'knowledgeNotes.update' : 'knowledgeNotes.generate')}
                </Button>}
              </>}
            </div>}
          </header>
          {note?.sections.map((section) => <section key={section.id} id={`section-${section.id}`} tabIndex={-1}
            className="knowledge-notes-section" data-notes-heading="" data-knowledge-section-id={section.id}
            data-testid={`knowledge-notes-section-${section.id}`} aria-label={section.title}>
            <header><h2>{section.title}</h2></header>
            <MarkdownRenderer text={section.markdown} locale={locale} failed={t('render.failed')} diagramLater={t('render.diagramLater')}
              documentSection renderLocalLink={(href) => {
                const parsed = parseKnowledgeNotesAnchor(href);
                if (parsed?.kind !== 'source') return undefined;
                const ref = resolveKnowledgeNotesCitation(section, parsed.key);
                const source = ref ? resolveSource?.(ref) ?? (loadSource ? undefined : structuralKnowledgeSourceResolution(ref)) : { status: 'unavailable' as const };
                return <Citation key={`${note.revision}:${parsed.key}:${JSON.stringify(ref)}`} number={numbers.get(section.id)?.get(parsed.key)} source={source}
                  load={ref && loadSource ? () => loadSource(ref) : undefined}
                  onOpen={() => { if (ref) openSource(section.id, ref); }} />;
              }} />
          </section>)}
        </article>
      </div>
    </div>
  </section>;
}
