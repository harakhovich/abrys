---
title: "Send, Stream, Stop"
tags: [abrys, threads, chat]
status: accepted
related: ["[[Thread Context Assembly]]", "[[LLMProvider Interface]]", "[[US-2 Tutor Dialogue]]"]
updated: 2026-10-30
---
# Send, Stream, Stop

`chatService.send(threadId, text)` (same for the main chat and threads):
1. Save the user message (`parent_id` = last active message of the thread or `fork_message_id`); on the first message of a thread with type `message` — write `threads.title`.
2. Create an assistant message `status='streaming'`.
3. `assembleContext` → `provider.chat(...)`.
4. UI shows deltas via a queue of up to 3 Unicode code points per 32 ms, regardless of network chunk sizes. Completion waits for the remainder to be shown; stop immediately shows the already received text and cancels the timer. Writing to DB is independent of display speed.
5. `done` → `status='complete'`, usage (`cached_tokens`), citations; update `reply_count`, `last_activity_at`, `sessions.updated_at`.
6. Error → `status='error'`, "Retry" button.

`stop()` → `AbortController.abort()` → `status='stopped'`, partial text is kept. On app start all `streaming` → `stopped`.
The main chat and one thread can stream in parallel (two independent AbortControllers); the local engine serves them sequentially.

---
Related: [[Thread Context Assembly]] · [[LLMProvider Interface]] · [[US-2 Tutor Dialogue]] · ↑ [[Home]]
