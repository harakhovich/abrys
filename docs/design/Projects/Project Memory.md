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

Chat loading and model tools use this API in later tasks. T1 exposes the direct API only.

---
Related: [[Projects — Model]] · [[Memory Tab]] · [[Compaction]] · [[Schema — Projects and Memory]] · ↑ [[Home]]
