---
title: "Title and Classifier Prompts"
tags: [abrys, prompts]
status: accepted
related: ["[[Main Chat]]"]
updated: 2026-10-30
---
# Title and Classifier Prompts

## Session Title
`Give a 3–6 word title in {{locale_name}} for this learning conversation. Output only the title, no quotes.`

## Difficulty Classifier (SHOULD)
`Classify the difficulty of answering the learner message below. Reply with one word: easy (definitions, rephrasing, short facts) or hard (proofs, multi-step reasoning, problem solving).\nMESSAGE: {{text}}` — local model, `max_tokens=3`, `temperature=0`.

---
Related: [[Main Chat]] · ↑ [[Home]]
