# Abrys Architecture

Rules for new and modified code. Migrate existing screens one scenario at a time as you touch them. Maintain compatibility with stored data, other clients, and public core APIs.

## Application Boundary

The client calls application operations by user intent. For example, `materialsFor(projectId).preview(id)` returns the title and text. Whether the original or extracted pages are chosen, along with SQL and file access, is hidden from the screen. Replacing the local implementation with an API call should only require changes in operation wiring and the transport adapter.

| Client | View | Where operations run |
|---|---|---|
| Desktop | Shared React screens | Local core, SQLite, and Tauri adapters |
| Browser demo | Same screens | Local core, sql.js, IndexedDB, and MockProvider |
| CLI | Console demo without GUI | Same core, in-memory SQLite and MockProvider |
| Web with server, future | Same React screens | API client calls server operations |
| Potential React Native | Native screens | Same application contracts and suitable client |

Desktop and web share navigation, screens, view state, forms, and components. OS-specific differences (menus, dialogs, files, links) are isolated in `platform/`. Data transport and OS capabilities are chosen independently. Porting to a different UI means reusing domain rules, data types, and operations. DOM, CSS, browser events, and React hooks remain view concerns. Server and mobile client are future scope.

## Responsibilities and Dependencies

1. **View.** A component renders data, collects input, and invokes an action. The screen hook manages loading, errors, query cache, and drafts. In new scenarios, components and hooks do not receive `CoreCtx`, SQL driver, file storage, keys, or provider SDKs. Wire the implementation at the entry point, currently `apps/desktop/src/app.ts`.
2. **Application scenario.** A plain function coordinates input validation, reading, applying rules, and persisting results. It owns the transaction, effect ordering, cancellation handling, and retry logic. Verify that data belongs to the project before reading or writing. For a remote client, the server also performs these checks. Only data and operation events cross the network. Local functions, drivers, and UI objects stay on their own side of the boundary.
3. **Domain rules.** Express computations, allowed-action selection, transformations, and validation as pure functions. Same arguments produce the same result. Pass time and generated IDs as values. Treat inputs as immutable; use `readonly` for readable collections. Local mutation of your own temporary structures is allowed. Model distinct states with different field sets as discriminated unions.
4. **Input and output.** Keep SQL and row-to-application-type mapping in data-access modules. Invoke files, HTTP, models, and system APIs at the integration boundary. A network request must not hold a DB transaction. Core runs without React, DOM, Tauri, or app imports. Dependencies point from scenarios to rules and I/O operations. Cycles are forbidden.

This distribution of responsibilities applies within existing modules. A simple function may handle an entire short scenario. Extract a part when an independent rule emerges, reuse appears, or a boundary with an external system is involved.

## Modularity and Reuse

- Before adding code, find its behavioral analog, review its call sites and tests. Reuse a single contract for identical rules. Visually similar elements with different behavior may stay separate.
- Organize code by product feature. Chat and sub-chat share feed, message, composer, and renderer. Containers are responsible for layout, source selection, and navigation. Apply [DESIGN.md](DESIGN.md).
- Introduce a shared interface only when multiple real implementations exist. For a single adapter, a typed function is enough. Avoid generic repositories, DI containers, base classes, empty wrappers, and separate packages for hypothetical clients.
- A build can customize product identity, styling, and prompts at build time. Learning is the first default vertical in `verticals/learning/`.
- A separate UI connects via domain operations. Changing transport preserves error, cancellation, and streaming behavior. For example, a local client may return an undo-delete action while a remote client binds the same action to a server ID.

## Project Knowledge

The desktop and browser hosts bind the selected engine in `apps/desktop/src/app.ts`. Views call project operations. Core selects sources, verifies their scope, validates engine output, and writes each publication in one transaction. The engine receives bounded reads and a completion function. It has no database or provider dependency.

Core holds graph checkpoints and project Notes input versions separately. A project can contain multiple independent topic trees. Cards have one optional parent. Semantic links can cross trees and do not change their hierarchy. It validates citations and input versions before each publication. It checks access again when a view reads the result.

The Learning map builder uses compact run-local handles and a bounded JSON read loop. Core binds those handles to a verified project snapshot. The final patch can cite only inputs that appeared in the model request. Core commits graph changes and their stream checkpoint together. Connection feedback changes the graph revision. Chat-only batches receive no graph text derived from restricted materials. Batches that contain such materials track the restricted evidence they read.

The host owns map timing and model consent. Chat operations signal after writes. An SQLite lease protects the active map executor across windows. The host checks consent for remote background work before each request. A background slice allows 20 completions or five minutes. Manual updates allow 120 completions or 15 minutes. A slice that reaches its limit after a checkpoint returns partial progress. The scheduler waits before continuing from the saved checkpoint. Retry one transient failure. Changes to sources or execution conditions can rearm exhausted work.

Project Notes runs only on an explicit request. The planner processes authorized original sources in bounded portions and produces a temporary ordered outline. Writers use the outline and assigned original passages. Core publishes only after all sections and citations pass validation. An empty or unavailable map does not affect generation.

The host owns manual generation runs for each project and feature. Views can mount and unmount while a run continues. The host keeps the latest progress or outcome for each run in memory.

Core emits Notes stage updates and previews after source and citation checks. The host clears previews when sources are revoked. Previews stay in memory and do not replace the saved document.

If a model response reaches its token limit, Core reduces the map batch size or divides the current Notes task. Map retries use the last committed checkpoint. Notes retries keep validated work in memory until the full document is ready.

Standalone book questions require an approved text anchor. Historical assistant answers without verified input scope stay outside Knowledge.

## Change Verification

Verify pure rules against data, application scenarios through public operations with a test DB, adapters at the boundary, and UI through observable behavior. When adding a new implementation of an existing contract, replay the same scenarios. Before finishing, run the architectural self-check from [AGENTS.md](AGENTS.md).
