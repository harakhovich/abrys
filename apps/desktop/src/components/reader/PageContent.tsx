import type { BookSelection, Discussion, PageRange, Rectangle } from '@abrys/core';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSession } from '../../session';
import type { ReaderPdf } from '../../platform/pdfReader';
import { MarkdownRenderer } from '../Markdown';
import type { DiscussionMarks } from './BookDiscussionMarks';
import { crop, rectangles, rotate } from './geometry';

interface Props {
  page: number;
  pdf: ReaderPdf | null;
  source: string;
  plain: boolean;
  width: number;
  rotation: number;
  selecting: boolean;
  onSelect: (selection: BookSelection) => void;
  highlight: BookSelection | undefined;
  focus: BookSelection | undefined;
  discussions: readonly Discussion[];
  onMarks: (page: number, marks: DiscussionMarks | undefined) => void;
  target: PageRange | undefined;
}

export function PageContent({
  page,
  pdf,
  source,
  plain,
  width,
  rotation,
  selecting,
  onSelect,
  highlight,
  target,
  focus,
  discussions,
  onMarks,
}: Props) {
  const { t, locale } = useSession();
  const root = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(0);
  const [marks, setMarks] = useState<{
    selection: PageRange | BookSelection;
    rects: ReturnType<typeof rectangles>;
  }>();
  const [drag, setDrag] = useState<Rectangle>();
  const down = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!pdf) return;
    const controller = new AbortController();
    const { signal } = controller;
    setFailed(false);
    setReady(0);
    void pdf
      .render(page, root.current!, width, rotation, signal)
      .then(() => {
        if (!signal.aborted) setReady(1);
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [pdf, page, width, rotation]);
  const selection = target ?? highlight;
  const rects = marks && marks.selection === selection && (!pdf || ready) ? marks.rects : [];
  useLayoutEffect(() => {
    const node = root.current!;
    const ranges = target
      ? [target]
      : highlight?.type === 'text'
        ? highlight.ranges.filter((r) => r.page === page)
        : [];
    if (!selection || !ranges.length || (pdf && !ready)) return;
    const observer = new ResizeObserver(() => {
      const parent = node.parentElement!;
      setMarks({ selection, rects: rectangles(parent, ranges) });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [page, selection, highlight, target, ready, pdf, width, source]);
  const groups = useMemo(() => {
    const byAnchor = new Map<string, Discussion[]>();
    for (const discussion of discussions) {
      const selection = discussion.anchor.selection;
      const key = selection.type === 'text' ? JSON.stringify(selection.ranges) : JSON.stringify(selection.rect);
      const group = byAnchor.get(key) ?? [];
      group.push(discussion);
      byAnchor.set(key, group);
    }
    return [...byAnchor.values()];
  }, [discussions]);
  useLayoutEffect(() => {
    if (!groups.length || (pdf && !ready)) return;
    const node = root.current!;
    const observer = new ResizeObserver(() => {
      const parent = node.parentElement!;
      const positions = groups
        .map((group) => {
          const { selection } = group[0]!.anchor;
          const top =
            selection.type === 'region'
              ? rotate(selection.rect, rotation).y * parent.clientHeight
              : (rectangles(
                  parent,
                  selection.ranges.filter(
                    (range) => range.page === page && source.slice(range.start, range.end) === range.text,
                  ),
                )[0]?.top ?? 0);
          return { group, top };
        })
        .sort((a, b) => a.top - b.top);
      for (let index = 1; index < positions.length; index++) {
        const entry = positions[index]!;
        entry.top = Math.max(entry.top, positions[index - 1]!.top + 30);
      }
      onMarks(page, { paper: parent, positions });
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      onMarks(page, undefined);
    };
  }, [groups, onMarks, page, pdf, ready, rotation, source, width]);
  const box =
    drag ?? (highlight?.type === 'region' && highlight.page === page ? rotate(highlight.rect, rotation) : null);
  const point = (event: React.PointerEvent) => {
    const r = event.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.max(0, Math.min(1, n));
    return { x: clamp((event.clientX - r.left) / r.width), y: clamp((event.clientY - r.top) / r.height) };
  };
  return (
    <div className={pdf ? 'book-paper' : 'book-prose'}>
      <div data-page-text={page} ref={root}>
        {pdf ? null : plain ? (
          <div className="reading book-plain" data-src-start={0} data-src-end={source.length}>
            {source}
          </div>
        ) : (
          <MarkdownRenderer
            text={source}
            locale={locale}
            failed={t('render.failed')}
            diagramLater={t('render.diagramLater')}
          />
        )}
      </div>
      {failed && <p role="alert">{t('material.error')}</p>}
      {rects.map((style, i) => (
        <span
          className="book-mark"
          data-current={target && i === 0 ? 'true' : undefined}
          data-reader-jump={focus?.type === 'text' && focus === highlight && i === 0 ? 'true' : undefined}
          key={i}
          style={style}
        />
      ))}
      {box && (
        <span
          className="book-region"
          data-reader-jump={!drag && focus?.type === 'region' && focus === highlight && (!pdf || ready) ? 'true' : undefined}
          style={{
            left: box.x * 100 + '%',
            top: box.y * 100 + '%',
            width: box.width * 100 + '%',
            height: box.height * 100 + '%',
          }}
        />
      )}
      {selecting && ready === 1 && (
        <div
          className="book-crop"
          data-testid="crop"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            down.current = point(event);
          }}
          onPointerMove={(event) => {
            if (!down.current) return;
            const a = down.current;
            const b = point(event);
            setDrag({
              x: Math.min(a.x, b.x),
              y: Math.min(a.y, b.y),
              width: Math.abs(a.x - b.x),
              height: Math.abs(a.y - b.y),
            });
          }}
          onPointerCancel={() => {
            down.current = null;
            setDrag(undefined);
          }}
          onPointerUp={() => {
            down.current = null;
            setDrag(undefined);
            if (!drag) return;
            try {
              const image = crop(root.current!.querySelector('canvas')!, drag);
              setFailed(false);
              onSelect({ type: 'region', page, rotation, rect: rotate(drag, -rotation), image });
            } catch {
              setFailed(true);
            }
          }}
        />
      )}
    </div>
  );
}
