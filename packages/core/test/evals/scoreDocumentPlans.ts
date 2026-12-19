import { z } from 'zod';

const pointId = z.string().trim().min(1);
const runSchema = z.object({
  valid: z.boolean(),
  criticalError: z.boolean(),
  points: z.array(z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('required'), id: pointId }),
    z.object({ kind: z.literal('optional'), id: pointId }),
    z.object({ kind: z.literal('incorrect') }),
  ])),
});
const evaluationSchema = z.object({
  configuration: z.object({ sourceSet: pointId, planner: pointId, promptVersion: pointId, judge: pointId }),
  cases: z.array(z.object({
    name: pointId, required: z.array(pointId), runs: z.array(runSchema).min(1),
  })).min(1),
});

function scoreRun(run: z.infer<typeof runSchema>, required: Set<string>) {
  const covered = new Set<string>();
  const optional = new Set<string>();
  let fp = 0;
  for (const point of run.points) {
    if (point.kind === 'incorrect') { fp++; continue; }
    if ((point.kind === 'required') !== required.has(point.id)) throw new Error('Judgment disagrees with the required point list');
    const matches = point.kind === 'required' ? covered : optional;
    if (matches.has(point.id)) fp++;
    else matches.add(point.id);
  }
  if (!run.valid && run.points.length) throw new Error('An invalid plan must have an empty judgment list');
  const correct = covered.size + optional.size;
  return {
    tpRequired: covered.size, tpOptional: optional.size, fp, fnRequired: required.size - covered.size,
    precision: run.points.length ? correct / run.points.length : null,
    requiredRecall: required.size ? covered.size / required.size : null,
    failed: !run.valid || run.points.length === 0, criticalError: run.criticalError,
  };
}

function summarize(scores: (number | null)[]) {
  const available = scores.filter((value): value is number => value !== null);
  return {
    mean: available.length ? available.reduce((sum, score) => sum + score, 0) / available.length : null,
    lowest: available.length ? Math.min(...available) : null,
    unavailable: scores.length - available.length,
  };
}

/** Input contains one human or calibrated judge decision per point in the actual plan. */
export function scoreDocumentPlans(input: unknown) {
  const evaluation = evaluationSchema.parse(input);
  const cases = evaluation.cases.map((entry) => {
    const required = new Set(entry.required);
    if (required.size !== entry.required.length) throw new Error('Duplicate required point in annotation');
    const runs = entry.runs.map((run) => scoreRun(run, required));
    return {
      name: entry.name, runs,
      precision: summarize(runs.map((run) => run.precision)),
      requiredRecall: summarize(runs.map((run) => run.requiredRecall)),
    };
  });
  const runs = cases.flatMap((entry) => entry.runs);
  return {
    configuration: evaluation.configuration, cases,
    precision: summarize(cases.map((entry) => entry.precision.mean)),
    requiredRecall: summarize(cases.map((entry) => entry.requiredRecall.mean)),
    failedRuns: runs.filter((run) => run.failed).length,
    criticalErrorRate: runs.filter((run) => run.criticalError).length / runs.length,
  };
}

if (import.meta.main) {
  const path = Bun.argv[2];
  if (!path) throw new Error('Expected a JSON file with annotated planner runs');
  process.stdout.write(JSON.stringify(scoreDocumentPlans(await Bun.file(path).json()), null, 2) + '\n');
}
