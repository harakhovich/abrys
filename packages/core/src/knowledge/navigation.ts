import type { SqlDriver } from '../db/sqlDriver';
import type { MessageRole } from '../domain/types';
import {
  classifyKnowledgeMessageRef,
  classifyKnowledgeMessageRefs,
  knowledgeSourceRefKey,
  type KnowledgeSourceStateStatus,
} from './sourceState';
import { resolveKnowledgeMessage } from './sources';
import {
  getKnowledgeCard as loadKnowledgeCard,
  listKnowledgeCards,
  listKnowledgeConnections,
} from './storage';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeDiscussion,
  KnowledgeOverviewCard,
  KnowledgePage,
  KnowledgePageRequest,
  KnowledgeSourceRef,
  KnowledgeSummary,
} from './types';

/**
 * Project scoped Knowledge navigation reads for T14a.
 *
 * Every read takes an explicit database and project ID.
 * Every card, connection, and source lookup stays in
 * that project. Reads use storage only and write no
 * SQLite rows.
 *
 * Source access follows T10 and T13. A message source
 * that is superseded stays visible. A message source
 * that is unavailable, or has no classification, is
 * withheld. A passage source has no classification in
 * this slice, so it is withheld. A discussion with a
 * withheld source does not reach the caller. A
 * connection with a withheld source on either side
 * does not reach the caller. A card keeps its saved
 * summary only when no discussion or summary source
 * is withheld.
 *
 * Material source preview returns unavailable until
 * the scoped material adapter in T19 exists.
 *
 * Pages use stable ID order. A cursor names one read
 * scope and one scope key. A cursor from another
 * scope, another key, or with a bad offset throws.
 * A non-null nextCursor means more results exist.
 * The page size is capped at 32.
 */

export type KnowledgeNavigationOptions = Readonly<{
  signal?: AbortSignal;
}>;

export type KnowledgeNavigationCardFreshness = 'fresh' | 'stale';

/** One card with only accessible discussions and summary. */
export type KnowledgeNavigationCard = Readonly<{
  id: string;
  parentId: string | null;
  title: string;
  description: string;
  aliases: readonly string[];
  revision: number;
  discussions: readonly KnowledgeDiscussion[];
  summary?: KnowledgeSummary;
  freshness: KnowledgeNavigationCardFreshness;
}>;

export type KnowledgeNavigationConnectionDirection = 'incoming' | 'outgoing' | 'both';

/** One adjacent connection with its neighbor in the project. */
export type KnowledgeNavigationConnection = Readonly<{
  id: string;
  fromId: string;
  toId: string;
  directed: boolean;
  label: string;
  explanation: string;
  origin: KnowledgeConnection['origin'];
  revision: number;
  direction: KnowledgeNavigationConnectionDirection;
  neighborId: string;
  neighborTitle: string;
  fromSources: readonly KnowledgeSourceRef[];
  toSources: readonly KnowledgeSourceRef[];
}>;

export type KnowledgeSourcePreview =
  | Readonly<{
      status: 'available';
      ref: KnowledgeSourceRef;
      text: string;
      role: MessageRole;
    }>
  | Readonly<{ status: 'superseded' }>
  | Readonly<{ status: 'unavailable' }>;

const MAX_PAGE_SIZE = 32;

type NavigationCursorScope = 'overview' | 'children' | 'connections' | 'discussions' | 'search';

type SourceAccess = 'current' | 'superseded' | 'withheld';

function throwIfAborted(signal: AbortSignal | undefined): void {
  signal?.throwIfAborted();
}

function requireDb(db: SqlDriver): void {
  if (!db || typeof db.select !== 'function') {
    throw new Error('Knowledge navigation read requires a database.');
  }
}

function requireProjectId(projectId: string): void {
  if (typeof projectId !== 'string' || projectId.length === 0) {
    throw new Error('Project ID must not be empty.');
  }
}

function requireId(value: string, label: string): void {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${label} must not be empty.`);
  }
}

function requirePageRequest(request: KnowledgePageRequest): void {
  if (!request || typeof request !== 'object') {
    throw new Error('Knowledge navigation page request is required.');
  }
  if (!Number.isSafeInteger(request.limit) || request.limit < 1) {
    throw new Error('Knowledge navigation page limit is invalid.');
  }
  if (request.cursor !== undefined && typeof request.cursor !== 'string') {
    throw new Error('Knowledge navigation cursor is invalid.');
  }
}

function encodeCursor(scope: NavigationCursorScope, key: string, offset: number): string {
  return `v1:${scope}:${encodeURIComponent(key)}:${offset}`;
}

function decodeCursor(
  cursor: string | undefined,
  scope: NavigationCursorScope,
  key: string,
): number {
  if (cursor === undefined) return 0;
  const parts = cursor.split(':');
  if (parts.length !== 4) throw new Error('Knowledge navigation cursor is invalid.');
  const version = parts[0];
  const cursorScope = parts[1];
  const encodedKey = parts[2];
  const offsetText = parts[3];
  if (
    version !== 'v1' ||
    cursorScope !== scope ||
    encodedKey === undefined ||
    offsetText === undefined
  ) {
    throw new Error('Knowledge navigation cursor is invalid.');
  }
  let decodedKey: string;
  try {
    decodedKey = decodeURIComponent(encodedKey);
  } catch {
    throw new Error('Knowledge navigation cursor is invalid.');
  }
  if (decodedKey !== key) throw new Error('Knowledge navigation cursor is invalid.');
  if (!/^\d+$/.test(offsetText)) throw new Error('Knowledge navigation cursor is invalid.');
  const offset = Number(offsetText);
  if (!Number.isSafeInteger(offset)) throw new Error('Knowledge navigation cursor is invalid.');
  return offset;
}

function paginate<T>(
  items: readonly T[],
  request: KnowledgePageRequest,
  scope: NavigationCursorScope,
  key: string,
): KnowledgePage<T> {
  const offset = decodeCursor(request.cursor, scope, key);
  if (offset >= items.length) return { items: [], nextCursor: null };
  const limit = Math.min(MAX_PAGE_SIZE, request.limit);
  const pageItems = items.slice(offset, offset + limit);
  return {
    items: pageItems,
    nextCursor: offset + limit < items.length ? encodeCursor(scope, key, offset + limit) : null,
  };
}

function compareIds(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function sortedById(cards: readonly KnowledgeCard[]): KnowledgeCard[] {
  return [...cards].sort((left, right) => compareIds(left.id, right.id));
}

function childCountMap(cards: readonly KnowledgeCard[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const card of cards) {
    if (card.parentId !== null) counts.set(card.parentId, (counts.get(card.parentId) ?? 0) + 1);
  }
  return counts;
}

function toOverviewCard(
  card: KnowledgeCard,
  counts: ReadonlyMap<string, number>,
): KnowledgeOverviewCard {
  return {
    id: card.id,
    parentId: card.parentId,
    title: card.title,
    description: card.description,
    childCount: counts.get(card.id) ?? 0,
  };
}

function projectOverviewCards(
  allCards: readonly KnowledgeCard[],
  selected: readonly KnowledgeCard[],
): KnowledgeOverviewCard[] {
  const counts = childCountMap(allCards);
  return sortedById(selected).map((card) => toOverviewCard(card, counts));
}

function copySourceRef(ref: KnowledgeSourceRef): KnowledgeSourceRef {
  if (ref.kind === 'message') {
    return {
      kind: 'message',
      chatId: ref.chatId,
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

function copyDiscussion(discussion: KnowledgeDiscussion): KnowledgeDiscussion {
  return { summary: discussion.summary, sources: discussion.sources.map(copySourceRef) };
}

function copySummary(summary: KnowledgeSummary): KnowledgeSummary {
  return {
    markdown: summary.markdown,
    openQuestions: [...summary.openQuestions],
    generatedFromRevision: summary.generatedFromRevision,
    sources: summary.sources.map(copySourceRef),
  };
}

function sourceAccess(
  ref: KnowledgeSourceRef,
  statusByKey: ReadonlyMap<string, KnowledgeSourceStateStatus>,
): SourceAccess {
  if (ref.kind !== 'message') return 'withheld';
  const status = statusByKey.get(knowledgeSourceRefKey(ref));
  if (status === undefined || status === 'unavailable') return 'withheld';
  return status;
}

function hasWithheldSource(
  refs: readonly KnowledgeSourceRef[],
  statusByKey: ReadonlyMap<string, KnowledgeSourceStateStatus>,
): boolean {
  return refs.some((ref) => sourceAccess(ref, statusByKey) === 'withheld');
}

function hasSupersededSource(
  refs: readonly KnowledgeSourceRef[],
  statusByKey: ReadonlyMap<string, KnowledgeSourceStateStatus>,
): boolean {
  return refs.some((ref) => sourceAccess(ref, statusByKey) === 'superseded');
}

function discussionIsVisible(
  discussion: KnowledgeDiscussion,
  statusByKey: ReadonlyMap<string, KnowledgeSourceStateStatus>,
): boolean {
  return discussion.sources.length > 0 && !hasWithheldSource(discussion.sources, statusByKey);
}

async function classifyMessageRefs(
  db: SqlDriver,
  projectId: string,
  refs: readonly KnowledgeSourceRef[],
  signal: AbortSignal | undefined,
): Promise<ReadonlyMap<string, KnowledgeSourceStateStatus>> {
  const messageRefs = refs.filter(
    (ref): ref is Extract<KnowledgeSourceRef, { kind: 'message' }> => ref.kind === 'message',
  );
  const classified = await classifyKnowledgeMessageRefs(db, projectId, messageRefs, { signal });
  return new Map(classified.map((entry) => [knowledgeSourceRefKey(entry.ref), entry.status]));
}

function toNavigationCard(
  card: KnowledgeCard,
  visibleDiscussions: readonly KnowledgeDiscussion[],
  includeSummary: boolean,
  freshness: KnowledgeNavigationCardFreshness,
): KnowledgeNavigationCard {
  return {
    id: card.id,
    parentId: card.parentId,
    title: card.title,
    description: card.description,
    aliases: [...card.aliases],
    revision: card.revision,
    discussions: visibleDiscussions.map(copyDiscussion),
    ...(includeSummary && card.summary ? { summary: copySummary(card.summary) } : {}),
    freshness,
  };
}

function matchingCards(cards: readonly KnowledgeCard[], needle: string): KnowledgeCard[] {
  if (needle.length === 0) return [];
  return cards.filter(
    (card) =>
      card.title.toLowerCase().includes(needle) ||
      card.description.toLowerCase().includes(needle) ||
      card.aliases.some((alias) => alias.toLowerCase().includes(needle)),
  );
}

function connectionDirection(
  connection: KnowledgeConnection,
  cardId: string,
): KnowledgeNavigationConnectionDirection {
  if (connection.fromId === cardId && connection.toId === cardId) return 'both';
  return connection.toId === cardId ? 'incoming' : 'outgoing';
}

function toNavigationConnection(
  connection: KnowledgeConnection,
  cardId: string,
  cardById: ReadonlyMap<string, KnowledgeCard>,
): KnowledgeNavigationConnection | null {
  const neighborId = connection.fromId === cardId ? connection.toId : connection.fromId;
  const neighbor = cardById.get(neighborId);
  if (!neighbor) return null;
  return {
    id: connection.id,
    fromId: connection.fromId,
    toId: connection.toId,
    directed: connection.directed,
    label: connection.label,
    explanation: connection.explanation,
    origin: connection.origin,
    revision: connection.revision,
    direction: connectionDirection(connection, cardId),
    neighborId: neighbor.id,
    neighborTitle: neighbor.title,
    fromSources: connection.fromSources.map(copySourceRef),
    toSources: connection.toSources.map(copySourceRef),
  };
}

export async function getKnowledgeMapOverview(
  db: SqlDriver,
  projectId: string,
  request: KnowledgePageRequest,
  options?: KnowledgeNavigationOptions,
): Promise<KnowledgePage<KnowledgeOverviewCard>> {
  requireDb(db);
  requireProjectId(projectId);
  requirePageRequest(request);
  const signal = options?.signal;
  throwIfAborted(signal);
  const cards = await listKnowledgeCards(db, projectId);
  throwIfAborted(signal);
  const roots = cards.filter((card) => card.parentId === null);
  return paginate(projectOverviewCards(cards, roots), request, 'overview', '');
}

export async function getKnowledgeCard(
  db: SqlDriver,
  projectId: string,
  cardId: string,
  options?: KnowledgeNavigationOptions,
): Promise<KnowledgeNavigationCard | null> {
  requireDb(db);
  requireProjectId(projectId);
  requireId(cardId, 'Card ID');
  const signal = options?.signal;
  throwIfAborted(signal);
  const card = await loadKnowledgeCard(db, projectId, cardId);
  throwIfAborted(signal);
  if (!card) return null;
  const allRefs: KnowledgeSourceRef[] = [
    ...card.discussions.flatMap((discussion) => discussion.sources),
    ...(card.summary ? card.summary.sources : []),
  ];
  const statusByKey = await classifyMessageRefs(db, projectId, allRefs, signal);
  throwIfAborted(signal);
  const visibleDiscussions = card.discussions.filter((discussion) =>
    discussionIsVisible(discussion, statusByKey),
  );
  const includeSummary =
    card.summary !== undefined &&
    card.summary.sources.length > 0 &&
    !hasWithheldSource(allRefs, statusByKey);
  const freshness: KnowledgeNavigationCardFreshness =
    hasWithheldSource(allRefs, statusByKey) || hasSupersededSource(allRefs, statusByKey)
      ? 'stale'
      : 'fresh';
  return toNavigationCard(card, visibleDiscussions, includeSummary, freshness);
}

export async function getKnowledgeChildren(
  db: SqlDriver,
  projectId: string,
  parentId: string,
  request: KnowledgePageRequest,
  options?: KnowledgeNavigationOptions,
): Promise<KnowledgePage<KnowledgeOverviewCard>> {
  requireDb(db);
  requireProjectId(projectId);
  requireId(parentId, 'Parent card ID');
  requirePageRequest(request);
  const signal = options?.signal;
  throwIfAborted(signal);
  const cards = await listKnowledgeCards(db, projectId);
  throwIfAborted(signal);
  if (!cards.some((card) => card.id === parentId)) {
    return paginate([], request, 'children', parentId);
  }
  const children = cards.filter((card) => card.parentId === parentId);
  return paginate(projectOverviewCards(cards, children), request, 'children', parentId);
}

export async function getKnowledgeConnections(
  db: SqlDriver,
  projectId: string,
  cardId: string,
  request: KnowledgePageRequest,
  options?: KnowledgeNavigationOptions,
): Promise<KnowledgePage<KnowledgeNavigationConnection>> {
  requireDb(db);
  requireProjectId(projectId);
  requireId(cardId, 'Card ID');
  requirePageRequest(request);
  const signal = options?.signal;
  throwIfAborted(signal);
  const cards = await listKnowledgeCards(db, projectId);
  const connections = await listKnowledgeConnections(db, projectId);
  throwIfAborted(signal);
  const cardById = new Map(cards.map((card) => [card.id, card]));
  if (!cardById.has(cardId)) return paginate([], request, 'connections', cardId);
  const adjacent = connections
    .filter(
      (connection) =>
        (connection.fromId === cardId || connection.toId === cardId) &&
        cardById.has(connection.fromId) &&
        cardById.has(connection.toId),
    )
    .sort((left, right) => compareIds(left.id, right.id));
  const statusByKey = await classifyMessageRefs(
    db,
    projectId,
    adjacent.flatMap((connection) => [...connection.fromSources, ...connection.toSources]),
    signal,
  );
  throwIfAborted(signal);
  const visible: KnowledgeNavigationConnection[] = [];
  for (const connection of adjacent) {
    if (hasWithheldSource([...connection.fromSources, ...connection.toSources], statusByKey))
      continue;
    const projected = toNavigationConnection(connection, cardId, cardById);
    if (projected) visible.push(projected);
  }
  return paginate(visible, request, 'connections', cardId);
}

export async function getKnowledgeDiscussions(
  db: SqlDriver,
  projectId: string,
  cardId: string,
  request: KnowledgePageRequest,
  options?: KnowledgeNavigationOptions,
): Promise<KnowledgePage<KnowledgeDiscussion>> {
  requireDb(db);
  requireProjectId(projectId);
  requireId(cardId, 'Card ID');
  requirePageRequest(request);
  const signal = options?.signal;
  throwIfAborted(signal);
  const card = await loadKnowledgeCard(db, projectId, cardId);
  throwIfAborted(signal);
  if (!card) return paginate([], request, 'discussions', cardId);
  const statusByKey = await classifyMessageRefs(
    db,
    projectId,
    card.discussions.flatMap((discussion) => discussion.sources),
    signal,
  );
  throwIfAborted(signal);
  const visible = card.discussions.filter((discussion) =>
    discussionIsVisible(discussion, statusByKey),
  );
  return paginate(visible, request, 'discussions', cardId);
}

export async function getKnowledgeSourcePreview(
  db: SqlDriver,
  projectId: string,
  ref: KnowledgeSourceRef,
  options?: KnowledgeNavigationOptions,
): Promise<KnowledgeSourcePreview> {
  requireDb(db);
  requireProjectId(projectId);
  if (!ref || typeof ref !== 'object' || ref.kind !== 'message') {
    return { status: 'unavailable' };
  }
  const signal = options?.signal;
  throwIfAborted(signal);
  const resolved = await resolveKnowledgeMessage(db, projectId, ref, { signal });
  throwIfAborted(signal);
  if (resolved) {
    return {
      status: 'available',
      ref: copySourceRef(resolved.ref),
      text: resolved.text,
      role: resolved.role,
    };
  }
  const classified = await classifyKnowledgeMessageRef(db, projectId, ref, { signal });
  throwIfAborted(signal);
  return classified.status === 'superseded' ? { status: 'superseded' } : { status: 'unavailable' };
}

export async function searchKnowledgeCards(
  db: SqlDriver,
  projectId: string,
  query: string,
  request: KnowledgePageRequest,
  options?: KnowledgeNavigationOptions,
): Promise<KnowledgePage<KnowledgeOverviewCard>> {
  requireDb(db);
  requireProjectId(projectId);
  if (typeof query !== 'string') throw new Error('Knowledge search query is required.');
  requirePageRequest(request);
  const signal = options?.signal;
  throwIfAborted(signal);
  const needle = query.trim().toLowerCase();
  const cards = await listKnowledgeCards(db, projectId);
  throwIfAborted(signal);
  return paginate(
    projectOverviewCards(cards, matchingCards(cards, needle)),
    request,
    'search',
    needle,
  );
}
