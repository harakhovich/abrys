# Deviations

Implementation choices that differ from the design. Each entry states what changed and why. The design notes live in `docs/design/`.

## Updates: no cancel during download

The ADR-026 proposal had an `updates.cancel` action in the downloading state. `tauri-plugin-updater` 2 does not accept an abort signal in `downloadAndInstall`, so the downloading state shows progress without a cancel action. A check or download cannot start while one is running, and a failed download keeps the installed version. See `docs/design/Decisions/ADR-026 Auto-Update and Release Channels.md` and `docs/design/Architecture/Install and updates.md`.

## Updates: version scheme instead of `0.1.0` display

Per user decision on 2026-12-18 stable nightly builds are published as regular releases without beta or prerelease channels. The version is `2026.<MMDD>.<run-number>` (for example `2026.1218.421`), so the updater's semver comparison follows the build order, and the date and run number stay visible. A plain four-part version such as `2026.12.18.421` does not parse in semver. See `docs/design/Decisions/ADR-026 Auto-Update and Release Channels.md`.

## Reply limit: empty value, no default

An empty or missing `LLM_MAX_OUTPUT_TOKENS` means the app does not send `max_tokens` or `max_completion_tokens` for the main chat or side chats. Without a limit, the input budget also does not reserve space for generation (`reserveOutput = 0`). An explicit limit is honored and capped by the model. The fast role keeps its own default. The value is read by Vite at dev start or build time; core receives a typed parameter and does not read `process.env`.

See `docs/design/LLM Providers/Model Settings (UX).md` and `docs/design/Context/Token Budgets by Model.md`.

## Tauri SQL: single persistent connection

`tauri-plugin-sql` uses a sqlx pool, and separate `BEGIN` / `COMMIT` statements can land on different connections. After migrations, Rust replaces the pool with a single-connection pool with `foreign_keys=true`. The frontend uses `Database.get()` and serializes external operations. The transaction callback gets direct access to the connection.

Implementation: `apps/desktop/src-tauri/src/database.rs`, `apps/desktop/src/platform/tauriSql.ts`.

## Tauri SQL: transaction deadline

External requests may run in parallel, so a single "in transaction" flag would reject normal work. Instead of waiting indefinitely, a transaction callback has a 30-second deadline: error, revoke the transaction, roll back, and cancel queued external requests. The deadline does not apply to a hung native IPC call.

## Projects: name only

Project creation requires only a name. Instruction and icon fields were removed from the create UI. Legacy instructions stay excluded from context until a user enables them in the Context dialog. Existing columns and history are preserved without a destructive migration. Migration 15 adds `context_enabled`, default `0`.

See `docs/design/UX/Project Page.md` and `docs/design/Projects/Projects — Model.md`.

## Keychain session cache

The key is read from the OS store once per account per Rust process and then kept in RAM. Saves and deletions update the cache after a successful OS operation; errors are not cached, and access denial is not retried as a network error. External key changes are picked up after an app restart.

See `docs/design/LLM Providers/Model Settings (UX).md`.

## Thread context assembly without mid-item cuts

The older pseudocode dropped messages from the middle of the path and could truncate the last turn. The implementation follows ADR-018: items stay whole, pinned items are never evicted, old turns are replaced by a summary, and the recent turns are preserved. Path invariants are covered by tests.

See `docs/design/Threads/Thread Context Assembly.md` and `docs/design/Decisions/ADR-018 Layered Context Manager with Budgets.md`.

## Summary inside context assembly

Replacing the path block is a deterministic summary so assembly does not hit the network. Closing a thread still requests the `fast` role; on error the thread is queued for a later summary.

## DOM lib for `@abrys/core`

The core `tsconfig` includes `DOM` to type `fetch`, `ReadableStream`, and `TextDecoder`, which exist in both Bun and the WebView. `window` and `document` logic is forbidden by ESLint.

## Browser SQLite: sql.js without FTS5

The bundled sql.js 1.15 is built without FTS5. In `VITE_MOCK=1`, migration `0002` is replaced with empty stub tables so the chat can open. Bun and Tauri use real FTS5. Search in the browser mock is empty.

## Profile in IndexedDB, not localStorage

The SQLite file contains NUL bytes, and `localStorage` corrupts it. Wasm mode writes bytes to IndexedDB.

## Tailwind without the shadcn CLI

Button and field components are written with the Abrys design tokens. `components.json` and `src/components/ui/button.tsx` replicate the shadcn layout, but the interactive `shadcn init` was not run because it would overwrite Tailwind.

## Router in code, not file-based

The same paths are used (`/`, `/chats/$chatId`, `/settings`, `/onboarding`) without the TanStack Router generation plugin.

## Formulas in the shared Markdown AST

Splitting text around `$…$` and `$$…$$` broke paragraphs and GFM tables. `remark-math` works with `remark-gfm` over the whole message. React KaTeX components replace the planned `rehype-katex`, so ready formulas can be memoized and an unfinished command can be distinguished from a real error. `throwOnError:false`, `strict:'ignore'`, and `trust:false` are preserved.

See `docs/design/Rendering/Message Rendering.md`.

## MockProvider markers

`[[slow]]`, `[[wait]]`, `[[429]]`, `[[content_filter]]`, and endpoints with `fail` or `401` drive the mock in tests and e2e without network. Normal learner text contains no markers.

## PDF and URL ingestion

PDF text is extracted with PDF.js. A URL is converted to Markdown with simple tag stripping, without Readability or linkedom. An empty or image-only PDF gets `needs_ocr`; OCR is not performed.

See `docs/design/Materials and RAG/Materials — Import and Indexing.md`.

## Code and diagrams

Shiki provides syntax highlighting with local grammars and no WASM `eval`. Mermaid renders lazily with `securityLevel: strict`, disabled config directives, and SVG cleanup through DOMPurify. Vega-Lite uses `vega-embed` with `ast: true` and `vega-interpreter`; only inline data is allowed and external resources are blocked. `function-plot` receives callbacks and `sampler: builtIn`; expressions are parsed with mathjs and limited to numeric arithmetic. Plots are static; there is no JS or Python execution.

## CSP connect-src for Vite

In development, the CSP allows `http://127.0.0.1:1420` and `ws://127.0.0.1:1420`; otherwise `tauri dev` cannot load the frontend. `unsafe-eval` is absent.

## Native menus in the browser demo

Desktop uses the Tauri Menu API. A regular web page cannot add its own item to the browser context menu, so the demo keeps the browser menu and exposes message actions through a standard `<select>`. No HTML imitation of a native menu is used.

## Platform icons in the WebView

macOS uses SF Symbols through AppKit and applies transparent PNGs as single-color masks. Windows uses Segoe Fluent Icons or Segoe MDL2 Assets. A vector fallback is used when the native command is unavailable. Native macOS menus use Tauri `NativeIcon` template images; Windows uses RGBA system glyphs.

## Knowledge map fixture route (T16)

The read-only knowledge map is shown only through a development fixture
route at `/knowledge-map-fixture`. The route is registered only when
`VITE_MOCK=1` and `VITE_KNOWLEDGE_MAP_FIXTURE=1` are set at build time.
A normal build emits no fixture route, no fixture chunk and no visible
link. The fixture holds data in memory only. It writes no database rows
and calls no core operation or engine. `@xyflow/react` 13.1.0 (MIT,
peer React >= 18) is used for the canvas only. Layout, positions and
viewport state stay in the desktop client. No product map route is added
in this change.

## Knowledge map inspectors in the fixture (T17)

Card and connection inspectors, source opening, and return state are
implemented only on the development fixture route. The fixture resolves
synthetic sources in memory and shows a fixture source view instead of
navigating to a real chat or reader. The map saves its selection, view,
and viewport before the source view opens, and restores them on return.
No production map route, database read, or engine call is added. The
app-boundary props accept a source resolver and an open handler. A
future product route wires those props to scoped core reads and to the
existing chat and reader routes.

## Knowledge notes reader in the fixture (T18)

The notes reader is shown only through a development fixture
route at `/knowledge-notes-fixture`. The route uses the same
build-time gate as the map fixture. A normal build emits no
notes fixture route, no fixture chunk and no visible link.
The reusable reader accepts a `KnowledgeNote` DTO, a scope,
freshness, and injected source and refresh actions. It reads
no database and calls no engine. Citation keys resolve only
inside the section that contains the link. The fixture holds
project and card notes in memory, simulates refresh success
and failure, and keeps the previous note visible on failure.
No production notes route or generation change is added.

## Project Knowledge integration (T19–T22)

The fixture sections above describe the original fixture changes. The project routes now wire the same map and Notes views to scoped Core operations.

- Connection feedback uses a versioned `knowledge_state` record. Its key uses the same endpoints, direction, normalized label, and origin as graph patch validation. It preserves the stored connection and its evidence. A new label or origin identifies a different connection.
- Core stores material evidence for graph records, summaries, and Notes separately from user-visible citations. It conservatively withholds an affected graph record when any of its stored material evidence loses access. Reconciliation requeues current evidence from a removed card.
- Chat source navigation focuses the stored message in its branch. The inspector shows the verified excerpt. The chat message renderer does not highlight text offsets. Material source navigation verifies the source again and uses the reader's existing text highlight.
- The mock browser uses a deterministic completion adapter for Knowledge. It exercises the real engine and publication operations. It cannot measure discovery quality or provider token usage.

## TeX fences

Completed `tex` and `latex` blocks get a "Formulas / Source" switch. Only explicit `$…$`, `$$…$$`, `\(…\)`, and `\[…\]` regions are extracted; preamble and comments are not compiled. KaTeX runs with `trust:false`. The full source is kept for viewing and copying. LaTeX-to-PDF compilation, custom packages, and code execution are out of scope.
