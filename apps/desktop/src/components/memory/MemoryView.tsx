import type { ActiveMemoryEntry, ArchivedMemoryEntry, MemoryScope } from '@abrys/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { deleteMemoryEntry, loadMemory, loadMemoryUndo, restoreMemoryEntry, undoMemoryBatch } from '../../app';
import { useSession } from '../../session';
import { Button } from '../ui/button';
import { Modal } from '../ui/Modal';

type VisibleEntry = ActiveMemoryEntry | ArchivedMemoryEntry;
type StatusFilter = 'all' | 'active' | 'archived';

type MemoryAction =
  | { kind: 'undo'; revision: number }
  | { kind: 'restore'; id: string; revision: number }
  | { kind: 'delete'; id: string; revision: number };

type PendingDelete = { entry: VisibleEntry; revision: number };

export function MemoryView({ projectId }: { projectId: string }) {
  const scope: MemoryScope = { scope: 'project', projectId };
  const { t } = useSession();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const entryRefs = useRef(new Map<string, HTMLLIElement>());
  const filterId = useId();
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);

  // Reopen must load fresh data. Do not reuse a cached list.
  const entries = useQuery({
    queryKey: ['memory', scope],
    queryFn: () => loadMemory(scope),
    retry: false,
    gcTime: 0,
  });
  const undo = useQuery({
    queryKey: ['memory-undo', scope],
    queryFn: () => loadMemoryUndo(scope),
    retry: false,
    gcTime: 0,
  });

  async function refresh() {
    await Promise.all([entries.refetch(), undo.refetch()]);
  }

  const action = useMutation({
    mutationFn: (memoryAction: MemoryAction) => {
      switch (memoryAction.kind) {
        case 'undo':
          return undoMemoryBatch(scope, memoryAction.revision);
        case 'restore':
          return restoreMemoryEntry(scope, memoryAction.id, memoryAction.revision);
        case 'delete':
          return deleteMemoryEntry(scope, memoryAction.id, memoryAction.revision);
      }
    },
    onSettled: async (_result, _error, memoryAction) => {
      // A stale confirmation must not be retried.
      if (memoryAction.kind === 'delete') setPendingDelete(null);
      await refresh();
    },
  });

  useEffect(() => {
    if (action.status !== 'success' && action.status !== 'error') return;
    const restored = action.status === 'success' && action.variables.kind === 'restore'
      ? entryRefs.current.get(action.variables.id) : null;
    (restored ?? headingRef.current)?.focus();
  }, [action.status, action.variables]);

  const busy = action.isPending || entries.isFetching || undo.isFetching;
  const scopeLabel = t('memory.scopeProject');
  const visible = (entries.data?.entries ?? []).filter((entry): entry is VisibleEntry => entry.status !== 'deleted');
  const shown = filter === 'all' ? visible : visible.filter((entry) => entry.status === filter);
  const undoRevision = !entries.isError && !undo.isError && undo.data === entries.data?.revision
    ? undo.data : null;
  const hasError = entries.isError || undo.isError || action.isError;

  function retry() {
    action.reset();
    void refresh();
  }

  function setEntryRef(id: string) {
    return (element: HTMLLIElement | null) => {
      if (element) entryRefs.current.set(id, element);
      else entryRefs.current.delete(id);
    };
  }

  return (
    <section className="memory-view" data-testid="memory-view" aria-label={t('memory.title')}>
      <div className="memory-view-head">
        <h2 ref={headingRef} tabIndex={-1} data-testid="memory-heading">{t('memory.title')}</h2>
        <p className="memory-scope">{scopeLabel}</p>
        {entries.data && !entries.isError ? <p className="memory-revision" data-testid="memory-revision">{t('memory.revision', { revision: entries.data.revision })}</p> : null}
      </div>
      <div className="memory-controls">
        <label className="memory-filter-label" htmlFor={filterId}>{t('memory.filter')}</label>
        <select
          id={filterId}
          className="memory-filter"
          data-testid="memory-filter"
          value={filter}
          disabled={busy}
          onChange={(event) => setFilter(event.target.value as StatusFilter)}
        >
          <option value="all">{t('memory.filterAll')}</option>
          <option value="active">{t('memory.filterActive')}</option>
          <option value="archived">{t('memory.filterArchived')}</option>
        </select>
        {undoRevision != null ? (
          <Button variant="secondary" data-testid="memory-undo" disabled={busy} onClick={() => action.mutate({ kind: 'undo', revision: undoRevision })}>
            {t('memory.undo')}
          </Button>
        ) : null}
      </div>
      {entries.isPending ? <p role="status">{t('memory.loading')}</p> : null}
      {hasError ? (
        <>
          <p role="alert" data-testid="memory-error">{t('error.generic')}</p>
          <Button variant="secondary" data-testid="memory-retry" disabled={busy} onClick={retry}>{t('memory.retry')}</Button>
        </>
      ) : null}
      {!entries.isPending && !entries.isError && !shown.length ? (
        <p className="project-empty">{visible.length ? t('memory.noFiltered') : t('memory.empty')}</p>
      ) : null}
      {!entries.isPending && !entries.isError && shown.length ? (
        <ul className="memory-list">
          {shown.map((entry) => (
            <li key={entry.id} ref={setEntryRef(entry.id)} className="memory-entry" data-testid={`memory-entry-${entry.id}`} tabIndex={-1}>
              <div className="memory-entry-meta">
                <span>{scopeLabel}</span>
                <span>{t(entry.status === 'active' ? 'memory.statusActive' : 'memory.statusArchived')}</span>
              </div>
              <p className="memory-field"><span>{t('memory.context')}:</span> {entry.context}</p>
              <p className="memory-field"><span>{t('memory.content')}:</span> {entry.content}</p>
              {entry.category ? <p className="muted">{t('memory.category', { category: entry.category })}</p> : null}
              {entry.sourceMessageId ? (
                <p className="muted" data-testid={`memory-source-${entry.id}`}>{t('memory.source', { id: entry.sourceMessageId })}</p>
              ) : null}
              <div className="memory-entry-actions">
                {entry.status === 'archived' ? (
                  <Button
                    variant="secondary"
                    size="action"
                    data-testid={`memory-restore-${entry.id}`}
                    disabled={busy || entries.data === undefined}
                    onClick={() => entries.data && action.mutate({ kind: 'restore', id: entry.id, revision: entries.data.revision })}
                  >
                    {t('memory.restore')}
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  size="action"
                  data-testid={`memory-delete-${entry.id}`}
                  disabled={busy || entries.data === undefined}
                  onClick={() => { if (entries.data) setPendingDelete({ entry, revision: entries.data.revision }); }}
                >
                  {t('memory.delete')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {pendingDelete ? (
        <Modal title={t('memory.deleteTitle')} busy={action.isPending} onClose={() => setPendingDelete(null)}>
          <p>{t('memory.deleteConfirm')}</p>
          <dl className="memory-confirm">
            <div><dt>{t('memory.scope')}</dt><dd>{scopeLabel}</dd></div>
            <div><dt>{t('memory.context')}</dt><dd>{pendingDelete.entry.context}</dd></div>
            <div><dt>{t('memory.content')}</dt><dd>{pendingDelete.entry.content}</dd></div>
            <div><dt>{t('memory.status')}</dt><dd>{t(pendingDelete.entry.status === 'active' ? 'memory.statusActive' : 'memory.statusArchived')}</dd></div>
          </dl>
          <div className="dialog-actions">
            <Button variant="secondary" disabled={action.isPending} onClick={() => setPendingDelete(null)}>{t('project.cancel')}</Button>
            <Button
              variant="danger"
              data-testid="memory-confirm-delete"
              disabled={action.isPending}
              onClick={() => action.mutate({ kind: 'delete', id: pendingDelete.entry.id, revision: pendingDelete.revision })}
            >
              {t('memory.deleteConfirmAction')}
            </Button>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
