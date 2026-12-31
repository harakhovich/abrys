import { expect, test } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bunSqliteDriver } from '@abrys/core/bun-sqlite';
import { getKnowledgeNotes, migrate, readSourceBasedProjectNotes, refreshKnowledgeNotes, refreshSourceBasedProjectNotes } from '@abrys/core';
import type {
  KnowledgeCompletionRequest,
  KnowledgeEngineBudgets,
  KnowledgeModelCompletion,
  SqlDriver,
} from '@abrys/core';
import { generateNotes } from '../src/generateNotes';
import { createChat } from '../../core/src/db/repos/chatsRepo';
import { insertMessage } from '../../core/src/db/repos/messagesRepo';
import { createProject } from '../../core/src/db/repos/projectsRepo';
import { listChatKnowledgeSources } from '../../core/src/knowledge/sources';
import {
  writeKnowledgeCard,
  writeKnowledgeConnection,
} from '../../core/src/knowledge/storage';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeSourceRef,
} from '../../core/src/knowledge/types';

const NOW = '2026-01-01T00:00:00.000Z';
const LATER = '2026-01-02T00:00:00.000Z';

const BUDGETS: KnowledgeEngineBudgets = {
  inputTokens: 10000,
  outputTokens: 512,
  maxReadCalls: 100,
  maxReadTextChars: 100000,
};

type MigrationStep = Readonly<{ version: number; sql: string }>;

async function testDb(): Promise<SqlDriver> {
  const db = bunSqliteDriver(':memory:');
  const dir = join(import.meta.dir, '../../core/migrations');
  const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort();
  const steps: MigrationStep[] = [];
  for (const file of files) {
    steps.push({ version: Number(file.slice(0, 4)), sql: await readFile(join(dir, file), 'utf8') });
  }
  await migrate(db, steps);
  return db;
}

async function refFor(db: SqlDriver, projectId: string, messageId: string): Promise<KnowledgeSourceRef> {
  const sources = await listChatKnowledgeSources(db, projectId);
  const found = sources.find((source) => source.ref.kind === 'message' && source.ref.messageId === messageId);
  if (!found) throw new Error(`No source for ${messageId}.`);
  return found.ref;
}

interface JsonObject {
  readonly [key: string]: JsonValue;
}

type JsonValue = string | number | boolean | null | readonly JsonValue[] | JsonObject;

type PayloadCard = Readonly<{ id: string; title: string }>;
type PayloadConnection = Readonly<{ id: string }>;
type PayloadEvidence = Readonly<{ handle: string }>;
type PayloadItem = Readonly<{
  key: string;
  title: string;
  cardIds: readonly string[];
  connectionIds: readonly string[];
}>;
type NotesPayload = Readonly<{
  mode: 'plan' | 'section';
  cards: readonly PayloadCard[];
  connections: readonly PayloadConnection[];
  evidence: readonly PayloadEvidence[];
  item: PayloadItem | null;
}>;

function isRecord(value: JsonValue | undefined): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(value: JsonValue | undefined): string | null {
  return typeof value === 'string' ? value : null;
}

function arrayValue(value: JsonValue | undefined): readonly JsonValue[] | null {
  return Array.isArray(value) ? value : null;
}

function stringArrayValue(value: JsonValue | undefined): readonly string[] | null {
  const array = arrayValue(value);
  if (array === null) return null;
  const result: string[] = [];
  for (const entry of array) {
    const text = stringValue(entry);
    if (text === null) return null;
    result.push(text);
  }
  return result;
}

function parseCards(value: JsonValue | undefined): readonly PayloadCard[] | null {
  const array = arrayValue(value);
  if (array === null) return null;
  const cards: PayloadCard[] = [];
  for (const entry of array) {
    if (!isRecord(entry)) return null;
    const id = stringValue(entry.id);
    const title = stringValue(entry.title);
    if (id === null || title === null) return null;
    cards.push({ id, title });
  }
  return cards;
}

function parseConnections(value: JsonValue | undefined): readonly PayloadConnection[] | null {
  const array = arrayValue(value);
  if (array === null) return null;
  const connections: PayloadConnection[] = [];
  for (const entry of array) {
    if (!isRecord(entry)) return null;
    const id = stringValue(entry.id);
    if (id === null) return null;
    connections.push({ id });
  }
  return connections;
}

function parseEvidence(value: JsonValue | undefined): readonly PayloadEvidence[] | null {
  const array = arrayValue(value);
  if (array === null) return null;
  const evidence: PayloadEvidence[] = [];
  for (const entry of array) {
    if (!isRecord(entry)) return null;
    const handle = stringValue(entry.handle);
    if (handle === null) return null;
    evidence.push({ handle });
  }
  return evidence;
}

function parseItem(value: JsonValue | undefined): PayloadItem | null {
  if (!isRecord(value)) return null;
  const key = stringValue(value.key);
  const title = stringValue(value.title);
  const cardIds = stringArrayValue(value.cardIds);
  const connectionIds = stringArrayValue(value.connectionIds);
  if (key === null || title === null || cardIds === null || connectionIds === null) return null;
  return { key, title, cardIds, connectionIds };
}

function parsePayload(request: KnowledgeCompletionRequest): NotesPayload {
  const parsed: JsonValue = JSON.parse(request.input);
  if (!isRecord(parsed)) throw new Error('Notes payload is not an object.');
  const mode = stringValue(parsed.mode);
  if (mode !== 'plan' && mode !== 'section') throw new Error('Notes payload has no mode.');
  const cards = parseCards(parsed.cards);
  const connections = parseConnections(parsed.connections);
  if (cards === null || connections === null) throw new Error('Notes payload has bad graph data.');
  const evidence = parsed.evidence === undefined ? [] : parseEvidence(parsed.evidence);
  if (evidence === null) throw new Error('Notes payload has bad evidence.');
  let item: PayloadItem | null = null;
  if (parsed.item !== undefined) {
    item = parseItem(parsed.item);
    if (item === null) throw new Error('Notes payload has a bad item.');
  }
  return { mode, cards, connections, evidence, item };
}

// Deterministic completion. It uses only values from the
// payload the real Notes Writer built. The plan lists one
// item per card and assigns the connection to card-1.
// Each section writes only its item.
function deterministicResponse(request: KnowledgeCompletionRequest): string {
  const payload = parsePayload(request);
  if (payload.mode === 'plan') {
    const items = payload.cards.map((card) => ({
      key: card.id,
      title: card.title,
      cardIds: [card.id],
      connectionIds: card.id === 'card-1' ? ['link-1'] : [],
    }));
    return JSON.stringify({ items });
  }
  const item = payload.item;
  const firstEvidence = payload.evidence[0];
  if (item === null || firstEvidence === undefined) {
    throw new Error('Section payload has no item or evidence.');
  }
  return JSON.stringify({
    section: {
      key: item.key,
      title: item.title,
      markdown: `Section for ${item.key}. [Source](#knowledge-source-c1)`,
      cardIds: [...item.cardIds],
      connectionIds: [...item.connectionIds],
      citations: { c1: { handle: firstEvidence.handle } },
    },
  });
}

test('notes refresh re-reads the same card and connection in plan and section phases', async () => {
  const db = await testDb();
  const project = await createProject(db, { title: 'Notes reuse', now: NOW });
  const chat = await createChat(db, { projectId: project.id, title: 'Chat', now: NOW });
  const threadId = chat.mainThreadId;
  if (!threadId) throw new Error('Chat has no main thread.');
  await insertMessage(db, { id: 'm1', threadId, parentId: null, role: 'user', content: 'First source.', now: NOW });
  await insertMessage(db, { id: 'm2', threadId, parentId: 'm1', role: 'assistant', content: 'Second source.', now: NOW });
  await insertMessage(db, { id: 'm3', threadId, parentId: 'm2', role: 'assistant', content: 'Third source.', now: NOW });
  const firstRef = await refFor(db, project.id, 'm1');
  const secondRef = await refFor(db, project.id, 'm2');

  const cards: KnowledgeCard[] = [];
  for (let index = 1; index <= 5; index += 1) {
    const id = `card-${index}`;
    cards.push({
      id,
      parentId: null,
      title: `Topic ${index}`,
      description: `Topic ${index} description.`,
      aliases: [],
      discussions: [{
        summary: `Discussion for ${id}.`,
        sources: [index === 2 ? secondRef : firstRef],
      }],
      revision: 1,
    });
  }
  const connection: KnowledgeConnection = {
    id: 'link-1',
    fromId: 'card-1',
    toId: 'card-2',
    directed: true,
    label: 'relates',
    explanation: 'The cards relate.',
    origin: 'discussion',
    fromSources: [firstRef],
    toSources: [secondRef],
    revision: 1,
  };
  await db.transaction(async (tx) => {
    for (const card of cards) await writeKnowledgeCard(tx, project.id, card);
    await writeKnowledgeConnection(tx, project.id, connection);
  });

  const requests: KnowledgeCompletionRequest[] = [];
  const complete: KnowledgeModelCompletion = async (request) => {
    requests.push(request);
    return deterministicResponse(request);
  };
  // Five cards force plan mode. The plan reads every card
  // and the connection. The card-1 section then reads the
  // same card and connection again through the same run.
  const result = await refreshKnowledgeNotes({
    db,
    engine: generateNotes,
    complete,
    budgets: BUDGETS,
    projectId: project.id,
    scope: { kind: 'project' },
    now: LATER,
  });
  expect(result.status).toBe('refreshed');
  if (result.status !== 'refreshed') return;
  expect(requests).toHaveLength(6);
  expect(requests[0]?.input).toContain('"mode": "plan"');
  expect(requests[1]?.input).toContain('"mode": "section"');
  expect(result.note.sections).toHaveLength(5);
  const firstSection = result.note.sections[0];
  if (!firstSection) throw new Error('Refreshed note has no first section.');
  expect(Object.keys(firstSection.cards)).toEqual(['card-1']);
  expect(Object.keys(firstSection.connections)).toEqual(['link-1']);
  expect(await getKnowledgeNotes(db, project.id, { kind: 'project' })).toEqual({
    status: 'fresh', scope: { kind: 'project' }, note: result.note,
  });
});


test('source-based project notes publish without a map and track sources without model calls', async () => {
  const db = await testDb();
  const project = await createProject(db, { title: 'Source-first interview', now: NOW });
  const unrelated = await createProject(db, { title: 'Unrelated', now: NOW });
  const chat = await createChat(db, { projectId: project.id, now: NOW });
  const other = await createChat(db, { projectId: unrelated.id, now: NOW });
  if (!chat.mainThreadId || !other.mainThreadId) throw new Error('Expected main threads.');
  const threadId = chat.mainThreadId;
  const approved = 'I asked a colleague to take over the release.';
  await insertMessage(db, { id: 'initial', threadId, parentId: null, role: 'user', content: 'It was twelve months.', now: NOW });
  await insertMessage(db, { id: 'correction', threadId, parentId: 'initial', role: 'user', content: `About nine months. Approved answer: ${approved}`, now: NOW });
  await insertMessage(db, { id: 'other', threadId: other.mainThreadId, parentId: null, role: 'user', content: 'OUTSIDE_PROJECT', now: NOW });
  let calls = 0;
  let addDuringWrite = true;
  const complete: KnowledgeModelCompletion = async ({ input }) => {
    calls += 1;
    expect(input).not.toContain('OUTSIDE_PROJECT');
    expect(input).not.toContain('graphOverview');
    const payload: { mode: string; sources: { text: string; handle: string }[] } = JSON.parse(input);
    expect(payload.mode).toBe('complete');
    const evidence = payload.sources.find(({ text }) => text.includes(approved));
    if (!evidence) throw new Error('Expected approved text.');
    if (addDuringWrite) {
      addDuringWrite = false;
      await insertMessage(db, { id: 'thanks', threadId, parentId: 'correction', role: 'user', content: 'Thanks.', now: LATER });
    }
    return JSON.stringify({ sections: [{
      key: 'tenure', title: 'Tenure', cardIds: [], connectionIds: [],
      markdown: 'The tenure was about nine months. {{quote:approved}} [Evidence](#knowledge-source-approved)',
      citations: { approved: { handle: evidence.handle, quote: approved } },
    }] });
  };
  const input = { db, projectId: project.id, budgets: BUDGETS, engine: generateNotes, complete, now: NOW };
  expect(await readSourceBasedProjectNotes(db, project.id)).toMatchObject({ status: 'missing' });
  const first = await refreshSourceBasedProjectNotes(input);
  expect(first).toMatchObject({ status: 'refreshed', note: { sections: [{ cards: {}, connections: {}, markdown: expect.stringContaining(approved) }] } });
  if (first.status !== 'refreshed') throw new Error(first.error.message);
  expect(await readSourceBasedProjectNotes(db, project.id)).toMatchObject({ status: 'stale', reason: 'new-discussions', note: first.note });
  expect(calls).toBe(1);
  const updated = await refreshSourceBasedProjectNotes(input);
  expect(updated).toMatchObject({ status: 'refreshed', note: { revision: 2, sections: [{ id: first.note.sections[0]?.id }] } });
  expect(await readSourceBasedProjectNotes(db, project.id)).toMatchObject({ status: 'fresh' });
  const failure = await refreshSourceBasedProjectNotes({ ...input, complete: async () => '{invalid' });
  expect(failure).toMatchObject({ status: 'error', error: { code: 'invalid-output' } });
  expect(await readSourceBasedProjectNotes(db, project.id)).toMatchObject({ status: 'fresh', note: { revision: 2 } });
  await db.execute("UPDATE messages SET excluded_from_context = 1 WHERE id = 'correction'");
  const revoked = await readSourceBasedProjectNotes(db, project.id);
  expect(revoked).toMatchObject({ status: 'stale', reason: 'updated-material' });
  expect(revoked && 'note' in revoked).toBe(false);
});

test('long project notes reopen the passages chosen by the plan and publish only after the final section', async () => {
  const db = await testDb();
  const project = await createProject(db, { title: 'Bounded source notes', now: NOW });
  const chat = await createChat(db, { projectId: project.id, now: NOW });
  if (!chat.mainThreadId) throw new Error('Expected main thread.');
  const first = 'An independent hardware constraint.';
  const last = 'A later bound on cache memory.';
  const content = 'Long discussion data. '.repeat(235);
  await insertMessage(db, { id: 'source-first', threadId: chat.mainThreadId, parentId: null, role: 'user',
    content: first + ' ' + content, now: NOW });
  await insertMessage(db, { id: 'source-last', threadId: chat.mainThreadId, parentId: 'source-first', role: 'user',
    content: last + ' ' + content, now: NOW });
  const phases: string[] = [];
  let failLast = false;
  const complete: KnowledgeModelCompletion = async ({ input }) => {
    const payload: { mode: string; sources: { text: string; handle: string }[]; item?: { key: string; title: string } } = JSON.parse(input);
    phases.push(payload.mode);
    if (payload.mode === 'plan') {
      return JSON.stringify({ items: payload.sources.flatMap(({ text, handle }) => {
        const title = text.includes(first) ? 'Hardware' : text.includes(last) ? 'Cache' : null;
        return title ? [{ key: title, title, sourceHandles: [handle], cardIds: [], connectionIds: [] }] : [];
      }) });
    }
    const source = payload.sources[0];
    const item = payload.item;
    if (payload.mode !== 'section' || !source || !item) throw new Error('Expected a planned section.');
    expect(payload.sources).toHaveLength(1);
    if (failLast && item.title === 'Cache') throw new Error('Model transport failed.');
    return JSON.stringify({ section: {
      ...item, cardIds: [], connectionIds: [],
      markdown: 'A supported constraint. [Source](#knowledge-source-evidence)',
      citations: { evidence: { handle: source.handle } },
    } });
  };
  const args = { db, projectId: project.id, budgets: { ...BUDGETS, inputTokens: 5500 }, engine: generateNotes, complete };
  const result = await refreshSourceBasedProjectNotes(args);
  expect(result).toMatchObject({ status: 'refreshed', note: { revision: 1, sections: [{ title: 'Hardware' }, { title: 'Cache' }] } });
  expect(phases.filter((phase) => phase === 'plan').length).toBeGreaterThan(1);
  expect(phases.slice(-2)).toEqual(['section', 'section']);
  if (result.status !== 'refreshed') throw new Error(result.error.message);
  failLast = true;
  expect(await refreshSourceBasedProjectNotes(args)).toMatchObject({ status: 'error' });
  expect(await readSourceBasedProjectNotes(db, project.id)).toMatchObject({ status: 'fresh', note: result.note });
});
