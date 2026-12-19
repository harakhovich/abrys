---
title: "Message Rendering"
tags: [abrys, rendering, ux, security]
status: accepted
related: ["[[Formatting Contract]]", "[[US-12 Rich Rendering]]", "[[Message — Anatomy]]", "[[ADR-021 Safe Rendering]]", "[[Message Rendering]]"]
updated: 2026-11-12
---
# Message Rendering

Component `MarkdownRenderer` (`apps/desktop/src/components/Markdown.tsx`), source preparation — `core/render/markdownSource.ts`. Every message goes through a single Markdown AST: formulas don't cut paragraphs, lists, or tables into separate documents. `core/render/blocks.ts` retains the block-parsing & diagram-validation API.

| Capability | Implementation |
|---|---|
| GFM (tables, task lists, strikethrough, autolinks) | `react-markdown` + `remark-gfm` |
| Formulas `$$…$$`, `\(…\)`, `\[…\]` | normalisation outside fenced/inline code; `remark-math` inside the shared AST; React KaTeX components (`throwOnError:false`, `strict:'ignore'`, `trust:false`). Inline formulas stay in paragraphs/cells; display formulas are centred |
| Code | Shiki (lazy grammars, theme per light/dark), "Copy" button, language name |
| Mermaid | block ```mermaid```; `mermaid.render` with `securityLevel:'strict'`, isolated container; renders once the block is closed |
| Vega-Lite | block ```vega-lite``` (JSON spec); `vega-embed` with `ast: true` + `vega-interpreter` (no `eval`, CSP-safe); data only inline (`data.values`), external URLs blocked |
| Function plots | block ```function-plot``` (JSON — `{ "data":[{"fn":"x^2"}], "xAxis":{"domain":[-3,3]} }`) → `function-plot` |
| Tables | own horizontal-scroll container with keyboard access; native table layout; headers don't hyphenate; body wraps by word. Formulas and their inner pipes don't break cells |
| Links | only `http(s)`, opened in the system browser (`plugin-opener`) with `rel=noopener` |

**Security** ([[ADR-021 Safe Rendering]]): raw HTML is **disabled** (no `rehype-raw`); `rehype-sanitize` uses a schema extended only for KaTeX classes; Mermaid/Vega SVGs are inserted post-DOMPurify (mermaid dependency); CSP in `tauri.conf.json` forbids `unsafe-eval` and external scripts; images only as `data:`/`asset:`.

**Dollar sign & formula streaming**: lone `$` is always text (prices, currency, legacy `$x$`). Explicit `\(…\)`, `\[…\]`, and `$$…$$` are normalised for the shared AST; bare dollars are escaped only in the view, preserving source offsets. Unfinished formulas stay as text until closed — no synthetic closing delimiters are injected. Erroneous but closed TeX renders via a KaTeX fallback showing the source. The DB never mutates. Formulas in a stand-alone TeX document inside a code fence retain LaTeX syntax, including `$…$`.

**Formula layout**: commas, periods, and adjacent punctuation stay in one non-breaking run with an inline formula. A long formula never breaks mid-expression: in a regular paragraph the formula itself scrolls; in a table — the table scrolls. Display formulas have vertical margins and are centred; if wider than the message they offer a horizontal scroll from the expression's start. Neither the page nor the feed ever widens horizontally.

**Render errors**: each block owns its `ErrorBoundary` → `RenderErrorBlock`: "Failed to render diagram" + "Show source" + "Copy"; the message text stays readable. KaTeX errors — formula in red monospace with an error tooltip.

**Inline-formula baseline**: the scrollable wrapper uses `inline-flex` with baseline alignment. `inline-block` with `overflow:auto` synthesised the baseline from the box's bottom edge, lifting TeX by ~7 px. A check measures the real baselines of KaTeX vs. surrounding text (tolerance < 1 px) in paragraphs, lists, and cells at 1280/375 px; fractions and indices preserve height & scroll behaviour.

---
Related: [[Formatting Contract]] · [[US-12 Rich Rendering]] · [[Message — Anatomy]] · [[ADR-021 Safe Rendering]] · [[Message Rendering]] · ↑ [[Home]]
