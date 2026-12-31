import type { KnowledgeNote, KnowledgeSection, KnowledgeSourceRef } from '@abrys/core';
import { describe, expect, it } from 'vitest';
import {
  createKnowledgeNotesReturnState,
  knowledgeNotesActiveSectionId,
  knowledgeNotesCitationHref,
  knowledgeNotesScopeKey,
  knowledgeNotesSectionById,
  knowledgeNotesSectionHref,
  knowledgeNotesSourceOpenRequest,
  parseKnowledgeNotesAnchor,
  resolveKnowledgeNotesCitation,
  resolveKnowledgeNotesSource,
  restoreKnowledgeNotesReturnState,
} from './knowledgeNotesView';

const messageB1: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-b',
  threadId: 'thread-b',
  messageId: 'message-b-1',
  version: 'message-b-1-v1',
};
const messageC1: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-c',
  threadId: 'thread-c',
  messageId: 'message-c-1',
  version: 'message-c-1-v1',
};

function section(id: string, citations: Readonly<Record<string, KnowledgeSourceRef>>): KnowledgeSection {
  return { id, title: id, markdown: 'Text.', cards: {}, connections: {}, citations };
}

const note: KnowledgeNote = {
  scope: { kind: 'card', cardId: 'performance' },
  revision: 1,
  generatedAt: '2026-12-29T18:30:00.000Z',
  sections: [section('detail', { correction: messageB1 }), section('context', { correction: messageC1 })],
};

describe('parseKnowledgeNotesAnchor', () => {
  it('parses source and section anchors and builds their hrefs', () => {
    expect(parseKnowledgeNotesAnchor('#knowledge-source-correction')).toEqual({ kind: 'source', key: 'correction' });
    expect(parseKnowledgeNotesAnchor('#section-detail')).toEqual({ kind: 'section', sectionId: 'detail' });
    expect(knowledgeNotesCitationHref('correction')).toBe('#knowledge-source-correction');
    expect(knowledgeNotesSectionHref('detail')).toBe('#section-detail');
  });

  it('rejects empty, unsafe, and unrelated hrefs', () => {
    expect(parseKnowledgeNotesAnchor('#knowledge-source-')).toBeNull();
    expect(parseKnowledgeNotesAnchor('#section-')).toBeNull();
    expect(parseKnowledgeNotesAnchor('#knowledge-source-../x')).toBeNull();
    expect(parseKnowledgeNotesAnchor('#other')).toBeNull();
    expect(parseKnowledgeNotesAnchor('https://example.test/')).toBeNull();
    expect(parseKnowledgeNotesAnchor(null)).toBeNull();
    expect(parseKnowledgeNotesAnchor(undefined)).toBeNull();
  });
});

describe('citation resolution stays local to one section', () => {
  it('resolves the same key differently in different sections', () => {
    expect(resolveKnowledgeNotesSource(note, 'detail', 'correction')).toEqual(messageB1);
    expect(resolveKnowledgeNotesSource(note, 'context', 'correction')).toEqual(messageC1);
  });

  it('returns null for a missing section, key, or prototype name', () => {
    expect(resolveKnowledgeNotesSource(note, 'missing', 'correction')).toBeNull();
    expect(resolveKnowledgeNotesSource(note, 'detail', 'missing')).toBeNull();
    expect(resolveKnowledgeNotesSource(null, 'detail', 'correction')).toBeNull();
    const first = knowledgeNotesSectionById(note, 'detail');
    expect(first && resolveKnowledgeNotesCitation(first, 'toString')).toBeNull();
    expect(knowledgeNotesSectionById(note, 'missing')).toBeNull();
  });
});

describe('knowledge notes return state', () => {
  it('creates a copied state and clamps a bad scroll offset', () => {
    const state = createKnowledgeNotesReturnState({
      projectId: 'fixture-interview',
      scope: { kind: 'card', cardId: 'performance' },
      sectionId: 'context',
      scrollOffset: -5,
    });
    expect(state).toEqual({
      projectId: 'fixture-interview',
      scope: { kind: 'card', cardId: 'performance' },
      sectionId: 'context',
      scrollOffset: 0,
    });
    expect(state.scope).not.toBe(note.scope);
  });

  it('restores only the same project, scope, and section', () => {
    const state = createKnowledgeNotesReturnState({
      projectId: 'fixture-interview',
      scope: { kind: 'card', cardId: 'performance' },
      sectionId: 'context',
      scrollOffset: 42,
    });
    expect(restoreKnowledgeNotesReturnState('fixture-interview', { kind: 'card', cardId: 'performance' }, note, state)).toEqual(state);
    expect(restoreKnowledgeNotesReturnState('other', { kind: 'card', cardId: 'performance' }, note, state)).toBeNull();
    expect(restoreKnowledgeNotesReturnState('fixture-interview', { kind: 'project' }, note, state)).toBeNull();
    expect(restoreKnowledgeNotesReturnState('fixture-interview', { kind: 'card', cardId: 'performance' }, null, state)).toBeNull();
    expect(
      restoreKnowledgeNotesReturnState(
        'fixture-interview',
        { kind: 'card', cardId: 'performance' },
        note,
        createKnowledgeNotesReturnState({ projectId: 'fixture-interview', scope: { kind: 'card', cardId: 'performance' }, sectionId: 'missing', scrollOffset: 1 }),
      ),
    ).toBeNull();
  });

  it('builds an open request only when the reference has a locator', () => {
    const returnState = createKnowledgeNotesReturnState({
      projectId: 'fixture-interview',
      scope: { kind: 'card', cardId: 'performance' },
      sectionId: 'detail',
      scrollOffset: 7,
    });
    expect(knowledgeNotesSourceOpenRequest('fixture-interview', messageB1, returnState)).toEqual({
      projectId: 'fixture-interview',
      ref: messageB1,
      locator: { kind: 'message', chatId: 'chat-b', threadId: 'thread-b', messageId: 'message-b-1' },
      returnState,
    });
    expect(
      knowledgeNotesSourceOpenRequest('fixture-interview', {
        kind: 'message',
        chatId: null,
        threadId: 'reader-1',
        messageId: 'reader-message-1',
        version: 'v1',
      }, returnState),
    ).toBeNull();
  });

  it('keeps an existing active section and falls back to the first section', () => {
    expect(knowledgeNotesActiveSectionId(note, 'context')).toBe('context');
    expect(knowledgeNotesActiveSectionId(note, 'missing')).toBe('detail');
    expect(knowledgeNotesActiveSectionId(note, null)).toBe('detail');
    expect(knowledgeNotesActiveSectionId(null, 'detail')).toBeNull();
    expect(knowledgeNotesScopeKey({ kind: 'project' })).toBe('project');
    expect(knowledgeNotesScopeKey({ kind: 'card', cardId: 'performance' })).toBe('card/performance');
  });
});
