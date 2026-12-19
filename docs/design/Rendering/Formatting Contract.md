---
title: "Formatting Contract"
tags: [abrys, rendering, prompts]
status: accepted
related: ["[[Message Rendering]]", "[[Tutor System Prompt]]", "[[Citations and Sources]]"]
updated: 2026-11-12
---
# Formatting Contract

Excerpt from the system prompt (`core/prompts/formattingContract.ts`), shared across all models:
```
FORMAT RULES
- Write GitHub-flavored Markdown. No raw HTML.
- Math: inline \( ... \), display \[ ... \] or $$...$$ on their own lines. Bare $ is literal text (currency or the symbol); never use $...$ for math. Never put math in code blocks.
- Code: fenced blocks with a language tag.
- Diagrams: ```mermaid fenced blocks (flowchart, sequence, graph) only when structure helps.
- Charts: ```vega-lite with a complete JSON spec and inline data.values (no URLs).
- Function graphs: ```function-plot with JSON {"data":[{"fn":"..."}],"xAxis":{"domain":[a,b]}}.
- Cite retrieved sources as [S1], [S2] exactly as labeled. Do not invent labels.
- Keep tables small (≤ 8 columns).
```
Snapshot test: the contract is present in the system prompt for all `tutor`/`thread` tasks; background tasks get a trimmed variant (Markdown + LaTeX only).

---
Related: [[Message Rendering]] · [[Tutor System Prompt]] · [[Citations and Sources]] · ↑ [[Home]]
