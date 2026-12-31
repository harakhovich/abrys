import type {
  KnowledgeErrorCode,
  KnowledgeNote,
  KnowledgeNoteStatus,
  KnowledgeScope,
  KnowledgeSection,
  KnowledgeSourceRef,
} from '@abrys/core';
import {
  knowledgeSourceOpenRequest,
  sameKnowledgeSourceRef,
  type KnowledgeSourceOpenRequest,
} from './knowledgeMapSources';

/**
 * Pure rules for the knowledge notes reader.
 *
 * These functions read no database, context, or engine.
 * They accept only a KnowledgeNote DTO, a scope, or a
 * source reference. The view supplies the reading
 * position. The app boundary supplies source checks.
 */

export type { KnowledgeErrorCode, KnowledgeNoteStatus };

/** State to restore after a source visit. */
export type KnowledgeNotesReturnState = Readonly<{
  projectId: string;
  scope: KnowledgeScope;
  sectionId: string | null;
  scrollOffset: number;
  sectionOffset?: number;
}>;

/** One request to open a verified source, with the note state to restore. */
export type KnowledgeNotesSourceOpenRequest = KnowledgeSourceOpenRequest &
  Readonly<{ returnState: KnowledgeNotesReturnState }>;

/** One anchor inside a published note section. */
export type KnowledgeNotesAnchor =
  | Readonly<{ kind: 'source'; key: string }>
  | Readonly<{ kind: 'section'; sectionId: string }>;

const ANCHOR_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

function isAnchorId(value: string): boolean {
  return value.length > 0 && value.length <= 64 && ANCHOR_ID_PATTERN.test(value);
}

export function copyKnowledgeScope(scope: KnowledgeScope): KnowledgeScope {
  return scope.kind === 'project' ? { kind: 'project' } : { kind: 'card', cardId: scope.cardId };
}

export function sameKnowledgeScope(left: KnowledgeScope, right: KnowledgeScope): boolean {
  if (left.kind === 'project' || right.kind === 'project') return left.kind === right.kind;
  return left.cardId === right.cardId;
}

/** The client key for one scope. It separates project and card notes. */
export function knowledgeNotesScopeKey(scope: KnowledgeScope): string {
  return scope.kind === 'project' ? 'project' : `card/${scope.cardId}`;
}

/** The href for one section anchor. */
export function knowledgeNotesSectionHref(sectionId: string): string {
  return `#section-${sectionId}`;
}

/** The href for one citation anchor. The key is local to one section. */
export function knowledgeNotesCitationHref(key: string): string {
  return `#knowledge-source-${key}`;
}

/**
 * Parse one note anchor. Returns null for every other
 * href, including an empty key or section id.
 */
export function parseKnowledgeNotesAnchor(href: string | null | undefined): KnowledgeNotesAnchor | null {
  if (href === null || href === undefined) return null;
  if (href.startsWith('#knowledge-source-')) {
    const key = href.slice('#knowledge-source-'.length);
    return isAnchorId(key) ? { kind: 'source', key } : null;
  }
  if (href.startsWith('#section-')) {
    const sectionId = href.slice('#section-'.length);
    return isAnchorId(sectionId) ? { kind: 'section', sectionId } : null;
  }
  return null;
}

export function knowledgeNotesSectionById(
  note: KnowledgeNote | null,
  sectionId: string,
): KnowledgeSection | null {
  if (!note) return null;
  return note.sections.find((section) => section.id === sectionId) ?? null;
}

/**
 * Resolve one citation key in one section only. The
 * same key in another section does not resolve here.
 * A key inherited from Object.prototype does not count.
 */
export function resolveKnowledgeNotesCitation(section: KnowledgeSection, key: string): KnowledgeSourceRef | null {
  if (!Object.hasOwn(section.citations, key)) return null;
  return section.citations[key] ?? null;
}

/** Resolve a citation by the section that contains the link. */
export function resolveKnowledgeNotesSource(
  note: KnowledgeNote | null,
  sectionId: string,
  key: string,
): KnowledgeSourceRef | null {
  const section = knowledgeNotesSectionById(note, sectionId);
  return section ? resolveKnowledgeNotesCitation(section, key) : null;
}

/** Keep the requested section when it exists. Use the first section otherwise. */
export function knowledgeNotesActiveSectionId(
  note: KnowledgeNote | null,
  requestedSectionId: string | null,
): string | null {
  if (!note || note.sections.length === 0) return null;
  if (requestedSectionId && note.sections.some((section) => section.id === requestedSectionId)) {
    return requestedSectionId;
  }
  return note.sections[0]?.id ?? null;
}

export function isKnowledgeNotesSectionStale(
  staleSectionIds: readonly string[],
  sectionId: string,
): boolean {
  return staleSectionIds.includes(sectionId);
}

/** Build a return state. A bad scroll offset becomes zero. */
export function createKnowledgeNotesReturnState(input: Readonly<{
  projectId: string;
  scope: KnowledgeScope;
  sectionId: string | null;
  scrollOffset: number;
  sectionOffset?: number;
}>): KnowledgeNotesReturnState {
  return {
    projectId: input.projectId,
    scope: copyKnowledgeScope(input.scope),
    sectionId: input.sectionId && input.sectionId.length > 0 ? input.sectionId : null,
    ...(input.sectionOffset !== undefined && Number.isFinite(input.sectionOffset) ? { sectionOffset: input.sectionOffset } : {}),
    scrollOffset: Number.isFinite(input.scrollOffset) && input.scrollOffset > 0 ? input.scrollOffset : 0,
  };
}

/**
 * Restore a return state against one note. Returns null
 * when the project, the scope, or the section differs.
 */
export function restoreKnowledgeNotesReturnState(
  projectId: string,
  scope: KnowledgeScope,
  note: KnowledgeNote | null,
  state: KnowledgeNotesReturnState,
): KnowledgeNotesReturnState | null {
  if (state.projectId !== projectId) return null;
  if (!sameKnowledgeScope(state.scope, scope)) return null;
  if (!note) return null;
  if (state.sectionId && !note.sections.some((section) => section.id === state.sectionId)) return null;
  return createKnowledgeNotesReturnState({
    projectId,
    scope: copyKnowledgeScope(scope),
    sectionId: state.sectionId,
    scrollOffset: state.scrollOffset,
    sectionOffset: state.sectionOffset,
  });
}

/**
 * Build one open request from one verified reference.
 * Returns null when the reference has no usable locator.
 */
export function knowledgeNotesSourceOpenRequest(
  projectId: string,
  ref: KnowledgeSourceRef,
  returnState: KnowledgeNotesReturnState,
): KnowledgeNotesSourceOpenRequest | null {
  const request = knowledgeSourceOpenRequest(projectId, ref);
  if (!request) return null;
  return {
    projectId: request.projectId,
    ref: request.ref,
    locator: request.locator,
    returnState: createKnowledgeNotesReturnState({
      projectId: returnState.projectId,
      scope: returnState.scope,
      sectionId: returnState.sectionId,
      scrollOffset: returnState.scrollOffset,
      sectionOffset: returnState.sectionOffset,
    }),
  };
}

export function knowledgeNotesCitationNumbers(note: KnowledgeNote | null) {
  const sources: KnowledgeSourceRef[] = [];
  const sections = new Map<string, ReadonlyMap<string, number>>();
  for (const section of note?.sections ?? []) {
    const numbered = new Map<string, number>();
    const ordered = Object.entries(section.citations)
      .map(([key, ref]) => ({ key, ref, offset: section.markdown.indexOf(knowledgeNotesCitationHref(key)) }))
      .filter(({ offset }) => offset >= 0)
      .sort((left, right) => left.offset - right.offset);
    for (const { key, ref } of ordered) {
      let index = sources.findIndex((source) => sameKnowledgeSourceRef(source, ref));
      if (index < 0) {
        index = sources.length;
        sources.push(ref);
      }
      numbered.set(key, index + 1);
    }
    sections.set(section.id, numbered);
  }
  return sections;
}
