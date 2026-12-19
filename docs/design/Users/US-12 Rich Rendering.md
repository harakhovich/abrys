---
title: "US-12 Rich Rendering"
tags: [abrys, story, rendering]
status: accepted
related: ["[[Message Rendering]]", "[[Formatting Contract]]", "[[ADR-021 Safe Rendering]]"]
updated: 2026-10-30
---
# US-12 Rich Rendering

**Acceptance criteria**
- AC1: Markdown (GFM: tables, task lists, strikethrough), KaTeX inline/display, syntax highlighting, Mermaid, Vega-Lite charts, function plots.
- AC2: rendering is safe (sanitized, no script execution) and stream-resilient (unclosed blocks don't break markup).
- AC3: block error → block source + "Failed to render" message + "Show source"; rest of the message still renders.
- AC4: the model receives [[Formatting Contract]] in the system prompt.

---
Related: [[Message Rendering]] · [[Formatting Contract]] · [[ADR-021 Safe Rendering]] · ↑ [[Home]]
