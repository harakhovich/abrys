import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  OpenAICompatibleProvider, complete, estimateTokens, loadVisibleGraph, updateKnowledgeMap, type KnowledgeModelCompletion,
} from '@abrys/core';
import { buildMap } from '../src/buildMap';
import { buildMapBaseline } from './buildMapBaseline';
import { mapEvaluationReview, mapEvaluationTopics } from './mapCorpus';
import { appendEvaluationTopics, seedNotesEvaluation } from './runNotesEvaluation';

const baselineSha = 'eb697cc492ca045dd74944f048df1c2d28f64a29';

async function main() {
  const endpoint = process.env.ABRYS_MAP_EVAL_URL;
  const model = process.env.ABRYS_MAP_EVAL_MODEL;
  if (!endpoint || !model) throw new Error('Set ABRYS_MAP_EVAL_URL and ABRYS_MAP_EVAL_MODEL for an authorized model.');
  const url = new URL(endpoint);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP(S) URL without credentials.');
  const windowSize = Number(process.env.ABRYS_MAP_EVAL_CONTEXT ?? 16384);
  const maxCalls = Number(process.env.ABRYS_MAP_EVAL_MAX_CALLS ?? 150);
  if (!Number.isSafeInteger(windowSize) || windowSize < 4096 || !Number.isSafeInteger(maxCalls) || maxCalls < 1) {
    throw new Error('Specify a context window of at least 4096 and a positive call limit.');
  }
  const output = resolve(process.env.ABRYS_MAP_EVAL_OUT ?? '/tmp/abrys-map-evaluation');
  await mkdir(output, { recursive: true });
  const provider = new OpenAICompatibleProvider(
    { id: 'map-evaluation', baseUrl: url.href, models: new Map() },
    { fetch, getSecret: async () => process.env.ABRYS_MAP_EVAL_KEY ?? null },
  );
  const outputTokens = Math.min(4096, Math.floor(windowSize / 4));
  const budgets = { inputTokens: windowSize - outputTokens, outputTokens, maxReadCalls: 24, maxReadTextChars: 24000 };
  const reverseGroups = [...mapEvaluationTopics.slice(0, 3), ...mapEvaluationTopics.slice(9, 12),
    ...mapEvaluationTopics.slice(3, 9), ...mapEvaluationTopics.slice(12)];
  const scenarios = [
    { id: 'ordered', topics: mapEvaluationTopics, later: [] },
    { id: 'permuted', topics: reverseGroups, later: [] },
    { id: 'incremental', topics: mapEvaluationTopics.slice(0, 12), later: mapEvaluationTopics.slice(12) },
  ];
  for (const { id, topics, later } of scenarios) {
    for (const [variant, engine] of [['A', buildMapBaseline], ['B', buildMap]] as const) {
      const { db, projectId } = await seedNotesEvaluation({
        id, title: 'GPU and inference evaluation', card: '', topics, review: mapEvaluationReview,
      });
      const requests: { inputTokens: number; durationMs: number; promptTokens?: number | undefined; outputTokens?: number | undefined; catalogue: string }[] = [];
      const signal = AbortSignal.timeout(300_000);
      const completion: KnowledgeModelCompletion = async (request) => {
        if (requests.length >= maxCalls) throw new Error('Evaluation call limit reached.');
        const measure = {
          inputTokens: estimateTokens(request.system + '\n' + request.input), durationMs: 0,
          catalogue: /"cards":"(full|titles|partial)"/.exec(request.input)?.[1]
            ?? /"graphCoverage":\s*"(complete|incomplete)"/.exec(request.input)?.[1] ?? 'unavailable',
          promptTokens: undefined as number | undefined, outputTokens: undefined as number | undefined,
        };
        requests.push(measure);
        const start = performance.now();
        try {
          const result = await complete(provider, {
            model, signal, maxOutputTokens: request.maxOutputTokens,
            messages: [{ role: 'system', content: request.system }, { role: 'user', content: request.input }],
          });
          measure.promptTokens = result.usage?.promptTokens;
          measure.outputTokens = result.usage?.completionTokens;
          if (result.finishReason !== 'stop') throw new Error('Incomplete model response.');
          return result.text;
        } finally {
          measure.durationMs = Math.round(performance.now() - start);
        }
      };
      const start = performance.now();
      const update = () => updateKnowledgeMap({ db, projectId, engine, complete: completion, budgets, signal });
      const initial = await update();
      if (later.length) await appendEvaluationTopics(db, projectId, later, '2026-01-03T00:00:00.000Z');
      const final = later.length && initial.status !== 'error' ? await update() : null;
      const graph = await loadVisibleGraph(db, projectId, undefined);
      await writeFile(join(output, `${id}-${variant}.json`), JSON.stringify({
        variant, baselineSha, model, budgets, initial, final, durationMs: Math.round(performance.now() - start),
        requests, cards: graph.cards, connections: graph.connections,
      }, null, 2));
    }
  }
  await writeFile(join(output, 'review.txt'), mapEvaluationReview.join('\n') + '\n');
}

if (import.meta.main) await main();
