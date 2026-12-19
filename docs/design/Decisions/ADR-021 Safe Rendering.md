---
title: "ADR-021 Safe Rendering"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Message Rendering]]", "[[Formatting Contract]]"]
updated: 2026-10-30
---
# ADR-021 Safe Rendering

> [!note] ADR · status: accepted · 2026-10-30 · topic: Response rendering

## Context
Model responses contain Markdown, LaTeX, diagrams and charts — untrusted input.

## Decision
No raw HTML; `rehype-sanitize`; Mermaid `strict`; Vega via interpreter without `eval`; inline data only; CSP without `unsafe-eval`; ErrorBoundary per block; render heavy blocks after streaming finishes.

## Why
- No XSS via model response; render errors don't break the message.

## Consequences and Trade-offs
Some Vega/Mermaid features unavailable.

---
Related: [[Message Rendering]] · [[Formatting Contract]] · ↑ [[Home]]
