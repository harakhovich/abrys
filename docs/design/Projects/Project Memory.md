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

The Context button in the project header opens the editor. The editor shows only the saved text. An empty field stays empty until the user enters text. Cancel discards the draft.

## T4 Model Tools

The primary model can call `change_project_memory` in a project. It can call
`change_application_memory` when a trusted host supplies
`applicationMemoryWritePrompt`. The tool arguments contain only `operations`.
Abrys supplies the scope, project, source message, thread, and revision.

The project tool accepts `add`, `update`, `merge`, and `archive`. Each operation
needs `evidence`. The evidence must match the current user message exactly.
The tools and `changeMemory` use the same write operation. One call writes one atomic batch.
One changed batch increases the revision once. `add` and `update` store the
source message ID. The model cannot send a scope, project ID, revision, source
ID, or confirmation. The model cannot use `restore` or `delete`.

Abrys runs all commit checks and the write in one transaction on the
transaction handle. It checks the active user message and the streaming
assistant message with its parent, the thread, the current project, the
loaded revision, and the included entry IDs. It checks cancellation before
and after the write, so cancellation rolls the write back. A stale revision
or a changed project returns `conflict`. Bad arguments or evidence return
`invalid_call`. A failed save returns `not_saved`. A successful save returns
`applied` with the affected IDs. A duplicate returns `unchanged`.
The direct `changeMemory` API shares the internal write and takes no source
message ID. Only the tool commit supplies the trusted source message ID.

Abrys accepts at most one memory call per turn. If a response contains multiple
memory calls, Abrys rejects all of them. It rejects later calls in the same turn.
Regeneration offers no memory tool. For edits, Abrys rejects evidence that
also appears in the previous version.
Assembly drops write guidance before any entry and records it as
`write_guidance`, not as a memory omission. A dropped scope is not incomplete
and gets no `MEMORY INCOMPLETE` notice. Abrys offers a tool only when that
scope's guidance survived assembly and the scope is complete. Assembly
reserves space for the tool schema only while it keeps the guidance. Abrys offers no tool when the model does
not support tools.

The desktop app sets `projectMemoryWritePrompt` in Tauri and in the browser
mock. It leaves `applicationMemoryWritePrompt` absent, so the application
tool stays disabled. The CLI sets no write prompt. Memory loading does not
depend on a write prompt. Evaluation of model decisions is deferred.

If tool support is unknown, a project turn that permits writes can trigger
the same check as a book chat. The check sends a fixed request to the model.
It sends no chat text and runs no web search. Abrys saves the result for
configured models. If the check fails, the chat continues without tools.

## T5 Corrections and Undo

Use `undoMemory(ctx, scope, expectedRevision)` for a user-only headless
undo. It is not a model tool. It has no UI in T5. T6 can call it from a
user action. The caller must pass the revision it saw. A stale caller
revision throws `MemoryConflict` and keeps the current record. A fresh
action can still succeed.

Use `undoAvailability(ctx, scope)` to check for an undo before a user
action. It returns the undoable revision or `null`. It checks the stored
revision against the database before it returns a revision. It returns
no entry text.

The undo store keeps only the last changed batch for one scope. It keeps
the previous value of each entry that changed. It does not keep a full
state copy or a history list. A duplicate add that changes nothing is
not retained. The store lives only in process memory, keyed by the
`CoreCtx` instance and the exact scope. It does not survive exit.

Record an undo only after the write transaction commits. A direct
`changeMemory` batch and a model tool batch use the same record rule. A
later provider error does not remove the record. An unchanged, failed,
stale, or canceled batch does not replace the record. The next
successful change in the same scope replaces the record. A change in
another scope does not replace it.

Undo checks the stored revision against the current revision. It restores
all affected entries in one transaction and increases the revision once.
It preserves unaffected entries. A successful undo consumes the record
only when the stored record is still the same record. A failed undo
keeps the record for a retry. A scope with no record throws an error.
If the database revision is stale, undo discards the record only when
the stored record is still the same record.

A batch that deletes an entry creates no undo record. It also discards
the previous undo record for the scope. Undo never retains the text of a
permanently deleted entry. Removing a project discards its undo record.

## T6 User Controls

One shared `MemoryView` inspects one scope. Settings opens it for
application memory. The project header opens it for that project. It is
separate from the blank Project Context editor. It shows the scope,
revision, `context`, `content`, status, category, and source message ID
when present. It never loads source message text. Deleted entries are
not shown. A native status filter separates active and archived entries.

The view offers undo only when `undoAvailability` returns the displayed
revision. Restore and permanent deletion also use the displayed revision.
A stale revision rejects the action, refreshes the list, and shows an
error. Undo and restore return focus to a stable entry or heading after
refresh. Deletion opens a native dialog that shows the scope, context,
content, and status before confirmation. Cancel preserves the entry.
Confirmation calls the core API with `confirmed: true`. On error the
dialog closes, the list refreshes, and the user can try again.

The view does not edit entries. It does not add a legacy Memory tab.

Abrys sets `memoryOmitted` in the answer metadata when entries do not fit.
Only these answers show **Memory omissions**. The view calls `readSnapshot`
when the user opens the disclosure. The
disclosure shows scope, revision, entry ID, token estimate, and reason.
It never copies entry text. It makes no query for closed messages.

---
Related: [[Projects — Model]] · [[Memory Tab]] · [[Compaction]] · [[Schema — Projects and Memory]] · ↑ [[Home]]
