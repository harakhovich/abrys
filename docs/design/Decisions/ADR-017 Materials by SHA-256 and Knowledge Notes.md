---
title: "ADR-017 Materials by SHA-256 and Knowledge Notes"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Materials — Import and Indexing]]", "[[File Storage]]", "[[Knowledge Notes]]"]
updated: 2026-10-30
---
# ADR-017 Materials by SHA-256 and Knowledge Notes

> [!note] ADR · status: accepted · 2026-10-30 · topic: Material storage

## Context
Deduplication, offline access and learning without documents are needed.

## Decision
Files — content-addressed `blobs/` by SHA-256; parsing → chunks → FTS + vectors; chats are compacted into **knowledge notes** indexed as materials.

## Why
- No duplicates; URL snapshots do not depend on the site; chat knowledge is searchable.

## Consequences and Trade-offs
Knowledge notes are AI text: source attribution and edit capability.

---
Related: [[Materials — Import and Indexing]] · [[File Storage]] · [[Knowledge Notes]] · ↑ [[Home]]
