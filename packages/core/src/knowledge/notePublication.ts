import { ulid } from '../domain/ulid';
import type { KnowledgeSourceResolver } from './graph';
import type { KnowledgeNote, KnowledgeNotesSectionDraft, KnowledgeSection, KnowledgeSourceRef } from './types';

const keyPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const linkPattern = /\[[^\]\n]*\]\(([^)\s]+)\)/g;
const anchorPattern = /#(?:knowledge-source|section)-[A-Za-z0-9_-]+/g;

function invalidNotes(): never {
  throw new Error('Invalid knowledge notes.');
}

/** Check the section and its citations before preview or publication. */
export function prepareProjectNotesSection(
  draft: KnowledgeNotesSectionDraft,
  resolveSource: KnowledgeSourceResolver,
  resolveSection: (key: string) => string | undefined,
) {
  if (!draft.markdown.trim() || draft.markdown.length > 8000 || /\{\{|\}\}/.test(draft.markdown)) return invalidNotes();
  const citations: [string, KnowledgeSourceRef][] = [];
  for (const [key, selection] of Object.entries(draft.citations)) {
    if (!keyPattern.test(key)) return invalidNotes();
    const resolved = resolveSource(selection);
    if (!resolved) return invalidNotes();
    citations.push([key, resolved]);
  }
  const cited = new Set<string>();
  const allowedAnchors = new Set<number>();
  const markdown = draft.markdown.replace(linkPattern, (link: string, href: string, offset: number) => {
    const start = link.length - href.length - 1;
    allowedAnchors.add(offset + start);
    if (href.startsWith('#knowledge-source-')) {
      const key = href.slice('#knowledge-source-'.length);
      if (!Object.hasOwn(draft.citations, key)) return invalidNotes();
      cited.add(key);
      return link;
    }
    if (!href.startsWith('#section-')) return invalidNotes();
    const target = resolveSection(href.slice('#section-'.length));
    if (!target) return invalidNotes();
    return `${link.slice(0, start)}#section-${target})`;
  });
  if (!cited.size || cited.size !== citations.length ||
    [...draft.markdown.matchAll(anchorPattern)].some(({ index }) => !allowedAnchors.has(index))) return invalidNotes();
  return { markdown, citations: Object.fromEntries(citations) };
}

/** Validate the full document and replace temporary internal links with stored section IDs. */
export function assembleProjectNotes(
  drafts: readonly KnowledgeNotesSectionDraft[],
  previous: KnowledgeNote | null,
  generatedAt: string,
  resolveSource: KnowledgeSourceResolver,
): KnowledgeNote {
  if (!drafts.length) return invalidNotes();
  const previousByTitle = new Map(previous?.sections.map(({ title, id }) => [title, id]));
  const usedIds = new Set<string>();
  const byKey = new Map<string, string>();
  for (const { key, title } of drafts) {
    if (!keyPattern.test(key) || byKey.has(key) || !title.trim() || title.length > 160) return invalidNotes();
    const previousId = previousByTitle.get(title);
    const id = previousId && !usedIds.has(previousId) ? previousId : ulid();
    byKey.set(key, id);
    usedIds.add(id);
  }
  const sections = drafts.map((draft): KnowledgeSection => {
    const id = byKey.get(draft.key);
    if (!id) return invalidNotes();
    return { id, title: draft.title, cards: {}, connections: {},
      ...prepareProjectNotesSection(draft, resolveSource, (key) => byKey.get(key)) };
  });
  return { scope: { kind: 'project' }, sections, revision: (previous?.revision ?? 0) + 1, generatedAt };
}
