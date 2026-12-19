---
title: "Model Picker"
tags: [abrys, ux, models]
status: accepted
related: ["[[Input Field]]", "[[Model Settings (UX)]]", "[[Token Budgets by Model]]", "[[Provider Registry and Model Selection]]"]
updated: 2026-10-30
---
# Model Picker

```
┌ Model for this chat ─────────────────────────┐
│ ☁ Azure OpenAI                                  │
│  ✓ GPT (chat) · gpt-chat        128k             │
│    GPT fast · gpt-fast      128k                 │
│ 🖥 Ollama (local)              ⚠ not running     │
│    qwen3:8b                    8k                │
│ ─────────────────────────────────────────────── │
│ As in project "Group Theory"                    │
│ Configure models…                               │
└────────────────────────────────────────────────┘
```
- Only models with `chat`/`any` purpose from enabled providers are shown; effective budget alongside ([[Token Budgets by Model]]).
- Each model appears once. Label in the input and list contains the last segment of the name, e.g., `glm-5.3` for `zai-org/glm-5.3`. When no models are available the model picker is hidden; the no-model banner links to Settings.
- Selection writes `chats.model_override`; "As in project" — resets it.
- Unavailable (no network, no key, endpoint down) — dimmed with reason and action ("Open settings").

---
Related: [[Input Field]] · [[Model Settings (UX)]] · [[Token Budgets by Model]] · [[Provider Registry and Model Selection]] · ↑ [[Home]]
