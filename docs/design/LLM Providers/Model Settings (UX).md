---
title: "Model Settings (UX)"
tags: [abrys, ux, settings, llm]
status: accepted
related: ["[[Settings Window]]", "[[Provider Registry and Model Selection]]", "[[Azure OpenAI Provider]]", "[[OpenAI-Compatible Provider]]", "[[Schema — Providers and Models]]"]
updated: 2026-11-10
---
# Model Settings (UX)

Tab **"Models"** in [[Settings Window]] and "Models" tab in project settings (overrides).

## Added Models List

Per user decision on 2026-10-31, the main screen is a large list of models, one row per model (including models from the same provider).

- If no models: centered "No models added yet", below it an "Add model" button. Form doesn't take over the screen.
- If models exist: model name, underneath provider inferred from URL (Azure, Nebius or host for other addresses), compact default-model badge. "+" button at top right.
- "Add model" opens a three-field form in the same panel: API URL, model/deployment ID, API key. Platform/type selector and connection name were removed per user decision. New connections use OpenAI-compatible v1 with Bearer auth; for Azure a resource URL without path is expanded with `/openai/v1`, full API URL is preserved. Provider name is derived from hostname and not used for key lookup.
- Saving returns to the list and refreshes the chat selector. Cancel creates no record. Real connection check is preserved.
- Row "⋯" menu contains test connection, set as default, and delete model. Confirmation preserves chats and messages, clears references to the deleted model in roles and overrides (params kept). If the default chat model is deleted, the remaining available chat model is selected. Connection is deleted with its last model. In the same transaction a key-cleanup job is recorded (connection ID only). Keychain is called after COMMIT: on SQL/COMMIT failure the key is untouched; on Keychain failure the model is already deleted, the job remains and a retry-cleanup button is shown. Successful key deletion is idempotent.
- List doesn't show internal provider IDs. Key is stored in OS Keychain and cached only in process memory after first successful read; key update/deletion immediately refreshes the cache, access failure is not retried via network retry.
- External MLX servers can still be configured as OpenAI-compatible endpoints.

### Local models on Apple Silicon

The MLX-enabled build adds **Local models** to the Models tab. It opens with hardware-based recommendations. Users can search by name and turn recommendations off. Each result shows its download size when known; a recommendation can also show estimated memory.

Install downloads the selected revision and shows progress, verification, cancellation, and errors. Leaving the panel cancels an active install. The installed list works offline. Installed text models appear in the existing chat picker with a local label. A chat that selects a local model also uses it for titles and summaries. Embeddings remain a separate provider setting.

The app starts the worker on the first local inference request. A request for a different local model unloads the previous one. The Rust host owns the worker and its loopback credentials. Search, installation, and inventory use a separate one-shot command.

Connection identity is `providerId`, model identity is pair `(providerId, modelId)`, including same URLs and signatures. Checking a saved model runs from its menu and loads config/key only for that pair. Checking a new form uses its own temporary ID and only the entered key; matching URL doesn't grant access to other saved keys. Verification and subsequent save of the new form use one ID. Providers are created by core `settings/testConnection.ts`; platform passes HTTP and Keychain access.

Default model is chosen via visible radio in the row or via "⋯ → Use as default". The first saved chat model becomes default automatically; subsequent additions keep the current selection. Switching saves to `models.chat`, affects chats without explicit override. UI responds immediately, on write error restores previous choice and shows notification.

Connection check shows spinner/compact status in the selected model's row, and detailed result in a toast without shifting the list. In the new form state is on the check button itself, resets on field edits. Statuses are results of the last check in the current window.

Advanced role and param settings below remain a separate scope.

## Azure OpenAI Form
```
┌ Azure OpenAI ───────────────────────────────────────────── × ┐
│ Name           [Azure OpenAI                            ]      │
│ Endpoint       [https://my-res.openai.azure.com         ]      │
│ API            (•) v1 (recommended)  ( ) legacy               │
│                api-version [2024-10-21] (legacy only)         │
│ API key        [••••••••••••••••••••••••••] 👁  Stored in      │
│                OS keychain, not in files.                    │
│ Deployments                                                   │
│  Name        Purpose       Context  Max response  Flags         │
│  [gpt-chat ]  [chat    ▾]   [128000]  [16384]  ☑stream ☐reasoning ☑json │
│  [gpt-fast ]  [background▾] [128000]  [16384]  ☑stream          │
│  [text-emb ]  [embeddings▾] —         —        dim [1536]       │
│  [+ deployment]                                               │
│ [Test connection]   ✓ gpt-chat 420 ms · ✓ text-emb 1536     │
│                                  [Cancel]  [Save]            │
└──────────────────────────────────────────────────────────────┘
```

## Parameters (dialog "Parameters…" and project override)

Per user clarification on 2026-11-10, response limit is **env-only**, without new UI/SQL settings. `LLM_MAX_OUTPUT_TOKENS` defaults to empty/absent: chat/thread have no default 1200, and the app doesn't send `max_tokens` / `max_completion_tokens` to the API. Model and provider limits remain. A positive integer enables an optional chat/sub-chat ceiling; lower explicit scoped limit is preserved. Zero, negative, fractional and non-numeric values cause an explicit config error. Variable is read by Vite at dev/build start, not at launch of already-built frontend. Message badges and actions are not expanded by this change.

| Parameter | Range | Default | Note |
|---|---|---|---|
| Temperature | 0–2, step 0.1 | chat 0.4 · background 0.2 | hidden and disabled for reasoning models (hint "model doesn't support it") |
| Max response tokens | env: empty or positive integer | empty for chat/sub-chats · background 600 | `LLM_MAX_OUTPUT_TOKENS`; no UI; explicit value is capped by model capabilities |
| Context budget | `auto` or 2k … `caps.contextWindow` | auto = [[Token Budgets by Model]] | below 4k — warning |

**Project override**: Project page → ⋯ → "Project models": for each role "As in global settings" or specific model + params. Chat header shows model badge; selection in [[Model Picker]] writes `chats.model_override`.

## Validation (zod schema in `core/settings/providerConfig.ts`, shared for UI and tests)
- Endpoint: `https://`, no path after domain (if full URL with `/openai/...` pasted — suggest trimming); for Azure — domain `*.openai.azure.com` or `*.cognitiveservices.azure.com` / `*.services.ai.azure.com` (otherwise warning, not error).
- Deployment name: `^[A-Za-z0-9._-]{1,64}$`.
- Exactly one role per deployment row; role `chat` required; `embedding` — recommended (without it search is FTS-only — banner).
- Context ≥ 2048, max response < context.
- Key: non-empty for Azure; on save — keychain first, then DB (`has_secret=1`).

## States and Errors

| State | Display |
|---|---|
| Not configured | empty state "No models added yet" + "Add model" button |
| Checking | spinner on button, fields locked, 10s timeout |
| Success | ✓ per deployment with latency |
| 401/403 | key field in red: "Key not accepted by resource" |
| 404 | deployment row in red: "Not found on resource" |
| Network/DNS | "Endpoint unreachable — check address and network" |
| 429 | "Resource overloaded or quota exceeded — key is valid" (yellow, save allowed) |
| Content filter on ping | considered connection success |
| Embedding model changed | dialog: "Materials will be reindexed (N chunks)" → background reindex |
| Key changed outside app | new value read on next process start; in-app changes update session cache immediately |
Data — [[Schema — Providers and Models]].

---
Related: [[Settings Window]] · [[Provider Registry and Model Selection]] · [[Azure OpenAI Provider]] · [[OpenAI-Compatible Provider]] · [[Schema — Providers and Models]] · ↑ [[Home]]
