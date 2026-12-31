import { useStreaming } from '../../stores/streaming';
import { ThreadList } from '../ThreadList';
import { AppIcon } from '../AppIcon';
import {
  selectionPage,
  ulid,
  type BookSelection,
  type Discussion,
  type DocumentDraft,
  type ReadingState,
} from '@abrys/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useShallow } from 'zustand/react/shallow';
import { useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sourcesForMessage, materialsFor, reader } from '../../app';
import { useKnowledgeFeatures } from '../../hooks/useKnowledgeFeatures';
import { useSession } from '../../session';
import { Button } from '../ui/button';
import { BookPanel } from './BookPanel';
import type { BookId, DocumentSearch } from '../../lib/documentLocation';
import { knowledgeFor } from '../../app';
import { ReadingPane } from './ReadingPane';
import '../../styles/reader.css';

import { KnowledgeMaterialControls } from './KnowledgeMaterialControls';

type DiscussionFilter = readonly string[] | 'all';
type Reader = ReturnType<typeof reader>;
type Book = Awaited<ReturnType<Reader['open']>>;
type Route = BookId & DocumentSearch & { visible: boolean };

export function ReaderPage(route: Route) {
  const { projectId, materialId, source, marker } = route;
  const { t } = useSession();
  const knowledge = useKnowledgeFeatures();
  const knowledgeEnabled = Boolean(knowledge.data?.map || knowledge.data?.notes);
  const api = useMemo(() => reader(projectId, materialId), [projectId, materialId]);
  const book = useQuery({
    queryKey: ['reader', projectId, materialId],
    queryFn: api.open,
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
  });
  const threads = useQuery({ queryKey: ['discussions', projectId, materialId], queryFn: api.discussions, gcTime: 0 });
  const link = useQuery({
    queryKey: ['source-links', source],
    queryFn: () => sourcesForMessage(source!),
    enabled: !!source,
  });
  const { knowledgePage, knowledgeStart, knowledgeEnd, knowledgeVersion } = route;
  const passage = useQuery({
    queryKey: ['knowledge', projectId, 'passage', materialId, knowledgePage, knowledgeStart, knowledgeEnd, knowledgeVersion],
    enabled: knowledgeEnabled && knowledgeVersion !== undefined,
    queryFn: async ({ signal }) => {
      if (knowledgePage === undefined || knowledgeStart === undefined || knowledgeEnd === undefined || knowledgeVersion === undefined) return null;
      const preview = await knowledgeFor(projectId).source({
        kind: 'passage', materialId, page: knowledgePage, version: knowledgeVersion,
        span: { start: knowledgeStart, end: knowledgeEnd },
      }, signal);
      if (preview.status !== 'available') return null;
      const focus: BookSelection = {
        type: 'text', ranges: [{ page: knowledgePage, start: knowledgeStart, end: knowledgeEnd, text: preview.text }],
      };
      return { page: knowledgePage, excerpt: preview.text, focus, available: true };
    },
  });
  const citation = (knowledgeEnabled ? passage.data : undefined) ?? link.data?.find(
    (row) => row.marker === marker && row.materialId === materialId && row.projectId === projectId,
  );
  if (book.isPending || threads.isPending || (source && link.isPending) || (knowledgeVersion && (knowledge.isPending || (knowledgeEnabled && passage.isPending)))) return <p>{t('project.loading')}</p>;
  const unavailable = !book.data || ((source || knowledgeVersion) && !citation?.available);
  return (
    <Reader
      key={source ? source + marker : knowledgeVersion ? [knowledgeVersion, knowledgePage, knowledgeStart, knowledgeEnd].join(':') : 'book'}
      api={api}
      route={route}
      threads={threads.data ?? []}
      book={unavailable ? undefined : book.data}
      citation={citation}
      knowledgeEnabled={knowledgeEnabled}
    />
  );
}

function Reader({
  api,
  route,
  threads,
  book,
  citation,
  knowledgeEnabled,
}: {
  knowledgeEnabled: boolean;
  api: Reader;
  route: Route;
  threads: Discussion[];
  book: Book | undefined;
  citation: { page: number; excerpt: string; focus: BookSelection | null } | undefined;
}) {
  const { projectId, materialId, source, visible, knowledgeVersion } = route;
  const { t } = useSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [state, setState] = useState<ReadingState>(() => {
    const initial = book?.state ?? { page: 1, offset: 0, rotation: 0, zoom: 1, drafts: {} };
    const panel = threads.find((d) => d.id === route.discussion)?.anchor;
    if (citation) return { ...initial, page: citation.page, offset: 0, panel: undefined };
    if (panel && initial.panel?.id !== panel.id)
      return { ...initial, page: selectionPage(panel.selection), offset: 0, panel };
    return initial;
  });
  const panel = state.panel;
  const [selecting, setSelecting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [list, setList] = useState<DiscussionFilter | null>(null);
  const [openedFrom, setOpenedFrom] = useState<DiscussionFilter | null>(null);
  const [jump, setJump] = useState<{ page: number; offset: number; focus?: BookSelection }>({ page: state.page, offset: state.offset });
  const [indexing, setIndexing] = useState(false);
  const pages = useQuery({
    queryKey: ['pages', projectId, materialId],
    queryFn: api.pages,
    enabled: !!book,
    gcTime: 0,
    refetchInterval: (query) => (query.state.data?.status === 'parsing' ? 350 : false),
  });
  const last = useRef(state);
  useEffect(() => {
    if (!book || source || knowledgeVersion) return;
    last.current = state;
    const timer = setTimeout(() => void api.save(state).catch(() => setFailed(true)), 100);
    return () => clearTimeout(timer);
  }, [api, state, book, source, knowledgeVersion]);
  useEffect(() => {
    if (!book || source || knowledgeVersion) return;
    const save = () => {
      void api.save(last.current).catch(() => setFailed(true));
    };
    window.addEventListener('pagehide', save);
    return () => {
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [api, book, source, knowledgeVersion]);
  const patch = useCallback((change: Partial<ReadingState>) => setState((current) => ({ ...current, ...change })), []);
  const position = (page: number, offset = 0, focus?: BookSelection) => {
    setJump({ page, offset, focus });
    patch({ page, offset });
  };
  function show(draft?: DocumentDraft, from: DiscussionFilter | null = null) {
    setOpenedFrom(from);
    setSelecting(false);
    setList(null);
    setState((current) => {
      const drafts = { ...current.drafts };
      if (panel && !threads.some((t) => t.id === panel.id)) delete drafts[panel.id];
      return { ...current, panel: draft, drafts };
    });
    if (source) return;
    const saved = threads.find((d) => d.id === draft?.id);
    void navigate({
      to: '/projects/$projectId/read/$materialId',
      params: { projectId, materialId },
      search: (previous) => ({ ...previous, discussion: saved?.id }),
      replace: true,
    });
  }
  useEffect(() => {
    if (visible && panel && !source && route.discussion !== panel.id && threads.some((item) => item.id === panel.id)) {
      void navigate({
        to: '/projects/$projectId/read/$materialId',
        params: { projectId, materialId },
        search: (previous) => ({ ...previous, discussion: panel.id }),
        replace: true,
      });
    }
  }, [panel, threads, route.discussion, navigate, projectId, materialId, source, visible]);
  function begin(selection: BookSelection) {
    if (!book) return;
    show({ id: ulid(), projectId, materialId, version: book.version, selection });
  }
  const deletion = useMutation({
    mutationFn: api.removeDiscussion,
    onSuccess: async (_result, id) => {
      const filter = list ?? (panel?.id === id ? openedFrom : null);
      const hasRemaining =
        filter && threads.some((item) => item.id !== id && (filter === 'all' || filter.includes(item.id)));
      if (panel?.id === id) show();
      if (filter) setList(hasRemaining ? filter : null);
      setState((current) => {
        const drafts = { ...current.drafts };
        delete drafts[id];
        return { ...current, drafts };
      });
      await client.invalidateQueries({ queryKey: ['discussions', projectId, materialId] });
    },
  });
  const busyThreads = useStreaming(
    useShallow((state) => Object.keys(state.byThread).filter((id) => state.byThread[id])),
  );
  function removeDiscussion(id: string) {
    if (deletion.isPending || useStreaming.getState().byThread[id]) return;
    deletion.mutate(id);
  }
  async function reindex() {
    setIndexing(true);
    setFailed(false);
    try {
      await materialsFor(projectId).reindex(materialId);
      await pages.refetch();
      await client.invalidateQueries({ queryKey: ['materials', projectId] });
      await Promise.all([
        client.invalidateQueries({ queryKey: ['reader', projectId, materialId] }),
        ...['chats', 'chat', 'book'].map((key) => client.invalidateQueries({ queryKey: [key] })),
      ]);
    } catch {
      setFailed(true);
    } finally {
      setIndexing(false);
    }
  }
  return (
    <div className="workspace book-workspace">
      <section className="chat book-reader">
        {book && <header className="topbar">
            {knowledgeEnabled && !source && !knowledgeVersion && <KnowledgeMaterialControls
              projectId={projectId} materialId={materialId} selection={panel?.selection}
            />}
            {threads.length > 0 &&
            <Button
              variant="ghost"
              size="action"
              className="book-discussions"
              data-testid="discussions"
              aria-expanded={list === 'all'}
              onClick={() => setList(list === 'all' ? null : 'all')}
            >
              <AppIcon name="thread" size={16} />
              {t('thread.all')}
            </Button>}
        </header>}
        {failed && <p role="alert">{t('error.generic')}</p>}
        {!book ? (
          <div role="status">
            {t('reader.missing')}
            <blockquote>{citation?.excerpt}</blockquote>
          </div>
        ) : (
          <>
            {(book.outdated || pages.data?.status === 'error') && (
              <div role="status">
                {t(pages.data?.status === 'error' ? 'material.error' : 'reader.outdated')}
                <Button variant="secondary" disabled={indexing} onClick={reindex}>
                  {t('project.reindex')}
                </Button>
              </div>
            )}
            {book.kind === 'image' ? <BookImage book={book} /> : <ReadingPane
              visible={visible}
              book={book}
              state={state}
              patch={patch}
              jump={jump}
              position={position}
              pages={pages.data}
              citation={citation}
              threads={threads}
              selecting={selecting}
              setSelecting={setSelecting}
              begin={begin}
              show={show}
              list={setList}
            />}
          </>
        )}
      </section>
      {list ? (
        <ThreadList
          failed={deletion.isError}
          items={threads
            .filter((item) => list === 'all' || list.includes(item.id))
            .map((item) => ({
              id: item.id,
              title: item.title,
              detail: t('reader.page') + ' ' + selectionPage(item.anchor.selection),
              deleteDisabled: deletion.isPending || busyThreads.includes(item.id),
              onDelete: () => removeDiscussion(item.id),
            }))}
          onClose={() => setList(null)}
          onOpen={(id) => {
            const item = threads.find((thread) => thread.id === id);
            if (!item) return;
            position(selectionPage(item.anchor.selection), 0, item.anchor.selection);
            show(item.anchor, list);
          }}
        />
      ) : (
        panel && (
          <BookPanel
            key={panel.id}
            focusMessageId={route.discussion === panel.id ? route.messageId : undefined}
            draft={panel}
            missing={!book}
            saved={threads.some((d) => d.id === panel.id)}
            text={state.drafts[panel.id] ?? ''}
            onText={(text) => setState((current) => ({ ...current, drafts: { ...current.drafts, [panel.id]: text } }))}
            onClose={() => show()}
            {...(openedFrom
              ? {
                  onBack: () => {
                    show();
                    setList(openedFrom);
                  },
                }
              : {})}
            onReselect={() => {
              show();
              setSelecting(true);
            }}
            onRemove={() => removeDiscussion(panel.id)}
            removing={deletion.isPending}
            removeFailed={deletion.isError}
          />
        )
      )}
    </div>
  );
}

export type { Book, Reader };

function BookImage({ book }: { book: Book }) {
  const { t } = useSession();
  const [image, setImage] = useState<{ bytes: Uint8Array; url: string }>();
  useEffect(() => {
    if (!book.bytes) return;
    const url = URL.createObjectURL(new Blob([new Uint8Array(book.bytes)]));
    setImage({ bytes: book.bytes, url });
    return () => URL.revokeObjectURL(url);
  }, [book.bytes]);
  return image && image.bytes === book.bytes ? <img className="book-image" src={image.url} alt={book.title} />
    : !book.bytes ? <p role="status">{t('reader.missing')}</p> : null;
}
