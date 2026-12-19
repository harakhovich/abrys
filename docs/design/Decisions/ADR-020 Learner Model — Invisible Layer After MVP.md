---
title: "ADR-020 Learner Model — Invisible Layer After MVP"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Tutor System Prompt]]", "[[MVP Non-Goals]]"]
updated: 2026-10-30
---
# ADR-020 Learner Model — Invisible Layer After MVP

> [!note] ADR · status: accepted · 2026-10-30 · topic: Learner model

## Context
Visible mastery scores, "what's next" card, spaced repetition were discussed. Founder: not a goal for now.

## Decision
In MVP **no** visible learner model. Future — an invisible layer that notices gaps and explains the corresponding places in more detail. MVP hook — empty `known_gaps` slot in system prompt.

## Why
- MVP focuses on chat, threads, materials and context.

## Consequences and Trade-offs
Hook covered by snapshot test (empty slot not rendered).

---
Related: [[Tutor System Prompt]] · [[MVP Non-Goals]] · ↑ [[Home]]
