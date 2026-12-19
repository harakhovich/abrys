---
title: "Token Budgets by Model"
tags: [abrys, context, llm, budget]
status: accepted
related: ["[[Context Manager]]", "[[Provider Registry and Model Selection]]", "[[Model Settings (UX)]]", "[[Context Indicator]]"]
updated: 2026-11-10
---
# Token Budgets by Model

```
inputBudget(model) = min(userCap ?? ∞, caps.contextWindow) − reserveOutput − safety
reserveOutput      = min(params.maxOutputTokens, caps.maxOutputTokens), if a limit is set
                   = 0, if no limit is set
safety             = max(256, 3% of window)       # token-estimate margin
softTarget         = min(inputBudget, 24_000) when contextBudget='auto'
```
An empty/missing env var `LLM_MAX_OUTPUT_TOKENS` is not turned into a number in chat/sub-chat API requests: both `max_tokens` and `max_completion_tokens` are absent, and the auto-computed reserve does not reduce the input. Space for a hypothetical answer is not taken from history; the provider may use the remaining window and finish by its own limit. This is a temporary solution per the 2026-11-27 request; finer-grained reserves and truncation behaviour are tracked in issue #121. The background `fast` role retains an explicit default of 600 tokens. Per user decision on 2026-11-10 there is no separate UI for this parameter.

- **Auto mode** does not target the whole window but `softTarget` (24k): cheaper, faster — models underutilize the middle of a very long context. The user can raise it to the model window.
- Window and response ceiling come from `provider_models.capabilities_json` (for Azure the user enters/confirms them when adding a deployment; presets for known families fill them in).
- Compaction threshold: when the next-request estimate exceeds 85% of `softTarget`, trigger background compaction ([[Compaction]]) so the turn does not stall.
- The last 6 turns are kept verbatim; emergency compaction of exactly those turns is not used for artificial reserves. The separate fixed reserve of 2400 for future tools/search has been removed: the budget reflects the actual request context, not a hypothetical next tool exchange.
- Minimum viable window is 4096; below that, the model is unavailable for the `chat` role.

---
Related: [[Context Manager]] · [[Provider Registry and Model Selection]] · [[Model Settings (UX)]] · [[Context Indicator]] · ↑ [[Home]]
