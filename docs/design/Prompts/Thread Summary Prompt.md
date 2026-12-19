---
title: "Thread Summary Prompt"
tags: [abrys, prompts, threads, summary]
status: accepted
related: ["[[Closing a Thread and Summary]]"]
updated: 2026-10-30
---
# Thread Summary Prompt

Task `summary`, temperature 0.2, max_tokens 120, model role `fast`.
```
Summarize this side thread in {{locale_name}}, at most 280 characters, for a hover tooltip.
State the key insight or answer, not the process. LaTeX allowed. Output only the summary.
FOCUS: """{{anchor_text}}"""
THREAD:
{{transcript: "Learner: …\nTutor: …"}}
```
After generation: trim to 280 characters at word boundary.

---
Related: [[Closing a Thread and Summary]] · ↑ [[Home]]
