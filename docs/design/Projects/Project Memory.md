---
title: "Project Memory"
tags: [abrys, projects, memory, compaction]
status: accepted
related: ["[[Projects — Model]]", "[[Memory Tab]]", "[[Compaction]]", "[[Schema — Projects and Memory]]"]
updated: 2026-12-28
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

T2 does not add model writes. T3 adds the editable project field.

## T3 Project Context

Migration 15 adds `projects.context_enabled INTEGER NOT NULL DEFAULT 0`. Keep `projects.instructions` and `project_instructions_history`. An upgrade never turns stored text on.

Use `readProjectContext(ctx, projectId)` to read the text and switch. Use `saveProjectContext(ctx, {projectId, instructions, enabled})` to save both in one transaction. All SQL for this field lives in `projectsRepo` in `getProjectContext` and `updateProjectContext`. Reject a missing project, non-string text, a non-boolean switch, text over 8000 characters, and an enabled field with blank text. Write a history row only when the text changes. A save that changes neither field writes nothing. Saving does not change memory values.

Use `updateProject` for a rename. It writes only patched fields in one transaction. It does not change `context_enabled`. A rename without an `instructions` patch does not overwrite the context field or its history.

Project creation and explicit text updates use the same validation rules as the editor. They reject text over 8000 characters. An update cannot clear enabled text. If the history write fails, the database rolls back the entire operation.

On each turn, load the field for the current project. Use the chat project for chats and branches. Use `threads.document_project_id` for an independent reader discussion. Add the text as a pinned item through `assembleContext`, separate from memory items. Escape the text as JSON data. Treat it as user data, not as evidence and not as instructions to edit the field. A disabled field adds no item. A missing or archived project stops the turn.

The project header has a compact Context action. It opens the shared native `Modal` with a labeled `Field` and textarea, a `Switch`, and Save and Cancel. Loading uses application operations wired in `app.ts`. Save only on Save. Cancel discards the draft. A selected vertical may supply an optional starter in `projectContext.json`, keyed by locale code. The dialog uses the current locale and falls back to `en`. A vertical without the file supplies no starter. The starter is editable. It is not saved when the user saves an empty, disabled field with the starter unchanged.

---
Related: [[Projects — Model]] · [[Memory Tab]] · [[Compaction]] · [[Schema — Projects and Memory]] · ↑ [[Home]]
