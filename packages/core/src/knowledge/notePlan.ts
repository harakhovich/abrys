import type { KnowledgeSourceResolver } from './graph';
import type {
  KnowledgeError,
  KnowledgeNote,
  KnowledgeNotesPlanItem,
  KnowledgeNotesSectionDraft,
  KnowledgeScope,
  KnowledgeSection,
  KnowledgeSourceRef,
  KnowledgeSourceSelection,
} from './types';

/**
 * Pure Notes publication rules for Knowledge V1, task T13c.
 *
 * This module writes no storage. It calls no model. It reads
 * no database. The caller supplies current candidate revision
 * maps, the previous note for the scope, validated plan items,
 * preallocated section IDs, and a pure source resolver.
 * Core owns stable section IDs. A matched section keeps its
 * ID even when a dependency revision changes. A new section
 * uses only an ID from the caller pool. A fresh section with
 * valid anchors keeps the exact old object. Freshness uses
 * only the revisions a section consumed. A plan that drops a
 * candidate or names a dependency outside the candidate maps
 * is invalid. It never publishes a dropped topic.
 */

export type KnowledgeNotePlanInput = Readonly<{
  scope: KnowledgeScope;
  cards: Readonly<Record<string, number>>;
  connections: Readonly<Record<string, number>>;
  previous?: KnowledgeNote | null;
  items: readonly KnowledgeNotesPlanItem[];
  newSectionIds: readonly string[];
}>;

export type KnowledgeNotePlanDisposition = 'retained' | 'changed' | 'new';

export type KnowledgeNotePlanEntry = Readonly<{
  key: string;
  title: string;
  cardIds: readonly string[];
  connectionIds: readonly string[];
  disposition: KnowledgeNotePlanDisposition;
  sectionId: string;
  /** The exact old section. Present only for a retained entry. */
  section?: KnowledgeSection;
}>;

export type KnowledgeNotePlanResult =
  | Readonly<{
      status: 'ok';
      scope: KnowledgeScope;
      entries: readonly KnowledgeNotePlanEntry[];
      retainedEntries: readonly KnowledgeNotePlanEntry[];
      changedEntries: readonly KnowledgeNotePlanEntry[];
      newEntries: readonly KnowledgeNotePlanEntry[];
      uncoveredCardIds: readonly string[];
      uncoveredConnectionIds: readonly string[];
    }>
  | Readonly<{
      status: 'invalid-output';
      error: KnowledgeError;
      uncoveredCardIds: readonly string[];
      uncoveredConnectionIds: readonly string[];
    }>;

export type KnowledgeNotePublicationInput = Readonly<{
  scope: KnowledgeScope;
  cards: Readonly<Record<string, number>>;
  connections: Readonly<Record<string, number>>;
  previous?: KnowledgeNote | null;
  items: readonly KnowledgeNotesPlanItem[];
  drafts: readonly KnowledgeNotesSectionDraft[];
  newSectionIds: readonly string[];
  generatedAt: string;
  resolveSource: KnowledgeSourceResolver;
}>;

export type KnowledgeNotePublicationResult =
  | Readonly<{
      status: 'ok';
      note: KnowledgeNote;
      entries: readonly KnowledgeNotePlanEntry[];
      retainedEntries: readonly KnowledgeNotePlanEntry[];
      changedEntries: readonly KnowledgeNotePlanEntry[];
      newEntries: readonly KnowledgeNotePlanEntry[];
      uncoveredCardIds: readonly string[];
      uncoveredConnectionIds: readonly string[];
    }>
  | Readonly<{
      status: 'invalid-output';
      error: KnowledgeError;
      uncoveredCardIds: readonly string[];
      uncoveredConnectionIds: readonly string[];
    }>;

const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const LINK_PATTERN = /\[[^\]\n]*\]\(([^)\s]+)\)/g;
const ANCHOR_PATTERN = /#(?:knowledge-source|section)-[A-Za-z0-9_-]+/g;

function invalidError(message: string): KnowledgeError {
  return { code: 'invalid-output', message, retryable: true };
}

function invalidPlan(
  message: string,
  uncoveredCardIds: readonly string[] = [],
  uncoveredConnectionIds: readonly string[] = [],
): KnowledgeNotePlanResult {
  return { status: 'invalid-output', error: invalidError(message), uncoveredCardIds, uncoveredConnectionIds };
}

function invalidPublication(
  message: string,
  uncoveredCardIds: readonly string[] = [],
  uncoveredConnectionIds: readonly string[] = [],
): KnowledgeNotePublicationResult {
  return { status: 'invalid-output', error: invalidError(message), uncoveredCardIds, uncoveredConnectionIds };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonBlankString(value: unknown, maxLength = 160): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

function isKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 64 && KEY_PATTERN.test(value);
}

function isValidRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isWellFormedSpan(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return typeof value.start === 'number'
    && Number.isSafeInteger(value.start)
    && typeof value.end === 'number'
    && Number.isSafeInteger(value.end)
    && value.start >= 0
    && value.end > value.start;
}

function isWellFormedSourceRef(value: unknown): value is KnowledgeSourceRef {
  if (!isRecord(value)) return false;
  if (value.kind === 'message') {
    return (value.chatId === null || isNonBlankString(value.chatId))
      && isNonBlankString(value.threadId)
      && isNonBlankString(value.messageId)
      && isNonBlankString(value.version)
      && (value.span === undefined || isWellFormedSpan(value.span));
  }
  if (value.kind === 'passage') {
    return isNonBlankString(value.materialId)
      && isNonBlankString(value.version)
      && typeof value.page === 'number'
      && Number.isSafeInteger(value.page)
      && value.page >= 1
      && isWellFormedSpan(value.span);
  }
  return false;
}

function copyScope(scope: KnowledgeScope): KnowledgeScope {
  return scope.kind === 'project' ? { kind: 'project' } : { kind: 'card', cardId: scope.cardId };
}

function scopeEquals(left: KnowledgeScope, right: KnowledgeScope): boolean {
  if (left.kind !== right.kind) return false;
  return left.kind === 'project' || (right.kind === 'card' && left.cardId === right.cardId);
}

function validScope(value: unknown): value is KnowledgeScope {
  if (!isRecord(value)) return false;
  if (value.kind === 'project') return Object.keys(value).length === 1;
  return value.kind === 'card' && isNonBlankString(value.cardId);
}

function validateRevisionMap(
  value: unknown,
): value is Readonly<Record<string, number>> {
  if (!isRecord(value)) return false;
  return Object.entries(value).every(([key, revision]) => key.length > 0 && isValidRevision(revision));
}

function mapKeys(value: unknown): string[] {
  return isRecord(value) ? Object.keys(value) : [];
}

function hasDuplicates(values: readonly string[]): boolean {
  return new Set(values).size !== values.length;
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length || hasDuplicates(left) || hasDuplicates(right)) return false;
  const rightSet = new Set(right);
  return left.every((value) => rightSet.has(value));
}

function dependencySetKey(cardIds: readonly string[], connectionIds: readonly string[]): string {
  return JSON.stringify([[...cardIds].sort(), [...connectionIds].sort()]);
}

type MarkdownLink = Readonly<{
  href: string;
  hrefStart: number;
  hrefEnd: number;
}>;

function markdownLinks(markdown: string): MarkdownLink[] {
  const links: MarkdownLink[] = [];
  LINK_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LINK_PATTERN.exec(markdown)) !== null) {
    const href = match[1]!;
    const hrefStart = match.index + match[0].indexOf('(') + 1;
    links.push({ href, hrefStart, hrefEnd: hrefStart + href.length });
  }
  return links;
}

function anchorInsideHref(links: readonly MarkdownLink[], position: number): boolean {
  return links.some((link) => position >= link.hrefStart && position < link.hrefEnd);
}

function anchorOccurrencesOutsideLinks(markdown: string, links: readonly MarkdownLink[]): boolean {
  ANCHOR_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ANCHOR_PATTERN.exec(markdown)) !== null) {
    if (!anchorInsideHref(links, match.index)) return true;
  }
  return false;
}

function checkRetainedAnchors(section: KnowledgeSection, sectionIds: ReadonlySet<string>): boolean {
  if (!isNonBlankString(section.markdown, 8000)) return false;
  if (section.markdown.includes('{{') || section.markdown.includes('}}')) return false;
  if (!isRecord(section.citations)) return false;
  const citationKeys = Object.keys(section.citations);
  if (citationKeys.length === 0 || citationKeys.some((key) => !isKey(key))) return false;
  if (Object.values(section.citations).some((ref) => !isWellFormedSourceRef(ref))) return false;
  const links = markdownLinks(section.markdown);
  if (anchorOccurrencesOutsideLinks(section.markdown, links)) return false;
  const referenced = new Set<string>();
  for (const link of links) {
    if (link.href.startsWith('#knowledge-source-')) {
      const key = link.href.slice('#knowledge-source-'.length);
      if (!isKey(key) || !Object.hasOwn(section.citations, key)) return false;
      referenced.add(key);
    } else if (link.href.startsWith('#section-')) {
      if (!sectionIds.has(link.href.slice('#section-'.length))) return false;
    } else {
      return false;
    }
  }
  return citationKeys.every((key) => referenced.has(key));
}

function validatePlanItem(value: unknown): KnowledgeNotesPlanItem | null {
  if (!isRecord(value)) return null;
  if (Object.keys(value).length !== 4) return null;
  if (!isKey(value.key) || !isNonBlankString(value.title)) return null;
  if (!Array.isArray(value.cardIds) || !Array.isArray(value.connectionIds)) return null;
  if (!value.cardIds.every((id) => isNonBlankString(id))) return null;
  if (!value.connectionIds.every((id) => isNonBlankString(id))) return null;
  if (hasDuplicates(value.cardIds) || hasDuplicates(value.connectionIds)) return null;
  if (value.cardIds.length === 0 && value.connectionIds.length === 0) return null;
  return {
    key: value.key,
    title: value.title,
    cardIds: [...value.cardIds],
    connectionIds: [...value.connectionIds],
  };
}

function validatePreviousNote(value: unknown): KnowledgeNote | null {
  if (!isRecord(value)) return null;
  if (!validScope(value.scope) || !isValidRevision(value.revision)) return null;
  if (typeof value.generatedAt !== 'string' || Number.isNaN(Date.parse(value.generatedAt))) return null;
  if (!Array.isArray(value.sections)) return null;
  const ids = new Set<string>();
  for (const section of value.sections) {
    if (!isRecord(section)) return null;
    if (!isNonBlankString(section.id) || ids.has(section.id)) return null;
    ids.add(section.id);
    if (!isNonBlankString(section.title) || typeof section.markdown !== 'string') return null;
    if (!isRecord(section.cards) || !isRecord(section.connections) || !isRecord(section.citations)) return null;
    if (!Object.values(section.cards).every(isValidRevision)) return null;
    if (!Object.values(section.connections).every(isValidRevision)) return null;
  }
  return value as KnowledgeNote;
}

export function planKnowledgeNotePublication(input: KnowledgeNotePlanInput): KnowledgeNotePlanResult {
  if (!isRecord(input)) return invalidPlan('Invalid knowledge note plan.');
  if (!validScope(input.scope)) return invalidPlan('Invalid knowledge note plan.');
  if (!validateRevisionMap(input.cards)) return invalidPlan('Invalid knowledge note plan.', [], mapKeys(input.connections));
  if (!validateRevisionMap(input.connections)) return invalidPlan('Invalid knowledge note plan.', mapKeys(input.cards), []);
  if (!Array.isArray(input.items)) {
    return invalidPlan('Invalid knowledge note plan.', Object.keys(input.cards), Object.keys(input.connections));
  }
  if (!Array.isArray(input.newSectionIds)) {
    return invalidPlan('Invalid knowledge note plan.', Object.keys(input.cards), Object.keys(input.connections));
  }

  const items: KnowledgeNotesPlanItem[] = [];
  const seenKeys = new Set<string>();
  const coveredCards = new Set<string>();
  const coveredConnections = new Set<string>();
  for (const rawItem of input.items) {
    const item = validatePlanItem(rawItem);
    if (!item) return invalidPlan('Invalid knowledge note plan.');
    if (seenKeys.has(item.key)) return invalidPlan('Invalid knowledge note plan.');
    seenKeys.add(item.key);
    for (const cardId of item.cardIds) {
      if (!Object.hasOwn(input.cards, cardId)) return invalidPlan('Invalid knowledge note plan.');
      if (coveredCards.has(cardId)) return invalidPlan('Invalid knowledge note plan.');
      coveredCards.add(cardId);
    }
    for (const connectionId of item.connectionIds) {
      if (!Object.hasOwn(input.connections, connectionId)) return invalidPlan('Invalid knowledge note plan.');
      if (coveredConnections.has(connectionId)) return invalidPlan('Invalid knowledge note plan.');
      coveredConnections.add(connectionId);
    }
    items.push(item);
  }

  const uncoveredCardIds = Object.keys(input.cards).filter((id) => !coveredCards.has(id));
  const uncoveredConnectionIds = Object.keys(input.connections).filter((id) => !coveredConnections.has(id));
  if (uncoveredCardIds.length > 0 || uncoveredConnectionIds.length > 0) {
    return invalidPlan('Invalid knowledge note plan.', uncoveredCardIds, uncoveredConnectionIds);
  }

  let previous: KnowledgeNote | null = null;
  if (input.previous !== undefined && input.previous !== null) {
    const parsed = validatePreviousNote(input.previous);
    if (!parsed || !scopeEquals(parsed.scope, input.scope)) {
      return invalidPlan('Invalid knowledge note plan.');
    }
    previous = parsed;
  }

  const previousSections = previous?.sections ?? [];
  const previousIds = new Set(previousSections.map((section) => section.id));

  type Match = { item: KnowledgeNotesPlanItem; matched: KnowledgeSection | null };
  const matches: Match[] = [];
  for (const item of items) {
    const candidates = previousSections.filter((section) => (
      dependencySetKey(Object.keys(section.cards), Object.keys(section.connections))
      === dependencySetKey(item.cardIds, item.connectionIds)
    ));
    if (candidates.length === 0) {
      matches.push({ item, matched: null });
      continue;
    }
    if (candidates.length === 1) {
      matches.push({ item, matched: candidates[0]! });
      continue;
    }
    const byTitle = candidates.filter((section) => section.title === item.title);
    if (byTitle.length !== 1) return invalidPlan('Invalid knowledge note plan.');
    matches.push({ item, matched: byTitle[0]! });
  }

  const sectionIdByKey = new Map<string, string>();
  const usedNewIds = new Set<string>();
  let poolIndex = 0;
  for (const { item, matched } of matches) {
    if (matched) {
      sectionIdByKey.set(item.key, matched.id);
      continue;
    }
    const allocated = input.newSectionIds[poolIndex++];
    if (!isNonBlankString(allocated) || usedNewIds.has(allocated) || previousIds.has(allocated)) {
      return invalidPlan('Invalid knowledge note plan.');
    }
    usedNewIds.add(allocated);
    sectionIdByKey.set(item.key, allocated);
  }

  const sectionIds = new Set(sectionIdByKey.values());
  const entries: KnowledgeNotePlanEntry[] = [];
  for (const { item, matched } of matches) {
    const sectionId = sectionIdByKey.get(item.key)!;
    if (!matched) {
      entries.push({
        key: item.key,
        title: item.title,
        cardIds: [...item.cardIds],
        connectionIds: [...item.connectionIds],
        disposition: 'new',
        sectionId,
      });
      continue;
    }
    const fresh = item.cardIds.every((id) => matched.cards[id] === input.cards[id])
      && item.connectionIds.every((id) => matched.connections[id] === input.connections[id]);
    const retained = fresh
      && matched.title === item.title
      && checkRetainedAnchors(matched, sectionIds);
    entries.push({
      key: item.key,
      title: item.title,
      cardIds: [...item.cardIds],
      connectionIds: [...item.connectionIds],
      disposition: retained ? 'retained' : 'changed',
      sectionId,
      ...(retained ? { section: matched } : {}),
    });
  }

  return {
    status: 'ok',
    scope: copyScope(input.scope),
    entries,
    retainedEntries: entries.filter((entry) => entry.disposition === 'retained'),
    changedEntries: entries.filter((entry) => entry.disposition === 'changed'),
    newEntries: entries.filter((entry) => entry.disposition === 'new'),
    uncoveredCardIds: [],
    uncoveredConnectionIds: [],
  };
}

function validateDraft(value: unknown): KnowledgeNotesSectionDraft | null {
  if (!isRecord(value)) return null;
  if (Object.keys(value).length !== 6) return null;
  if (!isKey(value.key) || !isNonBlankString(value.title) || !isNonBlankString(value.markdown, 8000)) return null;
  if (!Array.isArray(value.cardIds) || !Array.isArray(value.connectionIds)) return null;
  if (!value.cardIds.every((id) => isNonBlankString(id))) return null;
  if (!value.connectionIds.every((id) => isNonBlankString(id))) return null;
  if (hasDuplicates(value.cardIds) || hasDuplicates(value.connectionIds)) return null;
  if (!isRecord(value.citations) || Object.keys(value.citations).length === 0) return null;
  for (const [key, selection] of Object.entries(value.citations)) {
    if (!isKey(key) || !isRecord(selection)) return null;
    if (Object.keys(selection).length > 2) return null;
    if (!isNonBlankString(selection.handle)) return null;
    if (selection.quote !== undefined && !isNonBlankString(selection.quote, 4000)) return null;
  }
  return value as KnowledgeNotesSectionDraft;
}

function mapSectionLinks(markdown: string, sectionIdByKey: ReadonlyMap<string, string>): string {
  return markdown.replace(LINK_PATTERN, (whole, href: string) => {
    if (!href.startsWith('#section-')) return whole;
    const target = sectionIdByKey.get(href.slice('#section-'.length));
    if (target === undefined) return whole;
    const open = whole.indexOf('(');
    const close = whole.lastIndexOf(')');
    return `${whole.slice(0, open + 1)}#section-${target}${whole.slice(close)}`;
  });
}

export function publishKnowledgeNote(input: KnowledgeNotePublicationInput): KnowledgeNotePublicationResult {
  if (!isRecord(input)) return invalidPublication('Invalid knowledge note section.');
  if (!Array.isArray(input.drafts) || typeof input.resolveSource !== 'function') {
    return invalidPublication('Invalid knowledge note section.');
  }
  if (typeof input.generatedAt !== 'string' || Number.isNaN(Date.parse(input.generatedAt))) {
    return invalidPublication('Invalid knowledge note section.');
  }

  const plan = planKnowledgeNotePublication(input);
  if (plan.status !== 'ok') {
    return {
      status: 'invalid-output',
      error: plan.error,
      uncoveredCardIds: plan.uncoveredCardIds,
      uncoveredConnectionIds: plan.uncoveredConnectionIds,
    };
  }

  const needed = plan.entries.filter((entry) => entry.disposition !== 'retained');
  if (input.drafts.length !== needed.length) {
    return invalidPublication('Invalid knowledge note section.');
  }
  const draftByKey = new Map<string, KnowledgeNotesSectionDraft>();
  for (const rawDraft of input.drafts) {
    const draft = validateDraft(rawDraft);
    if (!draft || draftByKey.has(draft.key)) {
      return invalidPublication('Invalid knowledge note section.');
    }
    draftByKey.set(draft.key, draft);
  }

  const sectionIdByKey = new Map(plan.entries.map((entry) => [entry.key, entry.sectionId]));
  const generated = new Map<string, KnowledgeSection>();
  for (const entry of needed) {
    const draft = draftByKey.get(entry.key);
    if (!draft || draft.title !== entry.title) {
      return invalidPublication('Invalid knowledge note section.');
    }
    if (!sameStringSet(draft.cardIds, entry.cardIds) || !sameStringSet(draft.connectionIds, entry.connectionIds)) {
      return invalidPublication('Invalid knowledge note section.');
    }
    if (draft.markdown.includes('{{') || draft.markdown.includes('}}')) {
      return invalidPublication('Invalid knowledge note section.');
    }
    const links = markdownLinks(draft.markdown);
    if (anchorOccurrencesOutsideLinks(draft.markdown, links)) {
      return invalidPublication('Invalid knowledge note section.');
    }
    const referenced = new Set<string>();
    for (const link of links) {
      if (link.href.startsWith('#knowledge-source-')) {
        const key = link.href.slice('#knowledge-source-'.length);
        if (!isKey(key) || !Object.hasOwn(draft.citations, key)) {
          return invalidPublication('Invalid knowledge note section.');
        }
        referenced.add(key);
      } else if (link.href.startsWith('#section-')) {
        if (!sectionIdByKey.has(link.href.slice('#section-'.length))) {
          return invalidPublication('Invalid knowledge note section.');
        }
      } else {
        return invalidPublication('Invalid knowledge note section.');
      }
    }
    const citations: Record<string, KnowledgeSourceRef> = {};
    for (const [key, selection] of Object.entries(draft.citations)) {
      if (!referenced.has(key)) return invalidPublication('Invalid knowledge note section.');
      let resolved: KnowledgeSourceRef | null;
      try {
        resolved = input.resolveSource(selection as KnowledgeSourceSelection);
      } catch {
        return invalidPublication('Invalid knowledge note section.');
      }
      if (!isWellFormedSourceRef(resolved)) {
        return invalidPublication('Invalid knowledge note section.');
      }
      citations[key] = resolved;
    }
    const cards: Record<string, number> = {};
    for (const cardId of entry.cardIds) cards[cardId] = input.cards[cardId]!;
    const connections: Record<string, number> = {};
    for (const connectionId of entry.connectionIds) connections[connectionId] = input.connections[connectionId]!;
    generated.set(entry.key, {
      id: entry.sectionId,
      title: entry.title,
      markdown: mapSectionLinks(draft.markdown, sectionIdByKey),
      cards,
      connections,
      citations,
    });
  }

  const sections: KnowledgeSection[] = [];
  for (const entry of plan.entries) {
    if (entry.disposition === 'retained') {
      sections.push(entry.section!);
    } else {
      sections.push(generated.get(entry.key)!);
    }
  }

  return {
    status: 'ok',
    note: {
      scope: plan.scope,
      sections,
      revision: input.previous ? input.previous.revision + 1 : 1,
      generatedAt: input.generatedAt,
    },
    entries: plan.entries,
    retainedEntries: plan.retainedEntries,
    changedEntries: plan.changedEntries,
    newEntries: plan.newEntries,
    uncoveredCardIds: [],
    uncoveredConnectionIds: [],
  };
}
