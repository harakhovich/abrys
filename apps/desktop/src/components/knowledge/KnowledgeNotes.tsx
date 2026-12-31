import type { KnowledgeNote, KnowledgeScope, KnowledgeSourceRef } from '@abrys/core';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useSession } from '../../session';
import { MarkdownRenderer } from '../Markdown';
import { Button } from '../ui/button';
import { structuralKnowledgeSourceResolution, type KnowledgeSourceResolution } from './knowledgeMapSources';
import {
  createKnowledgeNotesReturnState, knowledgeNotesCitationNumbers, knowledgeNotesScopeKey,
  knowledgeNotesSourceOpenRequest, parseKnowledgeNotesAnchor, resolveKnowledgeNotesCitation,
  restoreKnowledgeNotesReturnState, type KnowledgeErrorCode, type KnowledgeNoteStatus, type KnowledgeNotesSourceOpenRequest,
} from './knowledgeNotesView';
import { saveKnowledgeNotesReturnState, takeKnowledgeNotesReturnState } from './knowledgeNotesViewState';
import './knowledgeNotes.css';

export type { KnowledgeNotesSourceOpenRequest } from './knowledgeNotesView';

export type KnowledgeNotesProps = Readonly<{
  projectId: string;
  scope: KnowledgeScope;
  note: KnowledgeNote | null;
  freshness: KnowledgeNoteStatus;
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
}>;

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
  projectId, scope, note, freshness, scopeTitle, projectTitle,
  refreshing = false, refreshErrorCode = null, onRefresh, onCancel,
  resolveSource, loadSource, onOpenSource, onSelectSection, returnLink,
}: KnowledgeNotesProps) {
  const { t, locale } = useSession();
  const outlineId = useId();
  const scopeKey = knowledgeNotesScopeKey(scope);
  const scroller = useRef<HTMLDivElement>(null);
  const document = useRef<HTMLElement>(null);
  const start = useRef(true);
  const outlineAnchor = useRef<{ id: string; offset: number } | null>(null);
  const scrollFrame = useRef(0);
  const [outlineOpen, setOutlineOpen] = useState(() => !window.matchMedia?.('(max-width: 900px)').matches);
  const [headings, setHeadings] = useState<readonly Heading[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [wordCount, setWordCount] = useState(0);
  const numbers = useMemo(() => knowledgeNotesCitationNumbers(note), [note]);

  function updateActive() {
    const root = scroller.current;
    const article = document.current;
    if (!root || !article) return;
    const anchorTop = root.getBoundingClientRect().top + 72;
    const anchors = [...article.querySelectorAll<HTMLElement>('[data-notes-heading]')];
    const visible = anchors.findLast((anchor) => anchor.getBoundingClientRect().top <= anchorTop) ?? anchors[0];
    setActiveId(visible?.id ?? null);
  }

  useLayoutEffect(() => {
    const root = scroller.current;
    const article = document.current;
    if (!root || !article || !note) return;
    const entries: Heading[] = [];
    let text = '';
    for (const section of article.querySelectorAll<HTMLElement>('[data-knowledge-section-id]')) {
      const sectionId = section.dataset.knowledgeSectionId;
      if (!sectionId) continue;
      const title = section.querySelector<HTMLElement>(':scope > header > h2');
      if (title) entries.push({ id: section.id, title: title.textContent ?? '', level: 2, sectionId });
      const markdown = section.querySelector('.reading');
      text += ' ' + (markdown instanceof HTMLElement ? markdown.innerText : markdown?.textContent ?? '');
      markdown?.querySelectorAll<HTMLElement>('h3,h4').forEach((heading, index) => {
        heading.id = `section-${sectionId}-heading-${index + 1}`;
        heading.dataset.notesHeading = '';
        heading.tabIndex = -1;
        entries.push({ id: heading.id, title: heading.textContent ?? '', level: Number(heading.tagName.slice(1)), sectionId });
      });
    }
    setHeadings(entries);
    setWordCount(text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0);
    setActiveId((previous) => entries.some((entry) => entry.id === previous) ? previous : entries[0]?.id ?? null);
  }, [note, projectId, scope]);

  useLayoutEffect(() => {
    const root = scroller.current;
    const article = document.current;
    if (!start.current || !root || !article || !note || headings.length === 0) return;
    start.current = false;
    const saved = takeKnowledgeNotesReturnState(projectId, scope);
    const restored = saved ? restoreKnowledgeNotesReturnState(projectId, scope, note, saved) : null;
    if (!restored) return;
    const heading = restored.sectionId ? article.ownerDocument.getElementById(`section-${restored.sectionId}`) : null;
    root.scrollTop = heading && restored.sectionOffset !== undefined
      ? sectionTop(root, heading) + restored.sectionOffset : restored.scrollOffset;
    heading?.focus({ preventScroll: true });
    setActiveId(heading?.id ?? headings[0]?.id ?? null);
  }, [headings, note, projectId, scope]);

  useEffect(() => () => cancelAnimationFrame(scrollFrame.current), []);

  useLayoutEffect(() => {
    const saved = outlineAnchor.current;
    const root = scroller.current;
    const anchor = saved ? document.current?.ownerDocument.getElementById(saved.id) : null;
    if (root && saved && anchor) root.scrollTop = sectionTop(root, anchor) + saved.offset;
    outlineAnchor.current = null;
  }, [outlineOpen]);

  function toggleOutline() {
    const root = scroller.current;
    const anchor = activeId ? document.current?.ownerDocument.getElementById(activeId) : null;
    if (root && anchor) outlineAnchor.current = { id: anchor.id, offset: root.scrollTop - sectionTop(root, anchor) };
    setOutlineOpen((open) => !open);
  }

  function jump(id: string) {
    const root = scroller.current;
    const target = document.current?.ownerDocument.getElementById(id);
    if (!root || !target || !document.current?.contains(target)) return;
    cancelAnimationFrame(scrollFrame.current);
    root.scrollTop = Math.max(0, sectionTop(root, target) - 24);
    setActiveId(id);
    onSelectSection?.(target.closest<HTMLElement>('[data-knowledge-section-id]')?.dataset.knowledgeSectionId ?? null);
    target.focus({ preventScroll: true });
  }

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

  const title = scopeTitle || t(scope.kind === 'project' ? 'knowledgeNotes.projectTitle' : 'knowledgeNotes.cardScope');
  const updated = relativeDate(note?.generatedAt, locale, Date.now());
  const metadata = [
    scope.kind === 'card' ? projectTitle : null,
    wordCount > 0 ? t('knowledgeNotes.minutes', { count: Math.max(1, Math.ceil(wordCount / 220)) }) : null,
    updated ? t('knowledgeNotes.updated', { time: updated }) : null,
  ].filter(Boolean).join(' · ');
  const hasOutline = headings.length > 1;
  const showUpdate = !refreshing && (freshness === 'stale' || Boolean(refreshErrorCode) || !note);

  return <section className="knowledge-notes" data-testid="knowledge-notes" aria-label={t('knowledgeNotes.title')} data-scope={scopeKey}>
    {hasOutline && <div className="knowledge-notes-navigation">
      <Button variant="ghost" size="action" aria-expanded={outlineOpen} aria-controls={outlineId}
        data-testid="knowledge-notes-outline-toggle" onClick={toggleOutline}>
        {t('knowledgeNotes.outline')}
      </Button>
    </div>}
    <div className="knowledge-notes-layout" data-has-outline={hasOutline} data-outline={hasOutline && outlineOpen}>
      {hasOutline && <nav className="knowledge-notes-outline" aria-label={t('knowledgeNotes.outline')}
        id={outlineId} data-testid="knowledge-notes-outline" hidden={!outlineOpen}>
        <ul>{headings.map((heading) => <li key={heading.id} data-level={heading.level}>
          <a href={`#${heading.id}`} className="knowledge-notes-outline-item"
            data-testid={heading.level === 2 ? `knowledge-notes-outline-${heading.sectionId}` : `knowledge-notes-outline-${heading.id}`}
            data-active={activeId === heading.id}
            aria-current={activeId === heading.id ? 'location' : undefined}
            onClick={(event) => { event.preventDefault(); jump(heading.id); }}>{heading.title}</a>
        </li>)}</ul>
      </nav>}
      <div ref={scroller} className="knowledge-notes-reading" data-testid="knowledge-notes-reading" aria-label={t('knowledgeNotes.reading')}
        tabIndex={0} onScroll={() => {
          cancelAnimationFrame(scrollFrame.current);
          scrollFrame.current = requestAnimationFrame(updateActive);
        }}>
        <article className="knowledge-notes-document" ref={document} onClick={crossReference}>
          <header className="knowledge-notes-document-header">
            {returnLink && <div className="knowledge-notes-return">{returnLink}</div>}
            <h1>{title}</h1>
            {metadata && <p className="knowledge-notes-meta">{metadata}</p>}
            {!note && !refreshing && <p className="knowledge-notes-empty" data-testid="knowledge-notes-empty">
              {t(scope.kind === 'card' ? 'knowledgeNotes.emptyCard' : 'knowledgeNotes.emptyDocument')}
            </p>}
            {(showUpdate || refreshing) && <div className="knowledge-notes-status-row">
              {refreshing ? <>
                <span role="status" className="knowledge-notes-status" data-testid="knowledge-notes-refreshing">
                  {t(note ? 'knowledgeNotes.refreshing' : 'knowledgeNotes.preparing')}
                </span>
                {onCancel && <Button variant="ghost" size="action" onClick={onCancel}>{t('knowledgeActions.cancel')}</Button>}
              </> : <>
                {refreshErrorCode ? <span role="alert" className="knowledge-notes-status" data-testid="knowledge-notes-refresh-error">
                  {t(`knowledgeNotes.refreshError.${refreshErrorCode}`)}
                </span> : freshness === 'stale' && <span className="knowledge-notes-status" data-testid="knowledge-notes-freshness">
                  {t('knowledgeNotes.newMaterial')}
                </span>}
                {onRefresh && <Button variant="secondary" size="action" data-testid="knowledge-notes-refresh" onClick={onRefresh}>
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
