---
title: "ADR-011 BYOK and Local Data"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Security and Privacy]]", "[[ADR-013 Local Profile in MVP, Accounts in 2.0]]"]
updated: 2026-10-30
---
# ADR-011 BYOK and Local Data

> [!note] ADR · status: accepted · 2026-10-30 · topic: Keys and data in MVP

## Context
Learner data must stay on device; no server in MVP.

## Decision
All study data — local. Cloud models — via user key (BYOK) to their Azure OpenAI resource; key — in OS keychain. A proxy with our billing is future work and is not decided.

## Why
- Privacy, zero infrastructure.

## Consequences and Trade-offs
User needs their own Azure resource — entry barrier (see open questions).

---
Related: [[Security and Privacy]] · [[ADR-013 Local Profile in MVP, Accounts in 2.0]] · ↑ [[Home]]
