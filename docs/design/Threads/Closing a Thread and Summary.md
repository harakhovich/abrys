---
title: "Closing a Thread and Summary"
tags: [abrys, threads, summary]
status: accepted
related: ["[[Thread Panel (Slack-style)]]", "[[Thread Button on Message]]", "[[Thread Summary Prompt]]"]
updated: 2026-10-30
---
# Closing a Thread and Summary

> [!important] Clarification — 2026-11-10
> Per [[Unified History, Context & Compaction]] closing a branch does not carry its insights into the main context. An explicit Merge is stored separately and shown as a centered line with inline expansion. The automatic summary injection described below is the former policy, already removed from request assembly.

- **Close** (×, Esc, opening another thread): `status='closed'`, panel hidden, anchor message keeps [[Thread Button on Message]] `💬 N`. Input draft is saved in `settings['draft:<thread_id>']`.
- **Reopen**: click the button / list item → `status='open'`, panel shows the thread scrolled to the last message.
- **Summary (optional)**: if `settings.threads.auto_summary = true` (default) and the thread has ≥ 2 messages, and `summary_at` is older than the last message — [[Thread Summary Prompt]] is called in the background (task `summary`, fast model — role `fast` in [[Provider Registry and Model Selection]]; without network — deferred). Result ≤ 280 characters → `threads.summary`, `summary_at`.
- Summary is shown **only on hover**: tooltip over the thread list item or over the button when N=1; in breadcrumbs header of a closed thread — also as tooltip. Not rendered as text in the main chat.
- Summaries of closed threads are used in [[Thread Context Assembly]] as short "notes" on path messages (can be disabled).
- User can edit the summary manually (✎ icon in tooltip) or delete it.

---
Related: [[Thread Panel (Slack-style)]] · [[Thread Button on Message]] · [[Thread Summary Prompt]] · ↑ [[Home]]
