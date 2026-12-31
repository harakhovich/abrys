import { classifyKnowledgeScopedMessageRefs } from './scopedSources';
import { getKnowledgeGraphEvidenceVisibility } from './scopedSources';
import type { SqlDriver } from '../db/sqlDriver';
import { ulid } from '../domain/ulid';
import { classifyKnowledgePassageRefs, resolveKnowledgeScopedSource } from './scopedSources';
import { createKnowledgeSourceCatalog, type KnowledgeSourceCatalog, type KnowledgeCatalogSource } from './sourceCatalog';
import {
  knowledgeSourceRefKey,
} from './sourceState';
import {
  collectKnowledgeVisibilityRefs,
  knowledgeVisibilityStatusByKey,
  projectKnowledgeVisibility,
  type KnowledgeVisibleGraph,
} from './visibility';
import type {
  KnowledgeCard,
  KnowledgeCompactConnection,
  KnowledgeConnection,
  KnowledgeDiscussionView,
  KnowledgeEngineBudgets,
  KnowledgeEngineReads,
  KnowledgeOverviewCard,
  KnowledgePage,
  KnowledgePageRequest,
  KnowledgeSourceExcerpt,
  KnowledgeSourceHandle,
  KnowledgeSourceRef,
  KnowledgeSourceSelection,
} from './types';

/**
 * Internal model snapshot readers for Knowledge V1.
 *
 * One run owns one source catalog and one set of budgets.
 * The caller supplies a project scoped snapshot of cards
 * and connections. Reads resolve stored message and
 * passage references against the current project. A
 * passage resolves only through its stored material
 * policy. Reads expose handles only. They never expose
 * stored source locators.
 *
 * A discussion view requires every source of the discussion.
 * A connection view requires every stored source on both
 * sides. A view with missing evidence is omitted.
 *
 * The snapshot is first projected through the shared
 * project scoped visibility rule. A card with any
 * unavailable or unclassifiable discussion source is
 * hidden as a whole, with its incident connections, and
 * its visible descendants are reparented. Only visible
 * cards and connections are presented, so only their
 * IDs enter presentedGraphIds. A repeated read of the
 * same card or connection returns the same authorized
 * data. A connection list pages over the stable
 * adjacent list. Traversal callers keep their visited
 * IDs local to one traversal. Every read still checks
 * project scope and source state, and every read
 * spends the shared run budgets. The projection
 * is classified once per adapter and cached in memory.
 * No read runs inside a SQLite transaction here.
 */

const MAX_PAGE_SIZE = 32;

export type KnowledgeModelSnapshot = Readonly<{
  cards: readonly KnowledgeCard[];
  connections: readonly KnowledgeConnection[];
}>;

export type KnowledgeModelRun = {
  catalog: KnowledgeSourceCatalog;
  handleRef: Map<string, KnowledgeSourceRef>;
  presentedGraphIds: Set<string>;
  usedRefs: Map<string, KnowledgeSourceRef>;
  calls: number;
  textChars: number;
};

export type KnowledgeModelReadsInput = Readonly<{
  db: SqlDriver;
  projectId: string;
  signal?: AbortSignal;
  budgets: KnowledgeEngineBudgets;
  snapshot: KnowledgeModelSnapshot;
  run: KnowledgeModelRun;
}>;

function throwIfAborted(signal: AbortSignal | undefined): void {
  signal?.throwIfAborted();
}

function copySourceRef(ref: KnowledgeSourceRef): KnowledgeSourceRef {
  if (ref.kind === 'message') {
    return {
      kind: 'message',
      chatId: ref.chatId,
      ...(ref.documentMaterialId ? { documentMaterialId: ref.documentMaterialId } : {}),
      threadId: ref.threadId,
      messageId: ref.messageId,
      version: ref.version,
      ...(ref.span ? { span: { start: ref.span.start, end: ref.span.end } } : {}),
    };
  }
  return {
    kind: 'passage',
    materialId: ref.materialId,
    version: ref.version,
    page: ref.page,
    span: { start: ref.span.start, end: ref.span.end },
  };
}

export function createKnowledgeModelRun(): KnowledgeModelRun {
  return {
    catalog: createKnowledgeSourceCatalog(`run-${ulid()}`),
    handleRef: new Map(),
    presentedGraphIds: new Set(),
    usedRefs: new Map(),
    calls: 0,
    textChars: 0,
  };
}

export function registerKnowledgeModelSource(run: KnowledgeModelRun, source: KnowledgeCatalogSource): KnowledgeSourceHandle {
  const handle = run.catalog.register(source);
  run.handleRef.set(handle, copySourceRef(source.ref));
  return handle;
}

export function markKnowledgeModelSourceUsed(run: KnowledgeModelRun, ref: KnowledgeSourceRef): void {
  run.usedRefs.set(knowledgeSourceRefKey(ref), copySourceRef(ref));
}

/**
 * Resolve one draft selection for a run.
 * A quote resolves only when the handle was opened
 * through reads.source in this run. handleRef names the
 * ref for the handle. usedRefs names the refs that
 * reads.source opened. A handle that was only listed
 * through discussions or a connection stays unopened.
 * A selection without a quote resolves from the catalog.
 */
export function resolveKnowledgeModelSelection(
  run: KnowledgeModelRun,
  selection: KnowledgeSourceSelection,
): KnowledgeSourceRef | null {
  if (selection.quote !== undefined) {
    const ref = run.handleRef.get(selection.handle);
    if (ref === undefined) return null;
    if (!run.usedRefs.has(knowledgeSourceRefKey(ref))) return null;
  }
  return run.catalog.resolve(selection);
}

function overviewCards(cards: readonly KnowledgeCard[]): KnowledgeOverviewCard[] {
  const childCounts = new Map<string, number>();
  for (const card of cards) {
    if (card.parentId !== null) childCounts.set(card.parentId, (childCounts.get(card.parentId) ?? 0) + 1);
  }
  return cards.map((card) => ({
    id: card.id,
    parentId: card.parentId,
    title: card.title,
    description: card.description,
    childCount: childCounts.get(card.id) ?? 0,
  }));
}

function compactConnection(connection: KnowledgeConnection): KnowledgeCompactConnection {
  return {
    id: connection.id,
    fromId: connection.fromId,
    toId: connection.toId,
    directed: connection.directed,
    label: connection.label,
    explanation: connection.explanation,
    origin: connection.origin,
    revision: connection.revision,
  };
}

function parseCursor(cursor: string | undefined): number | null {
  if (cursor === undefined) return 0;
  if (!/^\d+$/.test(cursor)) return null;
  const offset = Number(cursor);
  return Number.isSafeInteger(offset) ? offset : null;
}

function pageLimit(limit: number): number {
  if (!Number.isFinite(limit)) return MAX_PAGE_SIZE;
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(limit)));
}

function spendCall(run: KnowledgeModelRun, budgets: KnowledgeEngineBudgets): boolean {
  if (run.calls >= budgets.maxReadCalls) return false;
  run.calls += 1;
  return true;
}

function spendText(run: KnowledgeModelRun, budgets: KnowledgeEngineBudgets, length: number): boolean {
  if (run.textChars + length > budgets.maxReadTextChars) return false;
  run.textChars += length;
  return true;
}

function paginate<T>(
  run: KnowledgeModelRun,
  budgets: KnowledgeEngineBudgets,
  signal: AbortSignal | undefined,
  request: KnowledgePageRequest,
  items: readonly T[],
  textCost: (item: T) => number,
): KnowledgePage<T> {
  throwIfAborted(signal);
  const offset = parseCursor(request.cursor);
  if (offset === null || offset >= items.length) return { items: [], nextCursor: null };
  if (!spendCall(run, budgets)) return { items: [], nextCursor: null };
  const limit = pageLimit(request.limit);
  const pageItems = items.slice(offset, offset + limit);
  const cost = pageItems.reduce((total, item) => total + textCost(item), 0);
  if (!spendText(run, budgets, cost)) return { items: [], nextCursor: null };
  return {
    items: pageItems,
    nextCursor: offset + limit < items.length ? String(offset + limit) : null,
  };
}

export async function resolveKnowledgeModelSource(
  db: SqlDriver,
  projectId: string,
  signal: AbortSignal | undefined,
  run: KnowledgeModelRun,
  ref: KnowledgeSourceRef,
): Promise<KnowledgeSourceHandle | null> {
  const resolved = await resolveKnowledgeScopedSource(db, projectId, ref, { signal });
  if (!resolved) return null;
  return registerKnowledgeModelSource(run, resolved);
}

export async function checkKnowledgeModelSourcesCurrent(
  db: SqlDriver,
  projectId: string,
  refs: Iterable<KnowledgeSourceRef>,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  for (const ref of refs) {
    signal?.throwIfAborted();
    const resolved = await resolveKnowledgeScopedSource(db, projectId, ref, { signal });
    if (!resolved) return false;
  }
  return true;
}

export function createKnowledgeModelAccess(input: KnowledgeModelReadsInput) {
  const { db, projectId, signal, budgets, snapshot, run } = input;
  const overviewText = (card: KnowledgeOverviewCard): number => card.title.length + card.description.length;
  let visibleGraphPromise: Promise<KnowledgeVisibleGraph> | null = null;

  function visibleGraph(): Promise<KnowledgeVisibleGraph> {
    if (!visibleGraphPromise) {
      visibleGraphPromise = (async (): Promise<KnowledgeVisibleGraph> => {
        throwIfAborted(signal);
        const allRefs = collectKnowledgeVisibilityRefs(snapshot.cards, snapshot.connections);
        const classified = [
          ...await classifyKnowledgeScopedMessageRefs(
            db,
            projectId,
            allRefs.filter((ref): ref is Extract<KnowledgeSourceRef, { kind: 'message' }> => ref.kind === 'message'),
            { signal },
          ),
          ...await classifyKnowledgePassageRefs(
            db,
            projectId,
            allRefs.filter((ref): ref is Extract<KnowledgeSourceRef, { kind: 'passage' }> => ref.kind === 'passage'),
            { signal },
          ),
        ];
        throwIfAborted(signal);
        return projectKnowledgeVisibility(
          snapshot.cards,
          snapshot.connections,
          knowledgeVisibilityStatusByKey(classified),
          await getKnowledgeGraphEvidenceVisibility(db, projectId, signal),
        );
      })();
    }
    return visibleGraphPromise;
  }

  const reads: KnowledgeEngineReads = {
    async overview(request) {
      const graph = await visibleGraph();
      const page = paginate(run, budgets, signal, request, overviewCards(graph.cards), overviewText);
      for (const item of page.items) run.presentedGraphIds.add(item.id);
      return page;
    },

    async card(id) {
      throwIfAborted(signal);
      if (!spendCall(run, budgets)) return null;
      const found = (await visibleGraph()).cardById.get(id);
      if (!found) return null;
      const cost = found.title.length + found.description.length + found.aliases.reduce((sum, alias) => sum + alias.length, 0);
      if (!spendText(run, budgets, cost)) return null;
      run.presentedGraphIds.add(found.id);
      return {
        id: found.id,
        parentId: found.parentId,
        title: found.title,
        description: found.description,
        aliases: [...found.aliases],
        revision: found.revision,
      };
    },

    async children(id, request) {
      const graph = await visibleGraph();
      if (!graph.cardById.has(id)) return { items: [], nextCursor: null };
      const page = paginate(
        run,
        budgets,
        signal,
        request,
        overviewCards(graph.cards).filter((card) => card.parentId === id),
        overviewText,
      );
      for (const item of page.items) run.presentedGraphIds.add(item.id);
      return page;
    },

    async connections(id, request) {
      const graph = await visibleGraph();
      if (!graph.cardById.has(id)) return { items: [], nextCursor: null };
      const compact = graph.connections
        .filter((connection) => connection.fromId === id || connection.toId === id)
        .map(compactConnection);
      // Page over the stable adjacent list. A cursor names
      // an offset in this list. A repeated page returns the
      // same items. Listing an edge does not consume it.
      const page = paginate(
        run,
        budgets,
        signal,
        request,
        compact,
        (item) => item.label.length + item.explanation.length,
      );
      for (const item of page.items) {
        run.presentedGraphIds.add(item.id);
        run.presentedGraphIds.add(item.fromId);
        run.presentedGraphIds.add(item.toId);
      }
      return page;
    },

    async connection(id) {
      throwIfAborted(signal);
      if (!spendCall(run, budgets)) return null;
      const found = (await visibleGraph()).connectionById.get(id);
      if (!found) return null;
      if (!spendText(run, budgets, found.label.length + found.explanation.length)) return null;
      const fromHandles: KnowledgeSourceHandle[] = [];
      for (const ref of found.fromSources) {
        const handle = await resolveKnowledgeModelSource(db, projectId, signal, run, ref);
        if (!handle) return null;
        fromHandles.push(handle);
      }
      const toHandles: KnowledgeSourceHandle[] = [];
      for (const ref of found.toSources) {
        const handle = await resolveKnowledgeModelSource(db, projectId, signal, run, ref);
        if (!handle) return null;
        toHandles.push(handle);
      }
      run.presentedGraphIds.add(found.id);
      run.presentedGraphIds.add(found.fromId);
      run.presentedGraphIds.add(found.toId);
      return { ...compactConnection(found), fromSourceHandles: fromHandles, toSourceHandles: toHandles };
    },

    async discussions(id, request) {
      throwIfAborted(signal);
      const card = (await visibleGraph()).cardById.get(id);
      if (!card) return { items: [], nextCursor: null };
      const offset = parseCursor(request.cursor);
      if (offset === null || offset >= card.discussions.length) return { items: [], nextCursor: null };
      if (!spendCall(run, budgets)) return { items: [], nextCursor: null };
      const limit = pageLimit(request.limit);
      const rawPage = card.discussions.slice(offset, offset + limit);
      const views: KnowledgeDiscussionView[] = [];
      for (const discussion of rawPage) {
        if (discussion.sources.length === 0) continue;
        const handles: KnowledgeSourceHandle[] = [];
        let complete = true;
        for (const ref of discussion.sources) {
          const handle = await resolveKnowledgeModelSource(db, projectId, signal, run, ref);
          if (!handle) {
            complete = false;
            break;
          }
          handles.push(handle);
        }
        if (complete) views.push({ summary: discussion.summary, sourceHandles: handles });
      }
      const cost = views.reduce((total, view) => total + view.summary.length, 0);
      if (!spendText(run, budgets, cost)) return { items: [], nextCursor: null };
      run.presentedGraphIds.add(id);
      return {
        items: views,
        nextCursor: offset + limit < card.discussions.length ? String(offset + limit) : null,
      };
    },

    async search(query, request) {
      const needle = query.trim().toLowerCase();
      const graph = await visibleGraph();
      const overviewById = new Map(overviewCards(graph.cards).map((item) => [item.id, item]));
      const matches = (needle
        ? graph.cards.filter((card) => card.title.toLowerCase().includes(needle)
          || card.description.toLowerCase().includes(needle)
          || card.aliases.some((alias) => alias.toLowerCase().includes(needle)))
        : graph.cards)
        .flatMap((card) => {
          const overview = overviewById.get(card.id);
          return overview ? [overview] : [];
        });
      const page = paginate(run, budgets, signal, request, matches, overviewText);
      for (const item of page.items) run.presentedGraphIds.add(item.id);
      return page;
    },

    async source(handle) {
      throwIfAborted(signal);
      if (!spendCall(run, budgets)) return null;
      const excerpt: KnowledgeSourceExcerpt | null = run.catalog.excerpt(handle);
      if (!excerpt) return null;
      if (!spendText(run, budgets, excerpt.text.length)) return null;
      const ref = run.handleRef.get(handle);
      if (ref) markKnowledgeModelSourceUsed(run, ref);
      return excerpt;
    },
  };
  return {
    reads,
    async catalogue() {
      const graph = await visibleGraph();
      return {
        cards: overviewCards(graph.cards),
        connections: graph.connections.map(({ id, fromId, toId, label, directed, origin }) => ({
          id, fromId, toId, label, directed, origin,
        })),
      };
    },
  };
}

export function buildKnowledgeModelReads(input: KnowledgeModelReadsInput): KnowledgeEngineReads {
  return createKnowledgeModelAccess(input).reads;
}
