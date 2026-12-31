import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  OpenAICompatibleProvider, complete, estimateTokens, getKnowledgeSourcePreview, migrate, refreshSourceBasedProjectNotes, ulid,
  type KnowledgeCard, type KnowledgeEngineBudgets, type KnowledgeModelCompletion, type KnowledgeNote, type SqlDriver,
} from '@abrys/core';
import { bunSqliteDriver } from '@abrys/core/bun-sqlite';
import { createChat } from '../../core/src/db/repos/chatsRepo';
import { insertMessage } from '../../core/src/db/repos/messagesRepo';
import { createProject } from '../../core/src/db/repos/projectsRepo';
import { insertThread } from '../../core/src/db/repos/threadsRepo';
import { listChatKnowledgeSources } from '../../core/src/knowledge/sources';
import { writeKnowledgeCard } from '../../core/src/knowledge/storage';
import { generateNotes } from '../src/generateNotes';
import { notesEvaluationDatasets, type NotesEvaluationDataset, type NotesEvaluationTopic } from './notesDatasets';

export async function appendEvaluationTopics(
  db: SqlDriver, projectId: string, topics: readonly NotesEvaluationTopic[], startAt: string,
) {
  const idsByTopic = new Map<string, string[]>();
  for (const [index, topic] of topics.entries()) {
    const now = new Date(Date.parse(startAt) + index * 60_000).toISOString();
    const chat = await createChat(db, { projectId, title: topic.title, now });
    const mainThreadId = chat.mainThreadId;
    if (!mainThreadId) throw new Error('Missing evaluation thread.');
    let parentId: string | null = null;
    const ids: string[] = [];
    for (const turn of topic.turns) {
      const id = ulid();
      await insertMessage(db, { role: turn.role, id, threadId: mainThreadId, parentId, content: turn.text, now });
      ids.push(id);
      parentId = id;
    }
    if (topic.branch && parentId) {
      const branchId = ulid();
      await insertThread(db, {
        id: branchId, chatId: chat.id, kind: 'clarify', parentThreadId: mainThreadId, anchorType: 'message',
        anchorMessageId: parentId, forkMessageId: parentId, anchorStart: null, anchorEnd: null, anchorText: null,
        title: topic.title, depth: 1, now,
      });
      parentId = null;
      for (const turn of topic.branch) {
        const id = ulid();
        await insertMessage(db, { role: turn.role, id, threadId: branchId, parentId, content: turn.text, now });
        ids.push(id);
        parentId = id;
      }
    }
    idsByTopic.set(topic.id, ids);
  }
  return idsByTopic;
}

export async function seedNotesEvaluation(dataset: NotesEvaluationDataset, options: { withGraph?: boolean } = {}) {
  const db = bunSqliteDriver(':memory:');
  const dir = join(import.meta.dir, '../../core/migrations');
  const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort();
  await migrate(db, await Promise.all(files.map(async (name) => ({
    version: Number(name.slice(0, 4)), sql: await readFile(join(dir, name), 'utf8'),
  }))));
  const now = '2026-01-02T00:00:00.000Z';
  const project = await createProject(db, { title: dataset.title, now });
  const idsByTopic = await appendEvaluationTopics(db, project.id, dataset.topics, now);
  if (options.withGraph === false) return { db, projectId: project.id };
  const sources = await listChatKnowledgeSources(db, project.id);
  const cards: KnowledgeCard[] = dataset.topics.filter((topic) => !topic.excludedFromMap).map((topic) => {
    const ids = new Set(idsByTopic.get(topic.id));
    const refs = sources.filter(({ ref }) => ref.kind === 'message' && ids.has(ref.messageId)).map(({ ref }) => ref);
    return {
      id: topic.id, parentId: null, title: topic.title, description: topic.description,
      aliases: [], revision: 1, discussions: [{ summary: topic.description, sources: refs }],
    };
  });
  await db.transaction(async (tx) => {
    for (const card of cards) await writeKnowledgeCard(tx, project.id, card);
  });
  return { db, projectId: project.id };
}

type EvaluationRequest = {
  phase: string;
  estimatedInputTokens: number;
  promptTokens?: number;
  completionTokens?: number;
  durationMs: number;
  finishReason: string;
};

function asMarkdown(title: string, note: KnowledgeNote): string {
  return `# ${title}\n\n` + note.sections.map((section) => (
    `<a id="section-${section.id}"></a>\n\n## ${section.title}\n\n${section.markdown}`
  )).join('\n\n');
}

async function main() {
  const endpoint = process.env.ABRYS_NOTES_EVAL_URL;
  const model = process.env.ABRYS_NOTES_EVAL_MODEL;
  if (!endpoint || !model) throw new Error('Set ABRYS_NOTES_EVAL_URL and ABRYS_NOTES_EVAL_MODEL for an authorized OpenAI-compatible provider.');
  const url = new URL(endpoint);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP(S) endpoint without credentials in the URL.');
  const output = resolve(process.env.ABRYS_NOTES_EVAL_OUT ?? '/tmp/abrys-notes-evaluation');
  const contextWindow = Number(process.env.ABRYS_NOTES_EVAL_CONTEXT ?? 8192);
  if (!Number.isSafeInteger(contextWindow) || contextWindow < 4096) throw new Error('Specify a context window of at least 4096 tokens.');
  const provider = new OpenAICompatibleProvider(
    { id: 'notes-evaluation', baseUrl: url.href, models: new Map() },
    { fetch, getSecret: async () => process.env.ABRYS_NOTES_EVAL_KEY ?? null },
  );
  const maxOutputTokens = Math.min(4096, Math.floor(contextWindow / 4));
  const budgets: KnowledgeEngineBudgets = {
    inputTokens: contextWindow - maxOutputTokens, outputTokens: maxOutputTokens, maxReadCalls: 32, maxReadTextChars: 24000,
  };
  await mkdir(output, { recursive: true });
  for (const dataset of notesEvaluationDatasets) {
    for (const withGraph of [false, true]) {
      const { db, projectId } = await seedNotesEvaluation(dataset, { withGraph });
      const requests: EvaluationRequest[] = [];
      const signal = AbortSignal.timeout(180_000);
      const completion: KnowledgeModelCompletion = async (request) => {
        const start = performance.now();
        const response = await complete(provider, {
          model, signal, maxOutputTokens: request.maxOutputTokens,
          messages: [{ role: 'system', content: request.system }, { role: 'user', content: request.input }],
        });
        const phase = /"mode":\s*"(plan|section)"/.exec(request.input)?.[1] ?? 'other';
        requests.push({ phase, estimatedInputTokens: estimateTokens(request.system + '\n' + request.input),
          promptTokens: response.usage?.promptTokens, completionTokens: response.usage?.completionTokens,
          durationMs: Math.round(performance.now() - start), finishReason: response.finishReason });
        if (response.finishReason !== 'stop') throw new Error('Incomplete evaluation response.');
        return response.text;
      };
      const start = performance.now();
      const result = await refreshSourceBasedProjectNotes({ db, projectId, engine: generateNotes, complete: completion, budgets, signal });
      const stem = join(output, `${dataset.id}-${withGraph ? 'with-graph' : 'without-graph'}`);
      const sections = result.status === 'refreshed' ? result.note.sections : [];
      const coverage = await Promise.all(sections.map(async (section) => ({
        title: section.title,
        citations: await Promise.all(Object.entries(section.citations).map(async ([key, ref]) => ({
          key, kind: ref.kind, status: (await getKnowledgeSourcePreview(db, projectId, ref)).status,
        }))),
      })));
      if (result.status === 'refreshed') await writeFile(stem + '.md', asMarkdown(dataset.title, result.note));
      const promptTokens = requests.every((request) => request.promptTokens !== undefined)
        ? requests.reduce((total, request) => total + (request.promptTokens ?? 0), 0) : undefined;
      const completionTokens = requests.every((request) => request.completionTokens !== undefined)
        ? requests.reduce((total, request) => total + (request.completionTokens ?? 0), 0) : undefined;
      await writeFile(stem + '.json', JSON.stringify({
        dataset: dataset.id, graphPresent: withGraph, graphUsedForPlanning: false, status: result.status, error: result.status === 'error' ? result.error : undefined,
        durationMs: Math.round(performance.now() - start), requestCount: requests.length,
        promptTokens, completionTokens, requests, coverage, review: dataset.review,
      }, null, 2));
    }
  }
}

if (import.meta.main) await main();
