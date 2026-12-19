---
title: "Schema — Providers and Models"
tags: [abrys, data-model, llm, settings]
status: accepted
related: ["[[DB Schema — Overview]]", "[[Provider Registry and Model Selection]]", "[[Model Settings (UX)]]", "[[Token Budgets by Model]]"]
updated: 2026-10-30
---
# Schema — Providers and Models

```sql
-- 0001_init.sql (8/8)
CREATE TABLE providers (                       -- secrets NOT here: keyring service 'abrys', account 'provider:<id>'
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                          -- 'azure_openai' | 'openai_compatible' | (later 'mlx', ...) — validated in zod, no CHECK
  display_name TEXT NOT NULL,
  base_url TEXT NOT NULL,                      -- Azure: https://<res>.openai.azure.com ; compat: http://127.0.0.1:11434/v1
  config_json TEXT NOT NULL DEFAULT '{}',      -- Azure: {"apiMode":"v1","apiVersion":"2024-10-21","authHeader":"api-key"}
  enabled INTEGER NOT NULL DEFAULT 1,
  has_secret INTEGER NOT NULL DEFAULT 0,
  last_test_json TEXT,                         -- {"ok":true,"latencyMs":420,"at":"..."} | {"ok":false,"error":{...}}
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE provider_models (                 -- for Azure: deployments; for compat: selected models
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,                      -- deployment name / model id
  label TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('chat','fast','embedding','any')),
  capabilities_json TEXT NOT NULL,             -- ModelCapabilities (+ "dim" for embeddings)
  PRIMARY KEY (provider_id, model_id)
);
```
Model settings are in `settings` (key/value JSON, [[Schema — Profile and Settings]]):

| Key | Value |
|---|---|
| `models.chat` / `models.thread` / `models.fast` / `models.embedding` | `{"providerId":"azure-1","modelId":"gpt-chat"}` (`thread` may be `null` = same as `chat`) |
| `models.params.<role>` | `{"temperature":0.4,"maxOutputTokens":1200,"contextBudget":"auto"}` |

Overrides: `projects.model_overrides_json` = `{ "chat": {ref, params}, "fast": {...} }` (added by migration in `projects`), `chats.model_override` = `{ref, params}` (chat/threads only).

---
Related: [[DB Schema — Overview]] · [[Provider Registry and Model Selection]] · [[Model Settings (UX)]] · [[Token Budgets by Model]] · ↑ [[Home]]
