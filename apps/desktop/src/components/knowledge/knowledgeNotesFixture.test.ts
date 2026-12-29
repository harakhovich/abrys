import { describe, expect, it } from 'vitest';
import { resolveFixtureKnowledgeSource } from './knowledgeMapFixture';
import {
  fixtureKnowledgeNote,
  fixtureKnowledgeNoteScopeTitle,
  KNOWLEDGE_NOTES_FIXTURE_CARD_ID,
  type KnowledgeNotesFixtureScope,
} from './knowledgeNotesFixture';
import { resolveKnowledgeNotesSource } from './knowledgeNotesView';

describe('knowledge notes fixture', () => {
  it('provides project and card scopes with distinct sections', () => {
    const project = fixtureKnowledgeNote({ kind: 'project' }, false);
    const card = fixtureKnowledgeNote({ kind: 'card', cardId: KNOWLEDGE_NOTES_FIXTURE_CARD_ID }, false);
    expect(project.scope).toEqual({ kind: 'project' });
    expect(card.scope).toEqual({ kind: 'card', cardId: 'performance' });
    expect(project.sections.map((section) => section.id)).toEqual([
      'sec-incident-primary',
      'sec-intervention',
      'sec-release-calendar',
    ]);
    expect(card.sections.map((section) => section.id)).toEqual(['sec-performance-detail', 'sec-performance-context']);
    expect(fixtureKnowledgeNoteScopeTitle(card.scope)).toBe('Performance review');
    expect(fixtureKnowledgeNoteScopeTitle(project.scope)).toBeNull();
  });

  it('keeps the same citation key local to each card section', () => {
    const card = fixtureKnowledgeNote({ kind: 'card', cardId: KNOWLEDGE_NOTES_FIXTURE_CARD_ID }, false);
    const first = resolveKnowledgeNotesSource(card, 'sec-performance-detail', 'correction');
    const second = resolveKnowledgeNotesSource(card, 'sec-performance-context', 'correction');
    expect(first).toMatchObject({ kind: 'message', chatId: 'chat-b', messageId: 'message-b-1' });
    expect(second).toMatchObject({ kind: 'message', chatId: 'chat-c', messageId: 'message-c-1' });
  });

  it('resolves every citation through the shared fixture source check', () => {
    const scopes: readonly KnowledgeNotesFixtureScope[] = [
      { kind: 'project' },
      { kind: 'card', cardId: KNOWLEDGE_NOTES_FIXTURE_CARD_ID },
    ];
    for (const scope of scopes) {
      const note = fixtureKnowledgeNote(scope, false);
      for (const section of note.sections) {
        for (const ref of Object.values(section.citations)) {
          expect(resolveFixtureKnowledgeSource(ref).status).toBe('available');
        }
      }
    }
  });

  it('returns a refreshed revision with new text', () => {
    const project = fixtureKnowledgeNote({ kind: 'project' }, true);
    expect(project.revision).toBe(2);
    expect(project.sections[1]?.markdown).toContain('Weekly check-ins were agreed');
    const card = fixtureKnowledgeNote({ kind: 'card', cardId: KNOWLEDGE_NOTES_FIXTURE_CARD_ID }, true);
    expect(card.revision).toBe(2);
    expect(card.sections[0]?.markdown).toContain('Weekly check-ins were agreed');
  });
});
