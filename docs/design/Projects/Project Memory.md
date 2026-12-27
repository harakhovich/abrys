---
title: "Project Memory"
tags: [abrys, projects, memory, compaction]
status: accepted
related: ["[[Projects — Model]]", "[[Memory Tab]]", "[[Compaction]]", "[[Schema — Projects and Memory]]"]
updated: 2026-12-27
---
# Project Memory

Migration 13 retires the transcript extractor and the `extractMemory`, `confirmMemory`, and `listMemory` APIs.
Abrys no longer sends legacy entries to a model. It does not scan old chats to reconstruct them.

If the old table contains entries, the upgrade needs confirmation. Cancellation leaves the database unchanged.
Approval removes the entries and the table. The upgrade preserves chats, materials, and the project instructions history.
Older request diagnostics can still refer to a memory layer. They do not supply text to a new request.

## T1 API

The direct API uses one JSON value per scope. Use `readMemory(ctx, scope, status?)` to read entries.
Use `changeMemory(ctx, scope, operations, expectedRevision?)` to change entries in one batch.

Use scope `{scope: "application"}` for application memory. Use scope `{scope: "project", projectId}` for one project.
An application scope must not carry a project ID. A project scope must carry an existing project ID.

Operations are `add`, `update`, `merge`, `archive`, `restore`, and `delete`.
Use `add` with `context`, `content`, and optional `category`. Use `update` or `merge` with `targets`, `context`, and `content`.
Use `archive`, `restore`, or `delete` with `targets`. Use `delete` only with `confirmed: true`.

Each batch is atomic. A changed batch increases the revision once. A no-change batch returns `unchanged` and keeps the revision.
A stale `expectedRevision`, an invalid operation, a duplicate target, a wrong-scope target, or a duplicate active entry rejects the batch.
`add` compares trimmed `context` and `content`. An exact active match returns the existing ID.
The same content stays separate when the contexts differ.
`archive` keeps the text for `restore`. `delete` keeps only the ID and the `deleted` status. It removes the text from the stored JSON.

Invalid stored JSON rejects the read and the write. The stored value stays unchanged.
Only the memory API may change application memory. The generic settings API rejects the reserved key `memory.application`.

## T2 Loading

Chat loading uses this API on every turn. Load application memory even when a chat has no project. Load project memory only for the current project. Use the current chat project for chats and branches. Use `threads.document_project_id` for an independent reader discussion.

Verify an independent discussion before loading. The saved anchor and `document_project_id` must use the same project. If the saved material belongs to another project, stop. If the book is missing, keep the saved selection and applicable memory. Do not claim that the book was checked.

A move changes the project for the next turn. It does not move memory entries. Recheck the project before each provider call. Stop further calls when the project changes during a turn.

Send only `active` entries. Keep `context` and `content` together. Send each entry as whole JSON with scope, ID, `context`, and `content`. Escape the JSON as data. Do not send internal references.

Assembly drops entries only when they do not fit. Drop unpinned passages first. Then drop whole entries from the end of application memory. Then drop whole entries from the end of project memory. Tell the model only when the set is incomplete. Omitted entries stay stored.

Save diagnostics with the answer. Record scope, project ID, revision, entry IDs, token estimates, included entries, and omitted entries with reason `memory_overflow`. Do not copy entry text into diagnostics. Keep revisions and completeness for the later model-write task.

T2 does not add model writes, a user interface, or the editable project field. Those tasks are T3 and later.

---
Related: [[Projects — Model]] · [[Memory Tab]] · [[Compaction]] · [[Schema — Projects and Memory]] · ↑ [[Home]]
