import { expect, test } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bunSqliteDriver } from '@abrys/core/bun-sqlite';
import { KnowledgeOutputLimitError, migrate, readSourceBasedProjectNotes, refreshSourceBasedProjectNotes } from '@abrys/core';
import type {
  KnowledgeEngineBudgets,
  KnowledgeModelCompletion,
  KnowledgeNotesProgress,
  SqlDriver,
} from '@abrys/core';
import { generateNotes } from '../src/generateNotes';
import { createChat } from '../../core/src/db/repos/chatsRepo';
import { insertMessage } from '../../core/src/db/repos/messagesRepo';
import { createProject } from '../../core/src/db/repos/projectsRepo';
import { writeKnowledgeCard, writeKnowledgeGraphState } from '../../core/src/knowledge/storage';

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
  const correctionChat = await createChat(db, { projectId: project.id, now: LATER });
  if (!correctionChat.mainThreadId) throw new Error('Expected correction thread.');
  const correctionThread = correctionChat.mainThreadId;
  await insertMessage(db, { id: 'correction', threadId: correctionThread, parentId: null, role: 'user',
    content: `About nine months. Approved answer: ${approved}`, now: LATER });
  await insertMessage(db, { id: 'other', threadId: other.mainThreadId, parentId: null, role: 'user', content: 'OUTSIDE_PROJECT', now: NOW });
  let calls = 0;
  let addDuringWrite = true;
  const complete: KnowledgeModelCompletion = async ({ input }) => {
    calls += 1;
    expect(input).not.toContain('OUTSIDE_PROJECT');
    expect(input).not.toContain('graphOverview');
    const payload: { mode: string; sources: { text: string; handle: string }[] } = JSON.parse(input);
    const evidence = payload.sources.find(({ text }) => text.includes(approved));
    if (!evidence) throw new Error('Expected approved text.');
    if (payload.mode === 'plan') {
      return JSON.stringify({ items: [{
        key: 'tenure', title: 'Tenure',
        objective: 'Explain the corrected tenure.', focus: 'Correction', sourceHandles: [evidence.handle],
      }] });
    }
    expect(payload.mode).toBe('section');
    if (addDuringWrite) {
      addDuringWrite = false;
      await insertMessage(db, { id: 'thanks', threadId: correctionThread, parentId: 'correction', role: 'user', content: 'Thanks.', now: LATER });
    }
    return JSON.stringify({ section: {
      key: 'tenure', title: 'Tenure',
      markdown: 'The tenure was about nine months. {{quote:approved}} [Evidence](#knowledge-source-approved)',
      citations: { approved: { handle: evidence.handle, quote: approved } },
    } });
  };
  const input = { db, projectId: project.id, budgets: BUDGETS, engine: generateNotes, complete, now: NOW };
  expect(await readSourceBasedProjectNotes(db, project.id)).toMatchObject({ status: 'missing' });
  const first = await refreshSourceBasedProjectNotes(input);
  expect(first).toMatchObject({ status: 'refreshed', note: { sections: [{ cards: {}, connections: {}, markdown: expect.stringContaining(approved) }] } });
  if (first.status !== 'refreshed') throw new Error(first.error.message);
  expect(await readSourceBasedProjectNotes(db, project.id)).toMatchObject({ status: 'stale', reason: 'new-discussions', note: first.note });
  expect(calls).toBe(2);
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
        return title ? [{ key: title, title, ...(title === 'Cache' ? { afterKey: null } : {}), sourceHandles: [handle] }] : [];
      }) });
    }
    const source = payload.sources[0];
    const item = payload.item;
    if (payload.mode !== 'section' || !source || !item) throw new Error('Expected a planned section.');
    expect(payload.sources).toHaveLength(1);
    if (failLast && item.title === 'Hardware') throw new KnowledgeOutputLimitError();
    return JSON.stringify({ section: {
      key: item.key, title: item.title,
      markdown: 'A supported constraint. [Source](#knowledge-source-evidence)',
      citations: { evidence: { handle: source.handle } },
    } });
  };
  const args = { db, projectId: project.id, budgets: { ...BUDGETS, inputTokens: 5500 }, engine: generateNotes, complete };
  const result = await refreshSourceBasedProjectNotes(args);
  expect(result).toMatchObject({ status: 'refreshed', note: { revision: 1, sections: [{ title: 'Cache' }, { title: 'Hardware' }] } });
  expect(phases.filter((phase) => phase === 'plan').length).toBeGreaterThan(1);
  expect(phases.slice(-2)).toEqual(['section', 'section']);
  if (result.status !== 'refreshed') throw new Error(result.error.message);
  failLast = true;
  expect(await refreshSourceBasedProjectNotes(args)).toMatchObject({
    status: 'error', error: { code: 'output-limit', retryable: false },
  });
  expect(await readSourceBasedProjectNotes(db, project.id)).toMatchObject({ status: 'fresh', note: result.note });
});

test('truncated plan and writer responses split work and preserve the original source spans', async () => {
  const db = await testDb();
  const project = await createProject(db, { title: 'Split project notes', now: NOW });
  const chat = await createChat(db, { projectId: project.id, now: NOW });
  if (!chat.mainThreadId) throw new Error('Expected main thread.');
  const threadId = chat.mainThreadId;
  const original = 'Evidence in an excerpt 🧪. '.repeat(34);
  const second = 'A separate example of the same subject.';
  await insertMessage(db, { id: 'long', threadId, parentId: null, role: 'user', content: original, now: NOW });
  await insertMessage(db, { id: 'short', threadId, parentId: 'long', role: 'user', content: second, now: NOW });
  const truncations: string[] = [];
  const written: string[] = [];
  const complete: KnowledgeModelCompletion = async ({ input }) => {
    const payload: { mode: string; sources: { text: string; handle: string }[]; item?: { key: string; title: string } } = JSON.parse(input);
    if (payload.sources.length > 1 || (payload.mode === 'section' && payload.sources.some(({ text }) => text.length > 510))) {
      truncations.push(payload.mode);
      throw new KnowledgeOutputLimitError();
    }
    const source = payload.sources[0];
    if (!source) throw new Error('Expected source text.');
    if (payload.mode === 'plan') {
      return JSON.stringify({ items: [{ key: 'topic', title: 'Evidence', sourceHandles: [source.handle] }] });
    }
    if (!payload.item) throw new Error('Expected a planned item.');
    written.push(source.text);
    return JSON.stringify({ section: {
      key: payload.item.key, title: payload.item.title,
      markdown: 'A supported statement. [Source](#knowledge-source-evidence)',
      citations: { evidence: { handle: source.handle } },
    } });
  };
  const progress: KnowledgeNotesProgress[] = [];
  const result = await refreshSourceBasedProjectNotes({
    db, projectId: project.id, budgets: BUDGETS, engine: generateNotes, complete,
    onProgress: (event) => progress.push(event),
  });
  expect(result).toMatchObject({ status: 'refreshed' });
  if (result.status !== 'refreshed') throw new Error(result.error.message);
  expect(truncations).toEqual(['plan', 'section', 'section']);
  expect(progress.slice(0, 2)).toEqual([{ stage: 'reading' }, { stage: 'planning', chats: 1, materials: 0 }]);
  expect(progress.flatMap((step) => step.stage === 'writing' && step.completed ? [step.completed.title] : []))
    .toEqual(result.note.sections.map(({ title }) => title));
  expect(written.join('')).toBe(original + second);
  expect(result.note.sections.map(({ citations }) => citations.evidence)).toMatchObject([
    { messageId: 'long', span: { start: 0, end: written[0]?.length } },
    { messageId: 'long', span: { start: written[0]?.length, end: original.length } },
    { messageId: 'short' },
  ]);
  expect(await readSourceBasedProjectNotes(db, project.id)).toMatchObject({ status: 'fresh', note: result.note });
});

test('incremental planning reuses a key across renamed topics and splits a large evidence set without dropping excerpts', async () => {
  const db = await testDb();
  const project = await createProject(db, { title: 'Independent cache investigations', now: NOW });
  const labels = ['Definitions', 'Capacity', 'Isolation', 'Correction'];
  for (const [index, label] of labels.entries()) {
    const now = new Date(Date.parse(NOW) + index * 1000).toISOString();
    const chat = await createChat(db, { projectId: project.id, title: label, now });
    if (!chat.mainThreadId) throw new Error('Expected main thread.');
    await insertMessage(db, { id: `source-${index}`, threadId: chat.mainThreadId, parentId: null, role: 'user',
      content: label + '\n' + 'Long discussion data. '.repeat(225), now });
  }
  type Source = { text: string; handle: string };
  type Item = { key: string; title: string; focus?: string };
  const sentForWriting: string[] = [];
  let planned = 0;
  let excessive = false;
  const complete: KnowledgeModelCompletion = async ({ input }) => {
    const payload: { mode: string; sources: Source[]; item?: Item; document: { outline: Item[] } } = JSON.parse(input);
    if (payload.mode === 'plan') {
      const first = payload.sources[0];
      if (!first) throw new Error('Expected original evidence.');
      const label = first.text.split('\n')[0];
      if (planned++) expect(payload.document.outline).toMatchObject([{ key: 'cache' }]);
      return JSON.stringify({ items: [{ key: 'cache', title: `Cache ${label}`, focus: label,
        sourceHandles: payload.sources.map(({ handle }) => handle) }] });
    }
    const source = payload.sources[0];
    const item = payload.item;
    if (!source || !item) throw new Error('Expected a section and its evidence.');
    sentForWriting.push(...payload.sources.map(({ text }) => text.split('\n')[0] ?? ''));
    const target = excessive ? 'invalid-target' : 'cache';
    return JSON.stringify({ section: {
      key: item.key, title: item.title,
      markdown: `Supported [Source](#knowledge-source-evidence). [Primary](#section-${target})`,
      citations: { evidence: { handle: source.handle } },
    } });
  };
  const input = { db, projectId: project.id, budgets: { ...BUDGETS, inputTokens: 5500 }, engine: generateNotes, complete };
  const publication = await refreshSourceBasedProjectNotes(input);
  if (publication.status !== 'refreshed') throw new Error(publication.error.message);
  expect(planned).toBeGreaterThan(1);
  expect(sentForWriting).toEqual(labels);
  expect(publication.note.sections).toHaveLength(labels.length);
  expect(publication.note.sections.map(({ title }) => title)).toEqual(labels.map((label, index) =>
    `Cache Correction — ${label} (${index + 1})`));
  expect(publication.note.sections[1]?.markdown).toContain(`#section-${publication.note.sections[0]?.id}`);
  const ref = Object.values(publication.note.sections[0]?.citations ?? {})[0];
  if (!ref) throw new Error('Expected a resolved original citation.');
  await writeKnowledgeCard(db, project.id, { id: 'ai-topic', parentId: null, title: 'Unstudied graph title',
    description: 'Unverified graph claim.', revision: 1, aliases: [], discussions: [{ summary: 'Unverified graph claim.', sources: [ref] }] });
  await writeKnowledgeGraphState(db, project.id, { revision: 3 });
  expect(await readSourceBasedProjectNotes(db, project.id)).toMatchObject({ status: 'fresh', note: publication.note });
  excessive = true;
  planned = 0;
  expect(await refreshSourceBasedProjectNotes(input)).toMatchObject({ status: 'error', error: { code: 'invalid-output' } });
  expect(await readSourceBasedProjectNotes(db, project.id)).toMatchObject({ status: 'fresh', note: publication.note });
});
