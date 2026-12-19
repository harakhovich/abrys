---
title: "ADR-009 Slack-Style Threads"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Thread Panel (Slack-style)]]", "[[Thread Button on Message]]", "[[US-3 Message Threads]]", "[[Closing a Thread and Summary]]"]
updated: 2026-10-30
---
# ADR-009 Slack-Style Threads

> [!note] ADR · status: accepted · 2026-10-30 · topic: UX for follow-up questions

## Context
Early variant — "margin notes" with a branch column. Founder needs a familiar, tidy chat (like ChatGPT) and threads like Slack.

## Decision
Main chat — centered column at ChatGPT level. Thread opens by selecting text **or clicking a message** in a right-side panel (one open thread at a time), starts with a "Context" block; closing collapses the thread into a `💬 N` button at the message; a message can have many threads (list with labels: fragment or first question); nesting — breadcrumbs; optional summary — hover tooltip. Concept "margin note" replaced by "thread summary".

## Why
- Familiar pattern (Slack), does not clutter the main flow.
- Clicking a message lowers the barrier (no selection needed).

## Consequences and Trade-offs
Need guard against accidental click-open (4 px drag threshold, no selection); on narrow viewport the panel overlays the chat.

---
Related: [[Thread Panel (Slack-style)]] · [[Thread Button on Message]] · [[US-3 Message Threads]] · [[Closing a Thread and Summary]] · ↑ [[Home]]
