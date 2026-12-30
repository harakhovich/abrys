# Knowledge Notes evaluation

## Audit

| Area | Behavior before this change | Change |
| --- | --- | --- |
| Demo and production | Browser fixtures use deterministic data. Normal builds call the selected provider through Core and the Learning engine. | Keep these paths separate. The evaluator calls the same engine and publication operation with synthetic data. |
| Scope and evidence | Project and card publications are independent. The planner uses graph metadata and discussion accounts. The writer opens original messages and permitted material passages. | Keep original evidence as the basis for claims. Prioritize a sample across topics when many handles compete for the read budget. Give later and earlier discussions early positions in that sample. |
| Planning and continuity | Small first publications use one request. Larger documents and refreshes use a plan and independent section requests. Writers see their own item without the document outline. | Pass the enabled project objective and a bounded outline. Plan large candidate sets in batches. Use temporary keys that remain unique across batches. |
| Input budget | The engine checks prompt size and drops evidence that does not fit. Core previously also spent one read budget across the planner and every writer call. | Assign each call a new read budget. Keep the publication source catalog and evidence checks. Fail without replacing the prior document if the plan cannot cover the required graph records. |
| Corrections and grounding | Prompts distinguish corrections, questions, and suggestions. Core validates source handles, quotes, and section links. | Ask for supported assumptions, examples, calculations, and decisions. Require source placement near consequential claims. Explicitly distinguish approved answers, drafts, and unknown outcomes. |
| Refresh | Core keeps sections with unchanged dependencies and valid links. Its evidence tracking used the difference between two build-wide sets. A repeated opened passage could be absent from a later section's evidence. | Track every source opened by each writer call. Regenerate a matched section if its saved evidence loses access or changes. Keep stable IDs. Replace lineage for rewritten sections and retain the prior lineage only for retained sections. |
| Material boundary | Core checks material scope before reading and again before publication. | Separate sections when material and multiple graph records are in scope. Omit other generated headings from writer context when material access can change. Keep a safe independent section readable after revocation. |

Core still validates full graph coverage and publishes one transaction. Reading Notes does not generate them. Summary refresh does not write Notes. The database, generation transport, and learning vertical selection stay the same.

## Run with a provider

Run from the repository root with an endpoint and model that you are authorized to use.

```sh
ABRYS_NOTES_EVAL_URL=http://127.0.0.1:11434/v1 \
ABRYS_NOTES_EVAL_MODEL=<model-id> \
bun run --filter @abrys/learning-knowledge-engine evaluate:notes
```

Set `ABRYS_NOTES_EVAL_CONTEXT` to the model's context window when it differs from 8192. Set `ABRYS_NOTES_EVAL_OUT` to change the artifact directory. If the endpoint requires a key, supply it through `ABRYS_NOTES_EVAL_KEY`. The evaluator does not open a user profile or change provider settings.

Each synthetic dataset uses an in-memory project. The run writes project and card Markdown and separate JSON reports. The reports include the document outline, graph dependency coverage, citation resolution status, calls by phase, estimated input tokens, provider usage when available, and duration. They do not include prompts or private source data.

Read the Markdown against the review questions in each report. Check completeness, fidelity, relevance, reading order, duplicate explanations, and whether each citation supports the claim next to it. A resolved source is not proof of factual support.

## Verification and limits

The offline tests exercise all three datasets with scripted completions. At a nine-read budget, each five-card project uses two plan requests and five section requests. A read of the published document adds no requests. The card publication is separate.

The scripted tests verify the pipeline and evidence boundaries. They do not show that a model writes a good document. This change has no live model evaluation. The evaluator uses existing configured limits and requires an explicit endpoint and model. Large projects still have a bounded publication size. Required graph cards must be covered, so the evaluator keeps the unrelated scheduling conversation outside the candidate graph. Test relevance separately when the map itself includes unrelated cards.
