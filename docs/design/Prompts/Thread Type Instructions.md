---
title: "Thread Type Instructions"
tags: [abrys, prompts, threads]
status: accepted
related: ["[[Final Turn Template]]", "[[Where Else Is It Found]]", "[[US-3 Message Threads]]"]
updated: 2026-10-31
---
# Thread Type Instructions

Per user decision on 2026-10-31 instructions must not impose follow-up questions, exercises, incomplete solutions or study plans.

`thread_instruction` by explicitly chosen thread type:
- `main`: no additional instruction.
- `clarify` / `custom`: "The learner asks a side question about the FOCUS. Answer only about it, briefly; the main lesson continues elsewhere."
- `where_else`: "Explain where the idea in the FOCUS is used."
- `example`: "Give a worked example of the FOCUS."
- `rigor`: "State the FOCUS precisely, including assumptions, and give a proof."

Automatic new-topic instruction `newTopic` is removed. Map edges JSON is not requested in a regular thread answer.

Style applies only on explicit operation:
- `stricter`: "More rigorous: precise definitions, state assumptions, proof sketch."
- `intuitive`: "More intuitive: analogies and mental pictures, minimal notation."
- `by_example`: "Explain through 1–2 concrete examples first, then the general rule."
- `simpler`: "Simpler: short sentences, everyday words, assume less background."
- `solution`: "Give the full solution step by step."

---
Related: [[Final Turn Template]] · [[Where Else Is It Found]] · [[US-3 Message Threads]] · ↑ [[Home]]
