import type { BookSelection, Discussion, DocumentDraft, PageRange, ReadingState } from '@abrys/core';
import { selectionPage, findMatches, locateExcerpt } from '@abrys/core';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSession } from '../../session';
import type { ReaderPdf } from '../../platform/pdfReader';
import { macMessageGestures } from '../../platform/messageMenu';
import { ActionMenu } from '../ActionMenu';
import { AppIcon } from '../AppIcon';
import { Button } from '../ui/button';
import { IconButton } from '../ui/IconButton';
import { BookDiscussionMarks, type DiscussionMarks } from './BookDiscussionMarks';
import { PageContent } from './PageContent';
import { firstVisibleOffset, rectangles, selectionIn } from './geometry';
import type { Book, Reader } from './ReaderPage';

const noDiscussions: readonly Discussion[] = [];

interface Props {
  visible: boolean;
  book: Book;
  state: ReadingState;
  patch: (change: Partial<ReadingState>) => void;
  jump: { page: number; offset: number; focus?: BookSelection };
  position: (page: number, offset?: number) => void;
  pages: Awaited<ReturnType<Reader['pages']>> | undefined;
  citation: { page: number; excerpt: string; focus: BookSelection | null } | undefined;
  threads: Discussion[];
  selecting: boolean;
  setSelecting: (on: boolean) => void;
  begin: (selection: BookSelection) => void;
  show: (draft: DocumentDraft) => void;
  list: (ids: readonly string[]) => void;
}

export function ReadingPane({
  visible,
  book,
  state,
  patch,
  jump,
  position,
  pages,
  citation,
  threads,
  selecting,
  setSelecting,
  begin,
  show,
  list,
}: Props) {
  const { t } = useSession();
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [marks, setMarks] = useState<ReadonlyMap<number, DiscussionMarks>>(() => new Map());
  const updateMarks = useCallback((page: number, marks: DiscussionMarks | undefined) => {
    setMarks((current) => {
      if (!marks && !current.has(page)) return current;
      const next = new Map(current);
      if (marks) next.set(page, marks);
      else next.delete(page);
      return next;
    });
  }, []);
  const search = useRef<HTMLInputElement>(null);
  const gesture = useRef<{ x: number; y: number; ranges: PageRange[] } | null>(null);
  const [pdf, setPdf] = useState<ReaderPdf | null>(null);
  const [failed, setFailed] = useState(false);
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [ranges, setRanges] = useState<PageRange[]>([]);
  const [ratios, setRatios] = useState<Record<number, number>>({});
  const [consumedDiscussionJump, setConsumedDiscussionJump] = useState<typeof jump | null>(null);
  const [active, setActive] = useState([jump.page]);
  const { zoom, rotation, page, offset, panel } = state;
  const texts = useMemo(() => new Map(pages?.pages.map((item) => [item.page, item.text])), [pages]);
  const discussionsByPage = useMemo(() => {
    const byPage = new Map<number, Discussion[]>();
    for (const discussion of threads) {
      const page = selectionPage(discussion.anchor.selection);
      const group = byPage.get(page) ?? [];
      group.push(discussion);
      byPage.set(page, group);
    }
    return byPage;
  }, [threads]);
  const count = pdf?.numPages ?? (book.bytes ? 0 : texts.size);
  const matches = useMemo(() => findMatches(pages?.pages ?? [], query), [pages, query]);
  const link = useMemo(() => {
    if (!citation) return;
    if (citation.focus?.type === 'region') return;
    const text = texts.get(citation.page) ?? '';
    if (citation.focus?.type === 'text') {
      const first = citation.focus.ranges[0]!;
      return text.slice(first.start, first.end) === first.text ? first : undefined;
    }
    return locateExcerpt(text, citation.page, citation.excerpt);
  }, [citation, texts]);
  // A discussion opened from the list owns the next scroll. Do not let an
  // earlier search/citation target win while its anchor is being rendered.
  const discussionFocus = jump.focus === panel?.selection && consumedDiscussionJump !== jump ? jump.focus : undefined;
  // Keep the old search/citation target suppressed for the whole open jump;
  // consuming the discussion mark must not immediately snap back to it.
  const target = jump.focus ? undefined : query ? matches[index] : link;
  const anchor = panel?.selection ?? citation?.focus;
  const focus = discussionFocus ?? anchor;
  const stale =
    focus?.type === 'text' && !focus.ranges.every((r) => texts.get(r.page)?.slice(r.start, r.end) === r.text);
  const width = Math.max(100, Math.floor(Math.min(900, area.width) * zoom));
  const pending = !pages || pages.status === 'parsing';

  useEffect(() => {
    if (!searchOpen) return;
    search.current?.focus();
    search.current?.select();
  }, [searchOpen]);

  useEffect(() => {
    if (!book.bytes) return;
    let cancelled = false;
    let task: ReturnType<typeof import('../../platform/pdfReader').loadPdf> | undefined;
    const bytes = book.bytes;
    void import('../../platform/pdfReader')
      .then(async (api) => {
        if (cancelled) return;
        task = api.loadPdf(bytes);
        const document = await task.ready;
        if (!cancelled) setPdf(document);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      void task?.close();
    };
  }, [book.bytes]);
  useLayoutEffect(() => {
    const node = scroller.current!;
    const observer = new ResizeObserver(([entry]) => {
      setArea({ width: entry!.contentRect.width, height: node.clientHeight });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    function key(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setSearchOpen(true);
        search.current?.select();
        search.current?.focus();
      }
      if (event.key === 'Escape') setSelecting(false);
    }
    const selected = () => {
      if (!scroller.current) return;
      if (window.getSelection()?.isCollapsed) {
        if (document.activeElement?.closest('[data-testid="ask-selection"]')) return;
        setRanges([]);
        return;
      }
      setRanges(selectionIn(scroller.current, texts));
    };
    document.addEventListener('keydown', key);
    document.addEventListener('selectionchange', selected);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('selectionchange', selected);
    };
  }, [texts, setSelecting, visible]);

  useEffect(() => {
    if (!pdf) return;
    let cancelled = false;
    for (const n of active) {
      if (ratios[n]) continue;
      void pdf
        .aspect(n)
        .then((ratio) => {
          if (cancelled) return;
          setRatios((current) => ({ ...current, [n]: ratio }));
        })
        .catch(() => {
          if (!cancelled) setFailed(true);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [pdf, active, ratios]);
  const capture = useRef({ page, offset, sourceOffset: state.sourceOffset });
  const lastJump = useRef<typeof jump | null>(null);
  useLayoutEffect(() => {
    const node = scroller.current!;
    if (!count || !area.width) return;
    const slots = [...node.querySelectorAll<HTMLElement>('[data-page]')];
    const location =
      lastJump.current === jump || !lastJump.current ? capture.current : { ...jump, sourceOffset: undefined };
    lastJump.current = jump;
    const dest = slots[Math.min(location.page, count) - 1];
    if (dest) {
      const start = location.sourceOffset;
      const anchor =
        !pdf && start !== undefined && location.offset > 0
          ? rectangles(dest, [{ page: location.page, start, end: start + 1, text: '' }])[0]
          : null;
      node.scrollTop = dest.offsetTop + (anchor?.top ?? dest.offsetHeight * location.offset);
    }
    const update = () => {
      const y = node.scrollTop;
      let first = 0;
      while (first < slots.length - 1 && slots[first]!.offsetTop + slots[first]!.offsetHeight <= y + 1) first++;
      const current = slots[first]!;
      let last = first;
      while (last < slots.length - 1 && slots[last + 1]!.offsetTop < y + node.clientHeight) last++;
      const next = slots.slice(Math.max(first - 1, 0), last + 2).map((slot) => Number(slot.dataset.page));
      setActive((previous) => (previous.join() === next.join() ? previous : next));
      const sourceOffset = pdf ? undefined : firstVisibleOffset(current, node.getBoundingClientRect().top);
      const value = {
        page: first + 1,
        sourceOffset,
        offset: Math.max(0, (y - current.offsetTop) / current.offsetHeight),
      };
      capture.current = value;
      patch(value);
    };
    update();
    node.addEventListener('scroll', update);
    return () => node.removeEventListener('scroll', update);
  }, [count, jump, area, zoom, rotation, patch, ratios, pdf]);
  useEffect(() => {
    const node = scroller.current!;
    if (!target || jump.focus) return;
    const focus = () => {
      const mark = node.querySelector<HTMLElement>('[data-current]');
      if (!mark) return;
      observer.disconnect();
      mark.scrollIntoView({ block: 'center', inline: 'nearest' });
    };
    const observer = new MutationObserver(focus);
    observer.observe(node, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-current', 'style'],
    });
    focus();
    return () => observer.disconnect();
  }, [target, area, rotation, zoom, jump.focus]);

  useEffect(() => {
    const node = scroller.current;
    if (!node || !discussionFocus || consumedDiscussionJump === jump || pending) return;
    if (stale) {
      setConsumedDiscussionJump(jump);
      return;
    }
    const focus = () => {
      const mark = node.querySelector<HTMLElement>('[data-reader-jump="true"]');
      if (!mark) return;
      setConsumedDiscussionJump(jump);
      observer.disconnect();
      mark.scrollIntoView({ block: 'center', inline: 'nearest' });
    };
    const observer = new MutationObserver(focus);
    observer.observe(node, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-reader-jump', 'style'] });
    focus();
    return () => observer.disconnect();
  }, [jump, discussionFocus, consumedDiscussionJump, stale, pending]);

  function find(value: string, next: number) {
    const result = value === query ? matches : findMatches(pages?.pages ?? [], value);
    const i = result.length ? (next + result.length) % result.length : 0;
    setIndex(i);
    setQuery(value);
    if (result[i]) position(result[i].page);
  }
  function askSelection(selection: PageRange[]) {
    if (!selection.length || selection.length > 2) return;
    begin({ type: 'text', ranges: selection });
    setRanges([]);
    window.getSelection()?.removeAllRanges();
  }
  const go = (n: number) => {
    if (Number.isInteger(n) && n >= 1 && n <= count) position(n);
  };
  const scan = !pending && !!pdf && !texts.get(page)?.trim();
  return (
    <>
      <div className="book-tools">
        <label>
          {t('reader.page')}{' '}
          <input
            key={page}
            type="number"
            min={1}
            max={count}
            defaultValue={page}
            data-testid="page-number"
            onKeyDown={(e) => {
              if (e.key === 'Enter') go(e.currentTarget.valueAsNumber);
            }}
            onBlur={(e) => go(e.currentTarget.valueAsNumber)}
          />{' '}
          / {count}
        </label>
        <select
          aria-label={t('reader.zoom')}
          value={zoom}
          onChange={(event) => patch({ zoom: Number(event.target.value) })}
        >
          {[0.75, 1, 1.25, 1.5, 2].map((n) => (
            <option key={n} value={n}>
              {Math.round(n * 100)}%
            </option>
          ))}
        </select>
        {pdf && (
          <Button
            variant="ghost"
            aria-label={t('reader.rotate')}
            data-testid="rotate"
            onClick={() => patch({ rotation: (rotation + 90) % 360 })}
          >
            ↻
          </Button>
        )}
        <div className="book-tools-end">
          {ranges.length > 0 && !selecting && (
            <IconButton
              icon="thread"
              size="action"
              label={t(ranges.length > 2 ? 'reader.shorter' : 'reader.ask')}
              data-testid="ask-selection"
              disabled={ranges.length > 2}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => askSelection(ranges)}
            />
          )}
          {searchOpen ? (
            <div className="book-search" role="search" data-testid="find-field">
              <AppIcon name="search" size={16} className="book-search-icon" />
              <input
                ref={search}
                type="search"
                aria-label={t('reader.find')}
                placeholder={t('reader.find')}
                value={query}
                onChange={(e) => find(e.target.value, 0)}
                onBlur={(e) => {
                  if (!e.currentTarget.value.trim()) {
                    setQuery('');
                    setIndex(0);
                    setSearchOpen(false);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') find(query, index + (e.shiftKey ? -1 : 1));
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setQuery('');
                    setIndex(0);
                    setSearchOpen(false);
                  }
                }}
              />
              {query && (
                <>
                  <span role="status" className="book-search-count">
                    {matches.length ? index + 1 + ' / ' + matches.length : t(pending ? 'material.parsing' : 'reader.none')}
                  </span>
                  <Button
                    variant="ghost"
                    size="action"
                    aria-label={t('reader.prev')}
                    disabled={!matches.length}
                    onClick={() => find(query, index - 1)}
                  >
                    ↑
                  </Button>
                  <Button
                    variant="ghost"
                    size="action"
                    aria-label={t('reader.next')}
                    disabled={!matches.length}
                    onClick={() => find(query, index + 1)}
                  >
                    ↓
                  </Button>
                  <IconButton
                    icon="close"
                    size="icon"
                    label={t('reader.clearSearch')}
                    data-testid="find-clear"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setQuery('');
                      setIndex(0);
                      search.current?.focus();
                    }}
                  />
                </>
              )}
            </div>
          ) : (
            <IconButton icon="search" size="icon" label={t('reader.find')} data-testid="find-toggle"
              onClick={() => setSearchOpen(true)} />
          )}
          {pdf && <ActionMenu title={book.title} labelKey="reader.viewActions" testId="reader-actions" disabled={false}
            actions={[{ id: 'select-region', label: t(selecting ? 'reader.cancelRegion' : 'reader.region'),
              run: () => setSelecting(!selecting) }]} />}
        </div>
      </div>
      {pending && <small role="status">{t('material.parsing')}</small>}
      {!pending && (stale || (citation && !link && !citation.focus)) && (
        <small role="status">
          {t('reader.missing')} {citation?.excerpt}
        </small>
      )}
      {scan && <small role="status">{t('reader.scan')}</small>}
      {failed && <p role="alert">{t('material.error')}</p>}
      <div className="book-reader-view">
        <div className="book-scroll" ref={scroller} tabIndex={0} data-testid="book-scroll"
          onPointerDown={(event) => {
            gesture.current = null;
            if (event.button !== 0 || !ranges.length || (!event.metaKey && !(event.ctrlKey && !macMessageGestures))) return;
            gesture.current = { x: event.clientX, y: event.clientY, ranges: [...ranges] };
            event.preventDefault();
          }}
          onPointerUp={(event) => {
            const started = gesture.current;
            gesture.current = null;
            if (!started || (!event.metaKey && !(event.ctrlKey && !macMessageGestures))) return;
            if (Math.hypot(event.clientX - started.x, event.clientY - started.y) >= 4) return;
            askSelection(started.ranges);
          }}>
          <div ref={content}>
            {Array.from({ length: count }, (_, i) => {
              const n = i + 1;
              const visible = !pdf || active.includes(n);
              const ratio = ratios[n] ?? 1.32;
              const height = width * (rotation % 180 ? 1 / ratio : ratio);
              return (
                <div
                  key={n}
                  data-page={n}
                  className={pdf ? 'book-slot' : 'book-slot book-slot-prose'}
                  style={pdf ? { width, height: height + 20 } : { fontSize: zoom + 'em' }}
                >
                  {visible && area.width > 0 && (
                    <PageContent
                      page={n}
                      pdf={pdf}
                      width={width}
                      rotation={rotation}
                      plain={book.kind === 'text'}
                      source={texts.get(n) ?? ''}
                      target={target?.page === n ? target : undefined}
                      selecting={selecting}
                      onSelect={begin}
                      discussions={discussionsByPage.get(n) ?? noDiscussions}
                      onMarks={updateMarks}
                      highlight={stale ? undefined : (focus ?? undefined)}
                      focus={discussionFocus && n === jump.page && !stale ? discussionFocus : undefined}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <BookDiscussionMarks
          scroller={scroller}
          content={content}
          marks={marks}
          current={panel?.id}
          onOpen={(group) =>
            group.length === 1 ? show(group[0]!.anchor) : list(group.map((item) => item.id))
          }
        />
      </div>
    </>
  );
}
