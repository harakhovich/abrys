# Knowledge Map evaluation

Use an endpoint and model that you are authorized to use. Run from the repository root.

```sh
ABRYS_MAP_EVAL_URL=http://127.0.0.1:11434/v1 \
ABRYS_MAP_EVAL_MODEL=<model-id> \
bun run --filter @abrys/learning-knowledge-engine evaluate:map
```

The evaluator opens new in-memory databases and sends synthetic source text. It does not open a user profile. The comparison uses the evaluation-only baseline and the current map engine in the same Core adapter.

| Setting | Default | Purpose |
| --- | --- | --- |
| `ABRYS_MAP_EVAL_CONTEXT` | `16384` | Provider context window. |
| `ABRYS_MAP_EVAL_MAX_CALLS` | `150` | Total provider requests per scenario and variant. |
| `ABRYS_MAP_EVAL_SLICE_CALLS` | `20` | Completions per incremental execution slice. |
| `ABRYS_MAP_EVAL_SCENARIO` | All | Run only `ordered`, `permuted`, `incremental`, or `independent-topics`. |
| `ABRYS_MAP_EVAL_OUT` | `/tmp/abrys-map-evaluation` | Artifact directory. |
| `ABRYS_MAP_EVAL_KEY` | Empty | Key for endpoints that require authentication. |

The ordered and permuted scenarios use the same GPU corpus. The incremental scenario adds Tensix discussions after the initial update. The independent-topics scenario adds coaching and venue economics, followed by a coaching correction and unrelated scheduling.

Each artifact includes request counts, token estimates, provider usage when supplied, duration, context coverage, and baseline or current graph records. Check the execution outcomes before comparing counts. A partial slice saves its checkpoint. The evaluator resumes the same project within the configured request limit.

Use the review questions in each report to inspect the graph. The component count uses hierarchy and semantic links without direction. Duplicate title candidates use normalized titles. Review semantically repeated concepts separately. Invalid patch outcomes include evidence failures and other validation failures. The count of connections missing required evidence is a separate check on the visible graph. Inspect each endpoint citation to verify support for the endpoint.

The synthetic metrics test does not measure model quality. Model evaluation requires an explicit endpoint and model.
