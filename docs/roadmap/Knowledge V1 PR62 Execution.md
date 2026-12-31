# Knowledge V1 PR #62 execution record

This record applies the product decision in `Abrys-PR62-Knowledge-V1-Final-RU.md` dated December 31, 2026.
It supersedes earlier decisions on generation, freshness, and background updates.

## Baseline

- PR #62 was open against `main` at `eb697cc492ca045dd74944f048df1c2d28f64a29`.
- Its merge base with `main` was `3a691f1871093be772185a617830acd08d2d8fff`. The branch was 89 commits ahead.
- The existing schema stores the graph and both Notes scopes in SQLite. Card summary data is in the saved card payload.
- No local tag contained the baseline commit. Installed builds and the content of active profiles were not inspected.
- Keep old Summary data, published Card Notes, and applied migrations. The project UI does not generate either legacy artifact.

## Final iteration

The final iteration replaces the older compatibility decisions below. Main ends at migration 0016. Migration 0017 limits fresh Notes storage to one project publication. It removes the Card Notes route and the independent Summary generator. Existing development databases are not removed.

- Map can maintain independent topic trees. Semantic links can cross trees without changing parent links.
- A chat-only batch cannot read graph records with restricted lineage. A batch that uses an authorized material may read both topic areas and keeps conservative dependencies for restricted context it received.
- Return partial progress after a committed checkpoint when a slice reaches its execution limit. Continue after a delay. A batch that cannot make progress within its limit reports an error.
- Plan before writing for every Project Notes request. Reuse section keys across source portions. Split a large topic into bounded sections. Graph context is optional and is omitted in V1.
- Review live model output and desktop concurrency before merge. See the evaluation commands in README.

## Earlier product rules

- Project Notes reads approved original sources. Do not send graph descriptions, AI links, or card summaries to the project writer.
- The planner assigns original source handles to each section. The writer opens only the assigned material.
- Only Generate and Update publish project Notes. Store the input versions with the publication in the same transaction. An idle reader makes no model request.
- A map update and a Notes publication track different source versions. A new eligible discussion can make Notes stale without changing the map.
- Preserve the previous permitted publication after an error. Hide a publication when its recorded inputs lose access and the text cannot be isolated safely.
- Keep the existing map and navigation. The inspector reads the saved card description. Keep published Card Notes readable by direct link.
- Use the authorized compact graph catalog for map discovery. The model can ask for more evidence before it submits a patch. An AI inference cites sources for both endpoints.
- Only explicit correction evidence can retire a link. Hide is user feedback. An equivalent proposal with overlapping evidence must not restore a hidden link.
- Activate updates when the user opens Map. Wait 90 seconds after a conversation ends. Start a pending update within 10 minutes when the executor is free.
- A remote model needs permission for background map work. Bind permission to the project, model, provider, and endpoint. A manual update does not grant permission.
- Use an expiring SQLite lease to coordinate map updates. Renew it while the update runs. Recheck ownership before a request and before commit.
- Book Knowledge reads approved passages and user-authored turns with a verified text anchor. Every anchor range must remain approved. Exclude assistant turns and book chats without proven reading scope. Show incomplete coverage when book discussions exist.

## Evaluation

Use the synthetic corpus with 15 chats, 300 unique message rows, and five branches.
Run both builders with the same authorized configuration:

```sh
ABRYS_MAP_EVAL_URL=http://127.0.0.1:11434/v1 \
ABRYS_MAP_EVAL_MODEL=<model-id> \
bun run --filter @abrys/learning-knowledge-engine evaluate:map
```

The runner uses separate in-memory databases and writes local artifacts.
It runs ordered, reordered, and incremental scenarios.
Variant A uses the retained baseline builder with the current Core adapter.
For a release decision, repeat the baseline on the original SHA and compare the manual review sheets.
The regression for card 74 of 80 checks availability and citation binding separately.
A scripted completion does not measure real model quality.

Real-model A/B comparison, semantic spoiler review, and native multi-window cancellation need a separate run.
