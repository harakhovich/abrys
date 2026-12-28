import type {
  KnowledgeBatchSource,
  KnowledgeGraphPatch,
  KnowledgeSourceRef,
} from '../../src/index';

/**
 * One shared A/B/C sample.
 *
 * Branch A states twelve months of tenure.
 * Branch B corrects the tenure and uses the approved sentence.
 * Branch C states late intervention in the same incident.
 */

export const sampleCorrectedTenure = 'about nine months';
export const sampleApprovedSentence = 'I asked a colleague to take over the release.';
export const sampleBranchAText =
  'The junior engineer had twelve months of tenure and missed the feature flag.';
export const sampleBranchBText =
  `The tenure was ${sampleCorrectedTenure}. ${sampleApprovedSentence}`;
export const sampleBranchCText =
  'I waited too long to intervene in that same feature flag incident.';

export const sampleBranchARef = {
  kind: 'message', chatId: 'chat-a', threadId: 'thread-a',
  messageId: 'message-a-1', version: 'message-a-1-v2',
  span: { start: 0, end: 42 },
} satisfies KnowledgeSourceRef;

export const sampleBranchBRef = {
  kind: 'message', chatId: 'chat-b', threadId: 'thread-b',
  messageId: 'message-b-1', version: 'message-b-1-v1',
} satisfies KnowledgeSourceRef;

export const sampleBranchCRef = {
  kind: 'message', chatId: 'chat-c', threadId: 'thread-c',
  messageId: 'message-c-1', version: 'message-c-1-v1',
} satisfies KnowledgeSourceRef;

export const sampleBatchSources: readonly KnowledgeBatchSource[] = [
  {
    handle: 'a1', text: sampleBranchAText, role: 'user', usage: 'new',
    streamKey: 'stream-a1', createdAt: '2026-12-28T12:00:00.000Z',
  },
  {
    handle: 'b1', text: sampleBranchBText, role: 'user', usage: 'new',
    streamKey: 'stream-b1', createdAt: '2026-12-28T12:01:00.000Z',
  },
  {
    handle: 'c1', text: sampleBranchCText, role: 'user', usage: 'new',
    streamKey: 'stream-c1', createdAt: '2026-12-28T12:02:00.000Z',
  },
];

export const sampleGraphPatch = {
  createCards: [
    {
      tempId: 'new1',
      parent: { kind: 'existing', id: 'people' },
      title: 'Timing of managerial intervention',
      description: 'When the manager intervened in a performance issue.',
      aliases: [],
      discussion: {
        summary: 'The manager considered the intervention late.',
        sources: [{ handle: 'c1' }],
      },
    },
  ],
  updateCards: [],
  createConnections: [
    {
      from: { kind: 'existing', id: 'performance' },
      to: { kind: 'temporary', id: 'new1' },
      directed: false,
      label: 'One incident, two interview questions',
      explanation: 'One incident raises two interview questions.',
      origin: 'inference',
      fromSources: [{ handle: 'a1' }],
      toSources: [{ handle: 'c1' }],
    },
  ],
  updateConnections: [],
} satisfies KnowledgeGraphPatch;
