import { expect, test } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bunSqliteDriver } from '@abrys/core/bun-sqlite';
import { migrate, updateKnowledgeMap } from '@abrys/core';
import type {
  KnowledgeCompletionRequest,
  KnowledgeEngineBudgets,
  KnowledgeModelCompletion,
  SqlDriver,
} from '@abrys/core';
import { buildMap } from '../src/buildMap';
import { createChat } from '../../core/src/db/repos/chatsRepo';
import { insertMessage } from '../../core/src/db/repos/messagesRepo';
import { createProject } from '../../core/src/db/repos/projectsRepo';
import { listChatKnowledgeSources } from '../../core/src/knowledge/sources';
import { listKnowledgeCards, listKnowledgeConnections } from '../../core/src/knowledge/storage';
import {
  sampleApprovedSentence,
  sampleBranchAText,
  sampleBranchBText,
  sampleBranchCText,
  sampleCorrectedTenure,
} from '../../core/test/knowledge/sampleData';

const NOW = '2026-12-28T12:00:00.000Z';

// Three read calls allow the overview, one discussion, and
// one reopened source. The C run therefore reopens only the
// highest scoring prior card.
const BUDGETS: KnowledgeEngineBudgets = {
  inputTokens: 10000,
  outputTokens: 512,
  maxReadCalls: 3,
  maxReadTextChars: 20000,
};

type PayloadSource = Readonly<{ handle: string; text: string; usage: string }>;

type PayloadPriorEvidence = Readonly<{ cardId: string; handle: string; text: string; usage: string }>;

type Payload = Readonly<{
  graphOverview: readonly Readonly<{ id: string; title: string }>[];
  sources: readonly PayloadSource[];
  priorEvidence: readonly PayloadPriorEvidence[];
}>;

async function testDb(): Promise<SqlDriver> {
  const db = bunSqliteDriver(':memory:');
  const dir = join(import.meta.dir, '../../core/migrations');
  const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort();
  const steps = [];
  for (const file of files) {
    steps.push({ version: Number(file.slice(0, 4)), sql: await readFile(join(dir, file), 'utf8') });
  }
  await migrate(db, steps);
  return db;
}

function parsePayload(request: KnowledgeCompletionRequest): Payload {
  return JSON.parse(request.input) as Payload;
}

function handleForText(payload: Payload, text: string): string {
  const found = payload.sources.find((source) => source.text === text);
  if (!found) throw new Error('Payload has no source with the expected text.');
  return found.handle;
}

function priorHandleForText(payload: Payload, text: string): string {
  const found = payload.priorEvidence.find((evidence) => evidence.text === text);
  if (!found) throw new Error('Payload has no prior evidence with the expected text.');
  return found.handle;
}

// Deterministic completion. It reads handles only from the
// payload the engine built. It never guesses a handle.
function deterministicResponse(request: KnowledgeCompletionRequest): string {
  const payload = parsePayload(request);
  if (payload.sources.some((source) => source.text === sampleBranchAText)) {
    const aHandle = handleForText(payload, sampleBranchAText);
    const bHandle = handleForText(payload, sampleBranchBText);
    return JSON.stringify({
      createCards: [
        {
          tempId: 'a-card',
          parent: null,
          title: 'Feature flag incident',
          description: 'The junior engineer missed the feature flag.',
          aliases: [],
          discussion: {
            summary: sampleBranchAText,
            sources: [{ handle: aHandle }],
          },
        },
        {
          tempId: 'b-card',
          parent: null,
          title: 'Corrected tenure',
          description: 'Tenure correction and handover.',
          aliases: [],
          discussion: {
            summary: sampleBranchBText,
            sources: [{ handle: bHandle }],
          },
        },
      ],
      updateCards: [],
      createConnections: [],
      updateConnections: [],
    });
  }
  const cHandle = handleForText(payload, sampleBranchCText);
  const aHandle = priorHandleForText(payload, sampleBranchAText);
  const aCard = payload.graphOverview.find((card) => card.title === 'Feature flag incident');
  if (!aCard) throw new Error('Payload overview has no A card.');
  return JSON.stringify({
    createCards: [
      {
        tempId: 'c-card',
        parent: { kind: 'existing', id: aCard.id },
        title: 'Timing of managerial intervention',
        description: 'When the manager intervened in a performance issue.',
        aliases: [],
        discussion: {
          summary: 'The manager considered the intervention late. The outcome remains unknown.',
          sources: [{ handle: cHandle }],
        },
      },
    ],
    updateCards: [],
    createConnections: [
      {
        from: { kind: 'existing', id: aCard.id },
        to: { kind: 'temporary', id: 'c-card' },
        directed: false,
        label: 'One incident, two interview questions',
        explanation:
          'The employee example concerns performance expectations. The leadership example concerns when the manager intervened.',
        origin: 'inference',
        fromSources: [{ handle: aHandle }],
        toSources: [{ handle: cHandle }],
      },
    ],
    updateConnections: [],
  });
}

function messageIds(sources: readonly { kind: string; messageId?: string }[]): string[] {
  return sources.map((source) => source.messageId ?? '');
}

test('headless updateKnowledgeMap stores an A to C inference through the learning buildMap', async () => {
  const db = await testDb();
  const project = await createProject(db, { title: 'Bridge', now: NOW });
  const firstChat = await createChat(db, { projectId: project.id, title: 'First', now: NOW });
  const firstThreadId = firstChat.mainThreadId!;
  await insertMessage(db, {
    id: 'msg-a', threadId: firstThreadId, parentId: null, role: 'user', content: sampleBranchAText, now: NOW,
  });
  await insertMessage(db, {
    id: 'msg-b', threadId: firstThreadId, parentId: null, role: 'user', content: sampleBranchBText, now: NOW,
  });

  const requests: KnowledgeCompletionRequest[] = [];
  const complete: KnowledgeModelCompletion = async (request) => {
    requests.push(request);
    return deterministicResponse(request);
  };

  const first = await updateKnowledgeMap({
    db, engine: buildMap, complete, budgets: BUDGETS, projectId: project.id,
  });
  expect(first).toEqual({ status: 'committed', batches: 1, graphRevision: 1 });
  expect(requests).toHaveLength(1);
  const firstPayload = parsePayload(requests[0]!);
  expect(firstPayload.sources.map((source) => source.text)).toEqual([sampleBranchAText, sampleBranchBText]);
  expect(firstPayload.priorEvidence).toEqual([]);
  expect(firstPayload.graphOverview).toEqual([]);

  const afterFirst = await listKnowledgeCards(db, project.id);
  expect(afterFirst).toHaveLength(2);
  const aCard = afterFirst.find((card) => card.title === 'Feature flag incident')!;
  const bCard = afterFirst.find((card) => card.title === 'Corrected tenure')!;
  expect(messageIds(aCard.discussions[0]!.sources)).toEqual(['msg-a']);
  expect(bCard.discussions[0]!.summary).toContain(sampleCorrectedTenure);
  expect(bCard.discussions[0]!.summary).toContain(sampleApprovedSentence);
  expect(messageIds(bCard.discussions[0]!.sources)).toEqual(['msg-b']);
  expect(await listKnowledgeConnections(db, project.id)).toEqual([]);

  const secondChat = await createChat(db, { projectId: project.id, title: 'Second', now: NOW });
  await insertMessage(db, {
    id: 'msg-c', threadId: secondChat.mainThreadId!, parentId: null, role: 'user', content: sampleBranchCText, now: NOW,
  });

  const second = await updateKnowledgeMap({
    db, engine: buildMap, complete, budgets: BUDGETS, projectId: project.id,
  });
  expect(second).toEqual({ status: 'committed', batches: 1, graphRevision: 2 });
  expect(requests).toHaveLength(2);
  const cPayload = parsePayload(requests[1]!);
  expect(cPayload.sources.map((source) => source.text)).toEqual([sampleBranchCText]);
  expect(cPayload.sources.every((source) => source.usage === 'new')).toBe(true);
  // The C prompt reopens only the stored A discussion.
  expect(cPayload.priorEvidence).toHaveLength(1);
  expect(cPayload.priorEvidence[0]!.text).toBe(sampleBranchAText);
  expect(cPayload.priorEvidence[0]!.usage).toBe('context');
  expect(cPayload.priorEvidence[0]!.cardId).toBe(aCard.id);
  expect(cPayload.priorEvidence[0]!.handle).not.toBe(cPayload.sources[0]!.handle);

  const connections = await listKnowledgeConnections(db, project.id);
  expect(connections).toHaveLength(1);
  const connection = connections[0]!;
  expect(connection.origin).toBe('inference');
  expect(connection.fromId).toBe(aCard.id);
  const cCard = (await listKnowledgeCards(db, project.id)).find(
    (card) => card.title === 'Timing of managerial intervention',
  )!;
  expect(connection.toId).toBe(cCard.id);
  const currentSources = await listChatKnowledgeSources(db, project.id);
  const currentByMessageId = new Map(
    currentSources
      .filter((source) => source.ref.kind === 'message')
      .map((source) => [(source.ref as Extract<typeof source.ref, { kind: 'message' }>).messageId, source.ref]),
  );
  expect(connection.fromSources).toEqual([currentByMessageId.get('msg-a')!]);
  expect(connection.toSources).toEqual([currentByMessageId.get('msg-c')!]);
  expect(connection.fromSources[0]).not.toEqual(connection.toSources[0]);
  const fromRef = connection.fromSources[0] as Extract<(typeof connection.fromSources)[number], { kind: 'message' }>;
  const toRef = connection.toSources[0] as Extract<(typeof connection.toSources)[number], { kind: 'message' }>;
  expect(fromRef.chatId).not.toBe(toRef.chatId);
  expect(fromRef.threadId).not.toBe(toRef.threadId);

  const completedCount = requests.length;
  expect(await updateKnowledgeMap({
    db, engine: buildMap, complete, budgets: BUDGETS, projectId: project.id,
  })).toEqual({ status: 'up-to-date' });
  expect(requests).toHaveLength(completedCount);
});
