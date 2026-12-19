---
title: "ADR-013 Local Profile in MVP, Accounts in 2.0"
tags: [abrys, adr, decision]
status: accepted
related: ["[[US-13 Local Profile]]"]
updated: 2026-10-30
---
# ADR-013 Local Profile in MVP, Accounts in 2.0

> [!note] ADR · status: accepted · 2026-10-30 · topic: Registration and accounts

## Context
The first design used Apple/Google sign-in with a Bun + Postgres server. The current product uses a local profile instead.

## Decision
**MVP: local registration only** — profile (name and language) is created on first launch and stored in local SQLite; no passwords or server. Profile has nullable `remote_account_id` for future linking. A remote backend (Apple/Google sign-in, sessions, sync, subscriptions, sharing) is future work; its scope and privacy model are not decided.

## Why
- Less work and risk in MVP; no personal data handling on server.
- `remote_account_id` hook will allow linking local profile to account without data migration.

## Consequences and Trade-offs
No device sync or manual transfer until 2.0.

---
Related: [[US-13 Local Profile]] · ↑ [[Home]]
