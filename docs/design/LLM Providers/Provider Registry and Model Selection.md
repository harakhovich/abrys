---
title: "Provider Registry and Model Selection"
tags: [abrys, llm, registry, settings]
status: accepted
related: ["[[LLMProvider Interface]]", "[[Azure OpenAI Provider]]", "[[Model Settings (UX)]]", "[[Schema — Providers and Models]]", "[[Token Budgets by Model]]"]
updated: 2026-10-30
---
# Provider Registry and Model Selection

MVP requirements so new providers (Anthropic, OpenAI, MLX) can be added **without refactoring**:
1. **Provider-agnostic `LLMProvider`** — services get a provider only from the registry.
2. **Registry, not hardcoded Azure**: `providers` are DB rows; factory `kind → class` in `registry.ts`. Azure is just a preset created by onboarding.
3. **Model always stored as pair** `ModelRef = { providerId, modelId }` (for Azure `modelId` = deployment name).
4. **Capability flags** per model (`ModelCapabilities`): streaming, contextWindow, maxOutputTokens, tools, jsonMode, vision, reasoning.
5. **Base URL configurable** for any provider.

## Model Roles

| Role | Tasks (`TaskKind`) | Default |
|---|---|---|
| `chat` | `tutor` (main chat) | Azure · chat-deployment |
| `thread` | `thread` | = `chat` |
| `fast` (compaction and background) | `summary`, `compact`, `knowledge_note`, `memory_extract`, `title`, `map_extract`, `where_else` | Azure · fast-deployment (cheap model); if not set — `chat` |
| `embedding` | indexing and search | Azure · embedding-deployment |

```ts
// packages/core/src/llm/registry.ts
export interface ModelRef { providerId: string; modelId: string }
export interface ModelParams { temperature?: number; maxOutputTokens?: number; contextBudget?: number }
export type ModelRole = 'chat' | 'thread' | 'fast' | 'embedding';

export interface ProviderRegistry {
  get(providerId: string): LLMProvider;
  embedding(): EmbeddingProvider | null;               // null → FTS only
  resolve(role: ModelRole, scope: { projectId?: string; chatId?: string }): { provider: LLMProvider; model: string; params: ModelParams; caps: ModelCapabilities };
  reload(): Promise<void>;                               // after settings change
}
```
**Resolution order**: `chats.model_override` (only `chat`/`thread`) → `projects.model_overrides_json[role]` → global `settings['models.<role>']` → first model of first enabled provider. Parameters (`temperature`, `maxOutputTokens`, `contextBudget`) resolve via the same chain field-by-field.

If the role's provider is unavailable (no key / disabled) — `resolve` throws `ModelUnavailableError{role, reason}`; UI shows banner linking to [[Model Settings (UX)]].

---
Related: [[LLMProvider Interface]] · [[Azure OpenAI Provider]] · [[Model Settings (UX)]] · [[Schema — Providers and Models]] · [[Token Budgets by Model]] · ↑ [[Home]]
