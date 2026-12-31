import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  OpenAICompatibleProvider, complete, estimateTokens, loadVisibleGraph, updateKnowledgeMap, type KnowledgeMapUpdateInput,
  type KnowledgeMapUpdateResult,
} from '@abrys/core';
import { buildMap } from '../src/buildMap';
import { buildMapBaseline } from './buildMapBaseline';
import { independentMapTopics, mapEvaluationReview, mapEvaluationTopics } from './mapCorpus';
import { summarizeMap } from './mapMetrics';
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
  const execution = {
    maxCompletions: Number(process.env.ABRYS_MAP_EVAL_SLICE_CALLS ?? 20),
    maxElapsedMs: 300_000,
  };
  if (!Number.isSafeInteger(execution.maxCompletions) || execution.maxCompletions < 8) {
    throw new Error('Specify at least eight completions per execution slice.');
  }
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
    {
      id: 'independent-topics',
      topics: [...mapEvaluationTopics, ...independentMapTopics.slice(0, 2)],
      later: independentMapTopics.slice(2),
    },
  ];
  const onlyScenario = process.env.ABRYS_MAP_EVAL_SCENARIO;
  if (onlyScenario && !scenarios.some(({ id }) => id === onlyScenario)) throw new Error('Unknown map evaluation scenario.');
  for (const { id, topics, later } of scenarios.filter(({ id }) => !onlyScenario || id === onlyScenario)) {
    for (const [variant, engine] of [['A', buildMapBaseline], ['B', buildMap]] as const) {
      const { db, projectId } = await seedNotesEvaluation({
        id, title: 'GPU and inference evaluation', topics, review: mapEvaluationReview,
      });
      const requests: {
        inputTokens: number; durationMs: number; promptTokens?: number | undefined; outputTokens?: number | undefined;
        catalogue: string; edgesOmitted: boolean; detailsTruncated: boolean; repair: boolean;
      }[] = [];
      const signal = AbortSignal.timeout(300_000);
      const completion: KnowledgeMapUpdateInput['complete'] = async (request, requestSignal = signal) => {
        if (requests.length >= maxCalls) throw new Error('Evaluation call limit reached.');
        const measure = {
          inputTokens: estimateTokens(request.system + '\n' + request.input), durationMs: 0,
          catalogue: /"cards":"(full|titles|partial)"/.exec(request.input)?.[1]
            ?? /"graphCoverage":\s*"(complete|incomplete)"/.exec(request.input)?.[1] ?? 'unavailable',
          promptTokens: undefined as number | undefined, outputTokens: undefined as number | undefined,
          edgesOmitted: request.input.includes('"edgesComplete":false'),
          detailsTruncated: request.input.includes('"detailsTruncated":true'),
          repair: request.system.includes('Repair: Return a valid apply response'),
        };
        requests.push(measure);
        const start = performance.now();
        try {
          const result = await complete(provider, {
            model, signal: requestSignal, maxOutputTokens: request.maxOutputTokens,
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
      async function updateUntilCurrent() {
        const outcomes: KnowledgeMapUpdateResult[] = [];
        while (requests.length < maxCalls) {
          const outcome = await updateKnowledgeMap({ db, projectId, engine, complete: completion, budgets, execution, signal });
          outcomes.push(outcome);
          if (outcome.status !== 'partial') break;
        }
        return outcomes;
      }
      const initial = await updateUntilCurrent();
      const last = initial.at(-1)?.status;
      const runIncremental = later.length && (last === 'committed' || last === 'up-to-date');
      if (runIncremental) await appendEvaluationTopics(db, projectId, later, '2026-01-03T00:00:00.000Z');
      const final = runIncremental ? await updateUntilCurrent() : [];
      const graph = await loadVisibleGraph(db, projectId, undefined);
      const review = id === 'independent-topics' ? [
        ...mapEvaluationReview,
        'Keep engineering management and venue economics as independent subjects.',
        'Update the existing coaching topic to biweekly check-ins without inventing an outcome.',
        'Temporary scheduling should not become an educational topic or a parent for other subjects.',
      ] : mapEvaluationReview;
      const outcomes = [...initial, ...final];
      await writeFile(join(output, `${id}-${variant}.json`), JSON.stringify({
        variant, baselineSha, model, budgets, execution, initial, final, durationMs: Math.round(performance.now() - start),
        metrics: {
          ...summarizeMap(graph.cards, graph.connections),
          modelCalls: requests.length,
          estimatedInputTokens: requests.reduce((sum, { inputTokens }) => sum + inputTokens, 0),
          promptTokens: requests.every(({ promptTokens }) => promptTokens !== undefined)
            ? requests.reduce((sum, { promptTokens }) => sum + (promptTokens ?? 0), 0) : null,
          outputTokens: requests.every(({ outputTokens }) => outputTokens !== undefined)
            ? requests.reduce((sum, { outputTokens }) => sum + (outputTokens ?? 0), 0) : null,
          partialOutcomes: outcomes.filter(({ status }) => status === 'partial').length,
          invalidPatchOutcomes: outcomes.filter((outcome) => outcome.status === 'error' && outcome.error.code === 'invalid-output').length,
          maximumCallsReached: requests.length >= maxCalls,
        },
        review, requests, cards: graph.cards, connections: graph.connections,
      }, null, 2));
    }
  }
  await writeFile(join(output, 'review.txt'), mapEvaluationReview.join('\n') + '\n');
}

if (import.meta.main) await main();
