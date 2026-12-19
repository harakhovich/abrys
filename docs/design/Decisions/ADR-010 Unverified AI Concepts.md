---
title: "ADR-010 Unverified AI Concepts"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Concept Extraction]]", "[[Seed Maps]]", "[[Mission and Principles]]"]
updated: 2026-10-30
---
# ADR-010 Unverified AI Concepts

> [!note] ADR · status: accepted · 2026-10-30 · topic: Knowledge map trust

## Context
LLM can extract incorrect concepts and edges.

## Decision
Everything extracted by AI — `verification=unverified` (dashed line, "AI" badge), confirmed/rejected by user; curated seed maps — `seed`; rejected is remembered (`rejected`).

## Why
- Honesty (principle 6), the map does not "lie silently".

## Consequences and Trade-offs
User moderation load — smoothed by confidence < 0.4 threshold.

---
Related: [[Concept Extraction]] · [[Seed Maps]] · [[Mission and Principles]] · ↑ [[Home]]
