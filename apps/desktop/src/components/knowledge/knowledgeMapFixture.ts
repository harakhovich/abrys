import type { KnowledgeCard, KnowledgeConnection, KnowledgeSourceRef } from '@abrys/core';
import { sameKnowledgeSourceRef, type KnowledgeSourceResolution } from './knowledgeMapSources';

/** Environment values that enable the development fixture route. */
export type KnowledgeMapFixtureEnv = Readonly<{
  VITE_MOCK?: string;
  VITE_KNOWLEDGE_MAP_FIXTURE?: string;
}>;

/** The fixture route needs mock mode and the explicit fixture flag. */
export function isKnowledgeMapFixtureEnabled(env: KnowledgeMapFixtureEnv): boolean {
  return env.VITE_MOCK === '1' && env.VITE_KNOWLEDGE_MAP_FIXTURE === '1';
}

export const KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID = 'fixture-interview';
export const KNOWLEDGE_MAP_FIXTURE_EMPTY_PROJECT_ID = 'fixture-empty';

export type KnowledgeMapFixtureProjectId =
  | typeof KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID
  | typeof KNOWLEDGE_MAP_FIXTURE_EMPTY_PROJECT_ID;

const messageA1Span: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-a',
  threadId: 'thread-a',
  messageId: 'message-a-1',
  version: 'message-a-1-v2',
  span: { start: 0, end: 42 },
};
const messageA1: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-a',
  threadId: 'thread-a',
  messageId: 'message-a-1',
  version: 'message-a-1-v2',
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
const readerDiscussionRef: KnowledgeSourceRef = {
  kind: 'message',
  chatId: null,
  threadId: 'reader-discussion-1',
  messageId: 'reader-message-1',
  version: 'reader-message-1-v1',
};

const interviewCards: readonly KnowledgeCard[] = [
  {
    id: 'people',
    parentId: null,
    title: 'People and performance',
    description: 'How the project discusses people, expectations and performance.',
    aliases: ['people'],
    discussions: [],
    revision: 1,
  },
  {
    id: 'scheduling',
    parentId: null,
    title: 'Scheduling',
    description: 'Release timing and calendar planning. Unrelated to the interview case.',
    aliases: ['calendar'],
    discussions: [],
    revision: 1,
  },
  {
    id: 'performance',
    parentId: 'people',
    title: 'Performance review',
    description: 'A junior engineer missed a feature flag. Tenure was corrected from twelve months to about nine months.',
    aliases: ['feature flag', 'tenure'],
    discussions: [
      {
        summary: 'The junior engineer had twelve months of tenure and missed the feature flag.',
        sources: [messageA1Span],
      },
      {
        summary: 'The tenure was about nine months. I asked a colleague to take over the release.',
        sources: [messageB1],
      },
    ],
    summary: {
      markdown: 'Tenure was corrected from twelve months to about nine months. The outcome remains unknown.',
      openQuestions: ['What was the eventual outcome?'],
      generatedFromRevision: 2,
      sources: [messageB1],
    },
    revision: 2,
  },
  {
    id: 'intervention',
    parentId: 'people',
    title: 'Timing of managerial intervention',
    description: 'When the manager intervened in a performance issue. The outcome remains unknown.',
    aliases: ['intervention'],
    discussions: [
      {
        summary: 'I waited too long to intervene in that same feature flag incident.',
        sources: [messageC1],
      },
    ],
    revision: 1,
  },
  {
    id: 'tenure',
    parentId: 'performance',
    title: 'Tenure and expectations',
    description: 'What tenure implied for expectations in the first interview answer.',
    aliases: ['expectations'],
    discussions: [
      {
        summary: 'A reader discussion about expectations.',
        sources: [readerDiscussionRef],
      },
    ],
    revision: 1,
  },
  {
    id: 'release',
    parentId: 'scheduling',
    title: 'Release calendar',
    description: 'When releases are planned. The same incident touched this calendar.',
    aliases: ['release plan'],
    discussions: [
      {
        summary: 'The release calendar moved after the feature flag incident.',
        sources: [passageRelease],
      },
    ],
    revision: 1,
  },
];

const interviewConnections: readonly KnowledgeConnection[] = [
  {
    id: 'connection-incident',
    fromId: 'performance',
    toId: 'intervention',
    directed: false,
    label: 'One incident, two interview questions',
    explanation: 'One incident raises two interview questions.',
    origin: 'inference',
    fromSources: [messageA1Span],
    toSources: [messageC1],
    revision: 1,
  },
  {
    id: 'connection-release',
    fromId: 'performance',
    toId: 'release',
    directed: false,
    label: 'Release incident and release calendar',
    explanation: 'The missed feature flag also affected the release calendar.',
    origin: 'discussion',
    fromSources: [messageA1],
    toSources: [],
    revision: 1,
  },
  {
    id: 'connection-tenure',
    fromId: 'tenure',
    toId: 'performance',
    directed: false,
    label: 'Tenure frames expectations',
    explanation: 'Tenure shaped the expectations used in the performance review.',
    origin: 'discussion',
    fromSources: [],
    toSources: [messageB1],
    revision: 1,
  },
];

const fixtureSourceTexts: readonly Readonly<{ ref: KnowledgeSourceRef; text: string }>[] = [
  { ref: messageA1Span, text: 'The junior engineer had twelve months of tenure and missed the feature flag.' },
  { ref: messageA1, text: 'The junior engineer had twelve months of tenure and missed the feature flag.' },
  { ref: messageB1, text: 'The tenure was about nine months. I asked a colleague to take over the release.' },
  { ref: messageC1, text: 'I waited too long to intervene in that same feature flag incident.' },
  { ref: passageRelease, text: 'The release calendar moved after the feature flag incident.' },
];

/** Synthetic source check for the fixture route only. */
export function resolveFixtureKnowledgeSource(ref: KnowledgeSourceRef): KnowledgeSourceResolution {
  const entry = fixtureSourceTexts.find((item) => sameKnowledgeSourceRef(item.ref, ref));
  return entry ? { status: 'available', text: entry.text } : { status: 'unavailable' };
}

export function fixtureCardsForProject(projectId: KnowledgeMapFixtureProjectId): readonly KnowledgeCard[] {
  return projectId === KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID ? interviewCards : [];
}

export function fixtureConnectionsForProject(projectId: KnowledgeMapFixtureProjectId): readonly KnowledgeConnection[] {
  return projectId === KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID ? interviewConnections : [];
}
