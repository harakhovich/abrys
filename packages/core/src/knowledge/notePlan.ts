import { z } from 'zod';
import type { KnowledgeSourceResolver } from './graph';
import type {
  KnowledgeError,
  KnowledgeNote,
  KnowledgeNotesPlanItem,
  KnowledgeNotesSectionDraft,
  KnowledgeScope,
  KnowledgeSection,
  KnowledgeSourceRef,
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
 *
 * Shape checks run through zod schemas at the boundary.
 * Domain rules below run only on parsed concrete values.
 */

export type KnowledgeNotePlanInput = Readonly<{
  scope: KnowledgeScope;
  cards: Readonly<Record<string, number>>;
  connections: Readonly<Record<string, number>>;
  previous?: KnowledgeNote | null;
  refreshSectionIds?: readonly string[];
  sourceBased?: boolean;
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
  refreshSectionIds?: readonly string[];
  sourceBased?: boolean;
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

function nonBlank(maxLength: number) {
  return z.string().max(maxLength).refine((value) => value.trim().length > 0);
}

const keySchema = z.string().min(1).max(64).regex(KEY_PATTERN);
const revisionSchema = z.number().int().safe().min(1);
const revisionMapSchema = z.record(z.string().min(1), revisionSchema);
const spanSchema = z
  .object({ start: z.number().int().safe().min(0), end: z.number().int().safe().min(0) })
  .strict()
  .refine((span) => span.end > span.start);

const sourceRefSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('message'),
      chatId: z.string().min(1).nullable(),
      documentMaterialId: z.string().min(1).optional(),
      threadId: nonBlank(160),
      messageId: nonBlank(160),
      version: nonBlank(160),
      span: spanSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('passage'),
      materialId: nonBlank(160),
      version: nonBlank(160),
      page: z.number().int().safe().min(1),
      span: spanSchema,
    })
    .strict(),
]);

const scopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project') }).strict(),
  z.object({ kind: z.literal('card'), cardId: nonBlank(160) }).strict(),
]);

const planItemSchema = z
  .object({
    key: keySchema,
    title: nonBlank(160),
    cardIds: z.array(nonBlank(160)),
    connectionIds: z.array(nonBlank(160)),
  })
  .strict();

const selectionSchema = z
  .object({
    handle: nonBlank(160),
    quote: nonBlank(4000).optional(),
  })
  .strict();

const draftSchema = z
  .object({
    key: keySchema,
    title: nonBlank(160),
    markdown: nonBlank(8000),
    cardIds: z.array(nonBlank(160)),
    connectionIds: z.array(nonBlank(160)),
    citations: z.record(keySchema, selectionSchema),
  })
  .strict()
  .refine((draft) => Object.keys(draft.citations).length > 0);

const sectionSchema = z
  .object({
    id: nonBlank(160),
    title: nonBlank(160),
    markdown: z.string(),
    cards: revisionMapSchema,
    connections: revisionMapSchema,
    citations: z.record(keySchema, sourceRefSchema),
  })
  .strict();

const previousNoteSchema = z
  .object({
    scope: scopeSchema,
    sections: z.array(sectionSchema),
    revision: revisionSchema,
    generatedAt: z.string().min(1).refine((value) => !Number.isNaN(Date.parse(value))),
  })
  .strict();

const planInputSchema = z
  .object({
    scope: scopeSchema,
    cards: revisionMapSchema,
    connections: revisionMapSchema,
    previous: previousNoteSchema.nullable().optional(),
    refreshSectionIds: z.array(nonBlank(160)).optional(),
    sourceBased: z.boolean().optional(),
    items: z.array(planItemSchema),
    newSectionIds: z.array(nonBlank(160)),
  })
  .strict();

const publicationInputSchema = z
  .object({
    scope: scopeSchema,
    cards: revisionMapSchema,
    connections: revisionMapSchema,
    previous: previousNoteSchema.nullable().optional(),
    refreshSectionIds: z.array(nonBlank(160)).optional(),
    sourceBased: z.boolean().optional(),
    items: z.array(planItemSchema),
    drafts: z.array(draftSchema),
    newSectionIds: z.array(nonBlank(160)),
    generatedAt: z.string().min(1).refine((value) => !Number.isNaN(Date.parse(value))),
  })
  .strict();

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

function isKey(value: string): boolean {
  return value.length > 0 && value.length <= 64 && KEY_PATTERN.test(value);
}

function isNonBlankText(value: string, maxLength: number): boolean {
  return value.trim().length > 0 && value.length <= maxLength;
}

function copyScope(scope: KnowledgeScope): KnowledgeScope {
  return scope.kind === 'project' ? { kind: 'project' } : { kind: 'card', cardId: scope.cardId };
}

function scopeEquals(left: KnowledgeScope, right: KnowledgeScope): boolean {
  if (left.kind !== right.kind) return false;
  return left.kind === 'project' || (right.kind === 'card' && left.cardId === right.cardId);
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
    const href = match[1];
    if (href === undefined) continue;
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
  if (!isNonBlankText(section.markdown, 8000)) return false;
  if (section.markdown.includes('{{') || section.markdown.includes('}}')) return false;
  const citationKeys = Object.keys(section.citations);
  if (citationKeys.length === 0 || citationKeys.some((key) => !isKey(key))) return false;
  if (Object.values(section.citations).some((ref) => !sourceRefSchema.safeParse(ref).success)) return false;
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

export function planKnowledgeNotePublication(input: KnowledgeNotePlanInput): KnowledgeNotePlanResult {
  const parsed = planInputSchema.safeParse(input);
  if (!parsed.success) return invalidPlan('Invalid knowledge note plan.');
  const { scope, cards, connections, items, newSectionIds, refreshSectionIds, sourceBased } = parsed.data;
  const refresh = new Set(refreshSectionIds);
  if (sourceBased && (scope.kind !== 'project' || Object.keys(cards).length || Object.keys(connections).length)) {
    return invalidPlan('Invalid source-based note plan.');
  }

  const checkedItems: KnowledgeNotesPlanItem[] = [];
  const seenKeys = new Set<string>();
  const coveredCards = new Set<string>();
  const coveredConnections = new Set<string>();
  for (const item of items) {
    if (seenKeys.has(item.key)) return invalidPlan('Invalid knowledge note plan.');
    seenKeys.add(item.key);
    if (hasDuplicates(item.cardIds) || hasDuplicates(item.connectionIds)) {
      return invalidPlan('Invalid knowledge note plan.');
    }
    if (!sourceBased && item.cardIds.length === 0 && item.connectionIds.length === 0) {
      return invalidPlan('Invalid knowledge note plan.');
    }
    for (const cardId of item.cardIds) {
      if (!Object.hasOwn(cards, cardId)) return invalidPlan('Invalid knowledge note plan.');
      if (coveredCards.has(cardId)) return invalidPlan('Invalid knowledge note plan.');
      coveredCards.add(cardId);
    }
    for (const connectionId of item.connectionIds) {
      if (!Object.hasOwn(connections, connectionId)) return invalidPlan('Invalid knowledge note plan.');
      if (coveredConnections.has(connectionId)) return invalidPlan('Invalid knowledge note plan.');
      coveredConnections.add(connectionId);
    }
    checkedItems.push({
      key: item.key,
      title: item.title,
      cardIds: [...item.cardIds],
      connectionIds: [...item.connectionIds],
    });
  }

  const uncoveredCardIds = Object.keys(cards).filter((id) => !coveredCards.has(id));
  const uncoveredConnectionIds = Object.keys(connections).filter((id) => !coveredConnections.has(id));
  if (uncoveredCardIds.length > 0 || uncoveredConnectionIds.length > 0) {
    return invalidPlan('Invalid knowledge note plan.', uncoveredCardIds, uncoveredConnectionIds);
  }

  // Zod proved the shape. Keep the caller objects so a retained
  // section stays the exact old object, not a reparsed copy.
  const previous: KnowledgeNote | null = input.previous ?? null;
  if (previous) {
    if (!scopeEquals(previous.scope, scope)) {
      return invalidPlan('Invalid knowledge note plan.');
    }
    const previousIdsSeen = new Set<string>();
    for (const section of previous.sections) {
      if (previousIdsSeen.has(section.id)) return invalidPlan('Invalid knowledge note plan.');
      previousIdsSeen.add(section.id);
    }
  }

  const previousSections = previous?.sections ?? [];
  const previousIds = new Set(previousSections.map((section) => section.id));

  type Match = { item: KnowledgeNotesPlanItem; matched: KnowledgeSection | null };
  const matches: Match[] = [];
  const matchedIds = new Set<string>();
  for (const item of checkedItems) {
    if (sourceBased) {
      const byTitle = previousSections.filter((section) => section.title === item.title);
      const match = byTitle.length === 1 ? byTitle[0] : undefined;
      const matched = match && !matchedIds.has(match.id) ? match : null;
      if (matched) matchedIds.add(matched.id);
      matches.push({ item, matched });
      continue;
    }
    const candidates = previousSections.filter((section) => (
      dependencySetKey(Object.keys(section.cards), Object.keys(section.connections))
      === dependencySetKey(item.cardIds, item.connectionIds)
    ));
    if (candidates.length === 0) {
      matches.push({ item, matched: null });
      continue;
    }
    if (candidates.length === 1) {
      const matched = candidates[0];
      if (matched === undefined) return invalidPlan('Invalid knowledge note plan.');
      matches.push({ item, matched });
      continue;
    }
    const byTitle = candidates.filter((section) => section.title === item.title);
    const matched = byTitle.length === 1 ? byTitle[0] : undefined;
    if (matched === undefined) return invalidPlan('Invalid knowledge note plan.');
    matches.push({ item, matched });
  }

  const sectionIdByKey = new Map<string, string>();
  const usedNewIds = new Set<string>();
  let poolIndex = 0;
  for (const { item, matched } of matches) {
    if (matched) {
      sectionIdByKey.set(item.key, matched.id);
      continue;
    }
    const allocated = newSectionIds[poolIndex];
    poolIndex += 1;
    if (allocated === undefined || usedNewIds.has(allocated) || previousIds.has(allocated)) {
      return invalidPlan('Invalid knowledge note plan.');
    }
    usedNewIds.add(allocated);
    sectionIdByKey.set(item.key, allocated);
  }

  const sectionIds = new Set(sectionIdByKey.values());
  const entries: KnowledgeNotePlanEntry[] = [];
  for (const { item, matched } of matches) {
    const sectionId = sectionIdByKey.get(item.key);
    if (sectionId === undefined) return invalidPlan('Invalid knowledge note plan.');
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
    const fresh = item.cardIds.every((id) => matched.cards[id] === cards[id])
      && item.connectionIds.every((id) => matched.connections[id] === connections[id]);
    const retained = !sourceBased && fresh && !refresh.has(matched.id)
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
    scope: copyScope(scope),
    entries,
    retainedEntries: entries.filter((entry) => entry.disposition === 'retained'),
    changedEntries: entries.filter((entry) => entry.disposition === 'changed'),
    newEntries: entries.filter((entry) => entry.disposition === 'new'),
    uncoveredCardIds: [],
    uncoveredConnectionIds: [],
  };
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
  if (!input || typeof input !== 'object') return invalidPublication('Invalid knowledge note section.');
  const { resolveSource, ...rest } = input;
  if (typeof resolveSource !== 'function') return invalidPublication('Invalid knowledge note section.');
  const parsed = publicationInputSchema.safeParse(rest);
  if (!parsed.success) return invalidPublication('Invalid knowledge note section.');
  const { scope, cards, connections, items, drafts, newSectionIds, generatedAt } = parsed.data;

  const plan = planKnowledgeNotePublication({
    scope,
    cards,
    connections,
    previous: input.previous ?? null,
    refreshSectionIds: input.refreshSectionIds,
    sourceBased: input.sourceBased,
    items,
    newSectionIds,
  });
  if (plan.status !== 'ok') {
    return {
      status: 'invalid-output',
      error: plan.error,
      uncoveredCardIds: plan.uncoveredCardIds,
      uncoveredConnectionIds: plan.uncoveredConnectionIds,
    };
  }

  const needed = plan.entries.filter((entry) => entry.disposition !== 'retained');
  if (drafts.length !== needed.length) {
    return invalidPublication('Invalid knowledge note section.');
  }
  const draftByKey = new Map<string, KnowledgeNotesSectionDraft>();
  for (const draft of drafts) {
    if (draftByKey.has(draft.key)) return invalidPublication('Invalid knowledge note section.');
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
        resolved = resolveSource(selection);
      } catch {
        return invalidPublication('Invalid knowledge note section.');
      }
      if (!resolved || !sourceRefSchema.safeParse(resolved).success) {
        return invalidPublication('Invalid knowledge note section.');
      }
      citations[key] = resolved;
    }
    const sectionCards: Record<string, number> = {};
    for (const cardId of entry.cardIds) {
      const revision = cards[cardId];
      if (revision === undefined) return invalidPublication('Invalid knowledge note section.');
      sectionCards[cardId] = revision;
    }
    const sectionConnections: Record<string, number> = {};
    for (const connectionId of entry.connectionIds) {
      const revision = connections[connectionId];
      if (revision === undefined) return invalidPublication('Invalid knowledge note section.');
      sectionConnections[connectionId] = revision;
    }
    generated.set(entry.key, {
      id: entry.sectionId,
      title: entry.title,
      markdown: mapSectionLinks(draft.markdown, sectionIdByKey),
      cards: sectionCards,
      connections: sectionConnections,
      citations,
    });
  }

  const sections: KnowledgeSection[] = [];
  for (const entry of plan.entries) {
    if (entry.disposition === 'retained') {
      if (!entry.section) return invalidPublication('Invalid knowledge note section.');
      sections.push(entry.section);
    } else {
      const generatedSection = generated.get(entry.key);
      if (!generatedSection) return invalidPublication('Invalid knowledge note section.');
      sections.push(generatedSection);
    }
  }

  const revision = input.previous ? input.previous.revision + 1 : 1;
  if (!Number.isSafeInteger(revision)) return invalidPublication('Invalid knowledge note section.');
  return {
    status: 'ok',
    note: {
      scope: plan.scope,
      sections,
      revision,
      generatedAt,
    },
    entries: plan.entries,
    retainedEntries: plan.retainedEntries,
    changedEntries: plan.changedEntries,
    newEntries: plan.newEntries,
    uncoveredCardIds: [],
    uncoveredConnectionIds: [],
  };
}
