import { expect, test } from 'bun:test';
import {
  planKnowledgeNotePublication,
  publishKnowledgeNote,
  type KnowledgeNotePlanInput,
} from '../../src/knowledge/notePlan';
import type {
  KnowledgeNote,
  KnowledgeNotesPlanItem,
  KnowledgeNotesSectionDraft,
  KnowledgeScope,
  KnowledgeSection,
  KnowledgeSourceRef,
  KnowledgeSourceSelection,
} from '../../src/knowledge/types';

const GENERATED_AT = '2026-01-02T00:00:00.000Z';

function messageRef(messageId: string): Extract<KnowledgeSourceRef, { kind: 'message' }> {
  return { kind: 'message', chatId: 'chat-1', threadId: 'thread-1', messageId, version: 'v1' };
}

const HANDLE_REFS: Record<string, KnowledgeSourceRef> = {
  'h-q': messageRef('q'),
  'h-a': messageRef('a'),
  'h-r': messageRef('r'),
};

function resolveSource(selection: KnowledgeSourceSelection): KnowledgeSourceRef | null {
  return HANDLE_REFS[selection.handle] ?? null;
}

function section(
  id: string,
  title: string,
  markdown: string,
  cards: Record<string, number>,
  connections: Record<string, number> = {},
  citations: Record<string, KnowledgeSourceRef> = { c1: messageRef('q') },
): KnowledgeSection {
  return { id, title, markdown, cards, connections, citations };
}

function note(
  sections: KnowledgeSection[],
  scope: KnowledgeScope = { kind: 'project' },
  revision = 1,
): KnowledgeNote {
  return { scope, sections, revision, generatedAt: '2026-01-01T00:00:00.000Z' };
}

function item(
  key: string,
  title: string,
  cardIds: string[],
  connectionIds: string[] = [],
): KnowledgeNotesPlanItem {
  return { key, title, cardIds, connectionIds };
}

function draft(
  key: string,
  title: string,
  markdown: string,
  cardIds: string[],
  connectionIds: string[] = [],
  citations: Record<string, KnowledgeSourceSelection> = { c1: { handle: 'h-q' } },
): KnowledgeNotesSectionDraft {
  return { key, title, markdown, cardIds, connectionIds, citations };
}

function planInput(
  partial: Partial<KnowledgeNotePlanInput> & Pick<KnowledgeNotePlanInput, 'cards' | 'connections' | 'items'>,
): KnowledgeNotePlanInput {
  return {
    scope: { kind: 'project' },
    previous: null,
    newSectionIds: ['sec-1', 'sec-2', 'sec-3', 'sec-4'],
    ...partial,
  };
}

test('new eligible topics get Core-allocated IDs, current revisions, and mapped section links', () => {
  const items = [
    item('groups', 'Groups', ['card-1']),
    item('rings', 'Rings', ['card-2'], ['link-1']),
  ];
  const plan = planKnowledgeNotePublication(planInput({
    cards: { 'card-1': 2, 'card-2': 1 },
    connections: { 'link-1': 3 },
    items,
  }));
  expect(plan.status).toBe('ok');
  if (plan.status !== 'ok') return;
  expect(plan.entries.map((entry) => [entry.key, entry.disposition, entry.sectionId])).toEqual([
    ['groups', 'new', 'sec-1'],
    ['rings', 'new', 'sec-2'],
  ]);
  expect(plan.uncoveredCardIds).toEqual([]);
  expect(plan.uncoveredConnectionIds).toEqual([]);

  const result = publishKnowledgeNote({
    scope: { kind: 'project' },
    cards: { 'card-1': 2, 'card-2': 1 },
    connections: { 'link-1': 3 },
    previous: null,
    items,
    drafts: [
      draft('groups', 'Groups', 'Groups have an identity. [Source](#knowledge-source-c1)', ['card-1']),
      draft(
        'rings',
        'Rings',
        'Rings build on [Groups](#section-groups). [Source](#knowledge-source-c1)',
        ['card-2'],
        ['link-1'],
      ),
    ],
    newSectionIds: ['sec-1', 'sec-2'],
    generatedAt: GENERATED_AT,
    resolveSource,
  });
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') return;
  expect(result.note).toEqual({
    scope: { kind: 'project' },
    revision: 1,
    generatedAt: GENERATED_AT,
    sections: [
      {
        id: 'sec-1',
        title: 'Groups',
        markdown: 'Groups have an identity. [Source](#knowledge-source-c1)',
        cards: { 'card-1': 2 },
        connections: {},
        citations: { c1: messageRef('q') },
      },
      {
        id: 'sec-2',
        title: 'Rings',
        markdown: 'Rings build on [Groups](#section-sec-1). [Source](#knowledge-source-c1)',
        cards: { 'card-2': 1 },
        connections: { 'link-1': 3 },
        citations: { c1: messageRef('q') },
      },
    ],
  });
});

test('a stale dependency preserves the stable ID when a corrected draft replaces the section', () => {
  const previous = note([
    section('sec-1', 'Groups', 'Wrong text. [Source](#knowledge-source-c1)', { 'card-1': 1 }),
  ]);
  const items = [item('groups', 'Groups', ['card-1'])];
  const plan = planKnowledgeNotePublication(planInput({
    cards: { 'card-1': 2 },
    connections: {},
    items,
    previous,
    newSectionIds: [],
  }));
  expect(plan.status).toBe('ok');
  if (plan.status !== 'ok') return;
  expect(plan.entries).toEqual([
    {
      key: 'groups',
      title: 'Groups',
      cardIds: ['card-1'],
      connectionIds: [],
      disposition: 'changed',
      sectionId: 'sec-1',
    },
  ]);

  const result = publishKnowledgeNote({
    scope: { kind: 'project' },
    cards: { 'card-1': 2 },
    connections: {},
    previous,
    items,
    drafts: [draft('groups', 'Groups', 'Corrected text. [Source](#knowledge-source-c1)', ['card-1'])],
    newSectionIds: [],
    generatedAt: GENERATED_AT,
    resolveSource,
  });
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') return;
  expect(result.note.revision).toBe(2);
  expect(result.note.sections[0]).toEqual({
    id: 'sec-1',
    title: 'Groups',
    markdown: 'Corrected text. [Source](#knowledge-source-c1)',
    cards: { 'card-1': 2 },
    connections: {},
    citations: { c1: messageRef('q') },
  });
});

test('a changed plan retains exact fresh sections and generates only the new topic', () => {
  const groups = section('sec-1', 'Groups', 'Groups text. [Source](#knowledge-source-c1)', { 'card-1': 2 });
  const rings = section(
    'sec-2',
    'Rings',
    'Rings build on [Groups](#section-sec-1). [Source](#knowledge-source-c1)',
    { 'card-2': 1 },
  );
  const previous = note([groups, rings], { kind: 'project' }, 4);
  const items = [
    item('groups', 'Groups', ['card-1']),
    item('rings', 'Rings', ['card-2']),
    item('fields', 'Fields', ['card-3']),
  ];
  const plan = planKnowledgeNotePublication(planInput({
    cards: { 'card-1': 2, 'card-2': 1, 'card-3': 1 },
    connections: {},
    items,
    previous,
    newSectionIds: ['sec-new'],
  }));
  expect(plan.status).toBe('ok');
  if (plan.status !== 'ok') return;
  expect(plan.retainedEntries.map((entry) => entry.sectionId)).toEqual(['sec-1', 'sec-2']);
  expect(plan.newEntries.map((entry) => entry.sectionId)).toEqual(['sec-new']);

  const result = publishKnowledgeNote({
    scope: { kind: 'project' },
    cards: { 'card-1': 2, 'card-2': 1, 'card-3': 1 },
    connections: {},
    previous,
    items,
    drafts: [draft('fields', 'Fields', 'Fields text. [Source](#knowledge-source-c1)', ['card-3'])],
    newSectionIds: ['sec-new'],
    generatedAt: GENERATED_AT,
    resolveSource,
  });
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') return;
  expect(result.note.revision).toBe(5);
  expect(result.note.sections[0]).toBe(groups);
  expect(result.note.sections[1]).toBe(rings);
  expect(result.note.sections[2]?.id).toBe('sec-new');
});

test('a retained section with a dangling section anchor becomes changed', () => {
  const previous = note([
    section(
      'sec-1',
      'Groups',
      'See [Dropped](#section-sec-missing). [Source](#knowledge-source-c1)',
      { 'card-1': 2 },
    ),
  ]);
  const plan = planKnowledgeNotePublication(planInput({
    cards: { 'card-1': 2 },
    connections: {},
    items: [item('groups', 'Groups', ['card-1'])],
    previous,
    newSectionIds: [],
  }));
  expect(plan.status).toBe('ok');
  if (plan.status !== 'ok') return;
  expect(plan.entries[0]?.disposition).toBe('changed');
  expect(plan.entries[0]?.sectionId).toBe('sec-1');
});

test('duplicate dependency sets are disambiguated by stable title, and ambiguity is rejected', () => {
  const previous = note([
    section('sec-1', 'Groups', 'Groups text. [Source](#knowledge-source-c1)', { 'card-1': 1 }),
    section('sec-2', 'Alternative', 'Alternative text. [Source](#knowledge-source-c1)', { 'card-1': 1 }),
  ]);
  const matched = planKnowledgeNotePublication(planInput({
    cards: { 'card-1': 1 },
    connections: {},
    items: [item('groups', 'Groups', ['card-1'])],
    previous,
    newSectionIds: [],
  }));
  expect(matched.status).toBe('ok');
  if (matched.status === 'ok') {
    expect(matched.entries[0]).toMatchObject({ disposition: 'retained', sectionId: 'sec-1' });
  }

  const ambiguous = planKnowledgeNotePublication(planInput({
    cards: { 'card-1': 1 },
    connections: {},
    items: [item('other', 'Other', ['card-1'])],
    previous,
    newSectionIds: [],
  }));
  expect(ambiguous.status).toBe('invalid-output');
});

test('conflicting keys, shared dependencies, out-of-scope IDs, empty items, and incomplete coverage are rejected', () => {
  const base = { cards: { 'card-1': 1, 'card-2': 1 }, connections: { 'link-1': 1 } };
  expect(planKnowledgeNotePublication(planInput({
    ...base,
    items: [item('a', 'A', ['card-1']), item('a', 'A again', ['card-2'], ['link-1'])],
  })).status).toBe('invalid-output');
  expect(planKnowledgeNotePublication(planInput({
    ...base,
    items: [item('a', 'A', ['card-1']), item('b', 'B', ['card-1', 'card-2'], ['link-1'])],
  })).status).toBe('invalid-output');
  expect(planKnowledgeNotePublication(planInput({
    ...base,
    items: [item('a', 'A', ['card-1', 'card-9']), item('b', 'B', ['card-2'], ['link-1'])],
  })).status).toBe('invalid-output');
  expect(planKnowledgeNotePublication(planInput({
    ...base,
    items: [item('empty', 'Empty', [])],
  })).status).toBe('invalid-output');

  const incomplete = planKnowledgeNotePublication(planInput({
    ...base,
    items: [item('a', 'A', ['card-1'])],
  }));
  expect(incomplete.status).toBe('invalid-output');
  if (incomplete.status === 'invalid-output') {
    expect(incomplete.uncoveredCardIds).toEqual(['card-2']);
    expect(incomplete.uncoveredConnectionIds).toEqual(['link-1']);
  }
});

test('a previous note for another scope is rejected', () => {
  const previous = note(
    [section('sec-1', 'Groups', 'Groups text. [Source](#knowledge-source-c1)', { 'card-1': 1 })],
    { kind: 'card', cardId: 'card-1' },
  );
  expect(planKnowledgeNotePublication(planInput({
    cards: { 'card-1': 1 },
    connections: {},
    items: [item('groups', 'Groups', ['card-1'])],
    previous,
  })).status).toBe('invalid-output');
});

test('generated sections reject unknown section links, undefined or unreferenced citations, and unresolved handles', () => {
  const publish = (drafts: KnowledgeNotesSectionDraft[]) => publishKnowledgeNote({
    scope: { kind: 'project' },
    cards: { 'card-1': 1 },
    connections: {},
    previous: null,
    items: [item('groups', 'Groups', ['card-1'])],
    drafts,
    newSectionIds: ['sec-1'],
    generatedAt: GENERATED_AT,
    resolveSource,
  });

  expect(publish([draft(
    'groups', 'Groups',
    'See [Other](#section-unknown). [Source](#knowledge-source-c1)',
    ['card-1'],
  )]).status).toBe('invalid-output');
  expect(publish([draft(
    'groups', 'Groups',
    'See [Source](#knowledge-source-missing)',
    ['card-1'],
  )]).status).toBe('invalid-output');
  expect(publish([draft(
    'groups', 'Groups',
    'Text with no citation link.',
    ['card-1'],
    [],
    { c1: { handle: 'h-q' }, c2: { handle: 'h-a' } },
  )]).status).toBe('invalid-output');
  expect(publish([draft(
    'groups', 'Groups',
    'Text. [Source](#knowledge-source-c1)',
    ['card-1'],
    [],
    { c1: { handle: 'unknown-handle' } },
  )]).status).toBe('invalid-output');
  expect(publish([draft(
    'groups', 'Groups',
    'Text #section-groups outside a link. [Source](#knowledge-source-c1)',
    ['card-1'],
  )]).status).toBe('invalid-output');
  expect(publish([draft(
    'groups', 'Groups',
    'Text. [Source](#knowledge-source-c1)',
    ['card-2'],
  )]).status).toBe('invalid-output');
});

test('a card scope publishes one document for that scope only', () => {
  const result = publishKnowledgeNote({
    scope: { kind: 'card', cardId: 'card-1' },
    cards: { 'card-1': 1 },
    connections: {},
    previous: null,
    items: [item('groups', 'Groups', ['card-1'])],
    drafts: [draft('groups', 'Groups', 'Groups text. [Source](#knowledge-source-c1)', ['card-1'])],
    newSectionIds: ['sec-1'],
    generatedAt: GENERATED_AT,
    resolveSource,
  });
  expect(result.status).toBe('ok');
  if (result.status === 'ok') expect(result.note.scope).toEqual({ kind: 'card', cardId: 'card-1' });
});
