---
title: "ADR-007 Message Tree and Anchored Threads"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Thread Model]]", "[[Schema — Chats, Threads, Messages]]", "[[Thread Context Assembly]]"]
updated: 2026-10-30
---
# ADR-007 Message Tree and Anchored Threads

> [!note] ADR · status: accepted · 2026-10-30 · topic: Thread data model

## Context
Threads for fragments and messages, many threads per message, nesting, precise context.

## Decision
Messages — tree (`parent_id`); thread — row in `threads` with anchor (`message` / `fragment` / `document`), `fork_message_id`, `parent_thread_id`, `status` open/closed/archived, `title`, optional `summary`. Context = path via `parent_id`.

## Why
- Thread isolation comes "for free" from the tree structure.
- Many threads per message — just multiple rows with the same `anchor_message_id`.

## Consequences and Trade-offs
Logical (not physical) FK `anchor_message_id` due to threads↔messages cycle — enforced in repository.

---
Related: [[Thread Model]] · [[Schema — Chats, Threads, Messages]] · [[Thread Context Assembly]] · ↑ [[Home]]
