# AGENTS.md — Abrys

Instructions for AI coding agents. The design specification is in `docs/design/` (start with `docs/design/Home.md`). A wiki-link such as `[[Context Manager]]` points to a note with that basename under `docs/design/`.

## Single source of truth

This file is the only source of project instructions for coding agents. The root `CLAUDE.md`, `GEMINI.md`, `CONVENTIONS.md`, `.cursorrules`, `.cursor/rules/agents.mdc`, `.windsurfrules`, `.clinerules`, and `.github/copilot-instructions.md` only point here. Do not put project rules in those files. Add rules to `AGENTS.md`.

## Language: ASD-STE100

Write English documentation, code comments, commit messages, issue and PR text, and agent reports in **ASD-STE100 Simplified Technical English**.

- Keep sentences short. Aim for 20 words or fewer in instructions and 25 or fewer in descriptions.
- Write one instruction in one sentence. Use the imperative mood for steps and the active voice where possible.
- Use one term for one concept. Define a term before you use it.
- Use simple, approved words. Avoid idioms, metaphors, humor, synonyms, and long noun clusters.
- Use articles and pronouns clearly. Do not omit words to make a sentence shorter.
- Put steps in order. Use a vertical list when a procedure has more than two steps.
- Use a clear modal verb for requirements. Do not hide a requirement in a description.
- Use "Note", "Caution", and "Warning" only when the reader needs them.
- Use American English spelling.
- Do not change localized UI strings, direct quotations, or test inputs to follow these rules.

Reference: [ASD-STE100](https://www.asd-ste100.org/) and Issue 9 of the specification.

## Product in two lines

Desktop tutor on Tauri 2 + React + TypeScript. Fully local (SQLite), local profile without a server, models through a provider-agnostic `LLMProvider` (Azure OpenAI by default, any OpenAI-compatible endpoint, optional Tavily web search).

## Setup

```bash
bun install                                   # Bun >= 1.4, Rust >= 1.90, Tauri system deps — see README.md
bunx playwright install --with-deps chromium  # for e2e
```

## Commands

| What | Command |
|---|---|
| Everything before PR | `bun run check` (lint + typecheck + test across all workspaces) |
| Core tests | `bun test --cwd packages/core` |
| UI tests | `bun run --filter @abrys/desktop test` |
| E2E | `bun run e2e` (vite + `VITE_MOCK=1`) |
| Rust | `cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings` |
| App | `bun run dev` (Tauri) · `VITE_MOCK=1 bun run dev:web` (browser, no Rust) |
| Headless demo | `bun apps/cli/src/main.ts demo` |

## Architecture (brief)

- Bun workspaces monorepo: `packages/core` (all logic, pure TS), `apps/desktop` (UI + Tauri), `apps/cli`.
- Read [ARCHITECTURE.md](ARCHITECTURE.md) before making changes. Shared desktop/web screens call application operations. The local implementation wires them to core via `ctx = { db, providers, files, now }`. Transport choice and system APIs stay outside the screen.
- Interfaces only where multiple implementations exist: `LLMProvider`, `EmbeddingProvider`, `SqlDriver`.
- `packages/core` does not import `react*`, `@tauri-apps/*`, `apps/*`. Pure rules are independent of I/O. SQL lives in data-access modules. Mutable scenarios are migrated incrementally.
- Providers: `AzureOpenAIProvider` (default), `OpenAICompatibleProvider` (optional), `MockProvider` (tests/dev). Model = `providerId + modelId`; roles chat/thread/fast/embedding.
- Context: only via `assembleContext` — items are not cut mid-way, pinned items are never evicted, old turns are replaced by a summary.
- Out of scope for now: accounts, a remote backend, and in-app MLX/llama.cpp inference. The direction is in `docs/roadmap/Local Inference.md`; do not implement it without an explicit request.

## Rules

- **English for public contributions.** Write all issue and sub-issue titles, descriptions, acceptance criteria, PR titles and descriptions, GitHub comments and reviews, source code comments, and documentation in English. Keep user-facing strings localized through i18n and preserve original quotations and test inputs where their language matters.
- **UI: follow OS native components and standards.** When a system component/API exists, use it: action menus, context menus, and submenus on desktop are native Tauri Menus; file dialogs are native dialogs. Do not draw HTML/CSS imitations or portals. For the browser demo without desktop APIs, use standard HTML controls (for example `select`), preserving keyboard navigation and accessible labels. Icons and behavior must match macOS/Windows; shared contracts are in `DESIGN.md`.
- **UI: use the base component rules.** Read [DESIGN.md](DESIGN.md#base-component-selection) before selecting or composing controls. Use its review checks for UI changes.
- **UI: let the panel own its controls.** Use the shared layout to select the active panel. Put controls, action handlers, and feedback specific to one tab in its panel. Keep state in the parent when it must survive a panel change. For example, Project Chats owns the chat composer.
- Small PRs: one coherent change or part of one; branch `m<NN>-<slug>` or `fix/<slug>`; describe the behavior change.
- Tests do not hit the network and do not require keys (`MockProvider`, `HashEmbedding`, fake Azure server on `Bun.serve`, `bun:sqlite`).
- No secrets in code, tests, logs, fixtures, `.env.example`. Keys only in the OS keychain (via Rust `secret_*` commands).
- **TypeScript: no `any` or `unknown`.** Use TypeScript `strict`. Do not use explicit `any` or `unknown` in new or modified TypeScript code. This ban includes tests, generic arguments, and the `as unknown as T` double-cast pattern. Do not suppress type checking. Do not use `// @ts-ignore`, `// @ts-expect-error`, or `as any`. Give values and return types concrete types. Do not cast unvalidated external data into domain DTOs. Use ESM. Use camelCase file names and PascalCase component names.
- **External data: validate at the boundary.** Use an existing parser or schema API. Return a concrete typed success or a concrete typed error. Do not pass unvalidated external data into domain code.
- **Functional style.** Follow [ARCHITECTURE.md](ARCHITECTURE.md). Write reusable logic as named functions. Write domain rules as pure functions. Use the same inputs to produce the same outputs. Pass time and generated IDs as values. Pass dependencies as explicit arguments. Do not read hidden global state in pure rules. Use `readonly` for input collections and input fields. Do not mutate caller data. Return new values for changed data. Put file, HTTP, model, SQL, and system calls at the integration boundary. Do not add a class or engine factory when a named function with explicit dependencies is sufficient.
- UI strings only via i18n (ru/en/cs). Do not copy ChatGPT copy.
- DB schema changes only via a new migration in `packages/core/migrations/`.
- If a library API differs from the design, follow the real API and record it in `docs/DEVIATIONS.md`.
- Do not expand scope silently; put future ideas in `docs/roadmap/` or the issue tracker.

## Mandatory AI self-check before finishing a task

Re-read the final diff, including new files. Compare every change against `ARCHITECTURE.md` and, for UI, against `DESIGN.md`.

- [ ] Trace the path from input to result. Can the scenario be invoked without GUI and can transport be swapped without rewriting the screen? Check dependencies in both directions and absence of new cycles.
- [ ] Verify that rules are separated from effects, inputs are not mutated, SQL and platform calls are on their boundary. Check errors, retries, cancellation, and backward compatibility where applicable.
- [ ] Find existing analogs of added functions and components. Remove duplicated rules, unnecessary wrappers, and premature abstractions.
- [ ] For a change to a tab control, find the component that renders it. Verify that the panel owns the control and that the layout selects the panel.
- [ ] Fix violations found in your change, re-run affected checks, and re-read the corrected diff. Briefly report checked boundaries, results, and remaining limitations in the report. For documentation-only tasks, verify consistency of instructions and links.

## Global definition of done

- [ ] `bun run check` is green (ESLint, `tsc --noEmit` in all packages, `bun test`, Vitest).
- [ ] For UI changes, `bun run e2e` is green; for Rust, `cargo clippy -D warnings` and `cargo test`.
- [ ] Acceptance tests are implemented and pass offline.
- [ ] Core has no UI/Tauri imports.
- [ ] No secrets; no commented-out dead code; no `console.log` outside the logger.
- [ ] Documentation updated: `docs/design/`, `docs/DEVIATIONS.md` if needed, and README.
- [ ] The PR is small and describes the user-visible change.
- [ ] For each change to visible behavior, include before and after screenshots in the PR description. Capture the same task on the base revision and the PR branch. Use English for all PR content, including screenshots, recordings, captions, and examples. Set the interface to English. Use English prompts, responses, and sample data. Use the same input, window size, and theme. Label each screenshot. Identify simulated data or services. Exclude secrets and private data. If a state cannot be captured, explain why in the PR.
