# Project Notes evaluation

Run the deterministic scenarios from the repository root.

```sh
bun test packages/learning-knowledge-engine/test/notesEvaluation.test.ts
```

Set the endpoint and model only for a provider you are authorized to use.

```sh
ABRYS_NOTES_EVAL_URL=http://127.0.0.1:11434/v1 \
ABRYS_NOTES_EVAL_MODEL='your-model-id' \
bun run --filter @abrys/learning-knowledge-engine evaluate:notes
```

Use a configured OpenAI-compatible endpoint. Set `ABRYS_NOTES_EVAL_CONTEXT` to the actual model context window. Set `ABRYS_NOTES_EVAL_OUT` to change the output directory from `/tmp/abrys-notes-evaluation`.

The evaluation uses synthetic interview, algebra, and local inference projects. Each dataset runs with an empty map and with a preloaded map. Both runs omit graph context from planning. This isolates publication from the map and its evidence. It does not evaluate planning with graph context.

Each successful run writes Markdown. The JSON report records the requested phases, duration, available provider token counts, citation availability, and review questions. Read the Markdown and cited sources to assess factual support, corrections, evidence coverage, reading order, and repetition. Mock tests check the pipeline protocol and publication rules.
