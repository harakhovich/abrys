import type { KnowledgeNote, KnowledgeScope, KnowledgeSourceRef } from '@abrys/core';
import { KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID } from './knowledgeMapFixture';

/**
 * Synthetic notes for the development fixture only.
 *
 * The data lives in memory. It writes no database rows
 * and calls no core operation or engine. The source
 * references match the map fixture so the shared
 * fixture source check resolves every citation.
 */

const messageA1Span: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-a',
  threadId: 'thread-a',
  messageId: 'message-a-1',
  version: 'message-a-1-v2',
  span: { start: 0, end: 42 },
};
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
const passageRelease: KnowledgeSourceRef = {
  kind: 'passage',
  materialId: 'fixture-material-release',
  version: 'fixture-material-release-v1',
  page: 3,
  span: { start: 0, end: 48 },
};

export const KNOWLEDGE_NOTES_FIXTURE_PROJECT_ID = KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID;
export const KNOWLEDGE_NOTES_FIXTURE_CARD_ID = 'performance';
export const KNOWLEDGE_NOTES_FIXTURE_CARD_TITLE = 'Performance review';

export type KnowledgeNotesFixtureScope =
  | Readonly<{ kind: 'project' }>
  | Readonly<{ kind: 'card'; cardId: typeof KNOWLEDGE_NOTES_FIXTURE_CARD_ID }>;

const projectNoteInitial: KnowledgeNote = {
  scope: { kind: 'project' },
  revision: 1,
  generatedAt: '2026-12-29T18:00:00.000Z',
  sections: [
    {
      id: 'sec-incident-primary',
      title: 'The feature flag incident',
      markdown:
        'Tenure was first stated as twelve months. [Initial account](#knowledge-source-initial) The tenure was corrected to about nine months. [Correction](#knowledge-source-correction) The outcome remains unknown.',
      cards: { performance: 2 },
      connections: {},
      citations: { initial: messageA1Span, correction: messageB1 },
    },
    {
      id: 'sec-intervention',
      title: 'Timing of intervention',
      markdown:
        'This section links to the primary incident account. [Incident](#section-sec-incident-primary) The manager waited too long to intervene. [Intervention](#knowledge-source-late)',
      cards: { intervention: 1 },
      connections: { 'connection-incident': 1 },
      citations: { late: messageC1 },
    },
    {
      id: 'sec-release-calendar',
      title: 'Release calendar',
      markdown:
        'The release calendar moved after the feature flag incident. [Calendar](#knowledge-source-calendar)',
      cards: { release: 1 },
      connections: {},
      citations: { calendar: passageRelease },
    },
  ],
};

const projectNoteRefreshed: KnowledgeNote = {
  ...projectNoteInitial,
  revision: 2,
  generatedAt: '2026-12-29T21:00:00.000Z',
  sections: projectNoteInitial.sections.map((section) =>
    section.id === 'sec-intervention'
      ? {
          ...section,
          markdown:
            'This section links to the primary incident account. [Incident](#section-sec-incident-primary) The manager waited too long to intervene. [Intervention](#knowledge-source-late) Weekly check-ins were agreed after the incident.',
        }
      : section,
  ),
};

const cardNoteInitial: KnowledgeNote = {
  scope: { kind: 'card', cardId: KNOWLEDGE_NOTES_FIXTURE_CARD_ID },
  revision: 1,
  generatedAt: '2026-12-29T18:30:00.000Z',
  sections: [
    {
      id: 'sec-performance-detail',
      title: 'Performance review detail',
      markdown:
        'The tenure was corrected to about nine months. [Correction](#knowledge-source-correction) The selected answer was: I asked a colleague to take over the release. [Selected answer](#knowledge-source-correction) The tenure in months is \\(9\\).\n\n```ts\nconst tenureMonths = 9;\n```',
      cards: { performance: 2 },
      connections: {},
      citations: { correction: messageB1 },
    },
    {
      id: 'sec-performance-context',
      title: 'Context for the review',
      markdown:
        'The intervention timing matters here. [Intervention](#knowledge-source-correction) The detail is in the first section. [Detail](#section-sec-performance-detail)',
      cards: { performance: 2 },
      connections: { 'connection-incident': 1 },
      citations: { correction: messageC1 },
    },
  ],
};

const cardNoteRefreshed: KnowledgeNote = {
  ...cardNoteInitial,
  revision: 2,
  generatedAt: '2026-12-29T21:15:00.000Z',
  sections: cardNoteInitial.sections.map((section) =>
    section.id === 'sec-performance-detail'
      ? {
          ...section,
          markdown: `${section.markdown} Weekly check-ins were agreed after the review.`,
        }
      : section,
  ),
};

/** The published fixture note for one scope, before or after a refresh. */
export function fixtureKnowledgeNote(scope: KnowledgeNotesFixtureScope, refreshed: boolean): KnowledgeNote {
  if (scope.kind === 'project') return refreshed ? projectNoteRefreshed : projectNoteInitial;
  return refreshed ? cardNoteRefreshed : cardNoteInitial;
}

/** The card title shown for a card scope. Project scopes use no title. */
export function fixtureKnowledgeNoteScopeTitle(scope: KnowledgeScope): string | null {
  return scope.kind === 'card' && scope.cardId === KNOWLEDGE_NOTES_FIXTURE_CARD_ID
    ? KNOWLEDGE_NOTES_FIXTURE_CARD_TITLE
    : null;
}
