# Contributing to Abrys

Thanks for considering a contribution! This document covers the workflow, expectations, and style so your PR sails through review.

## Quick start

```bash
git clone https://github.com/harakhovich/abrys.git && cd abrys
bun install                        # requires Bun >= 1.4 and Rust >= 1.90
bunx playwright install --with-deps chromium   # for e2e
cp .env.example .env               # no secrets in here — real keys live in the OS keychain

bun run check   # lint + typecheck + all unit tests (must be green before PR)
bun run e2e     # Playwright in VITE_MOCK mode (for UI changes)
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings  # for Rust changes
bun run dev                              # full Tauri desktop
VITE_MOCK=1 bun run dev:web              # browser-only demo with MockProvider
```

Requirements and OS-specific setup (WebKitGTK, libxdo-dev, Xcode CLT, etc.) — see `README.md`.

## Development philosophy

- **Specification-driven:** the authoritative design lives in `docs/design/` (start at `docs/design/Home.md`). Read it before writing code.
- **Pure core:** `packages/core` is pure TypeScript and does not import `react*`, `@tauri-apps/*`, or `apps/*`. SQL stays in data-access modules, platform calls in `apps/desktop/src/platform/`.
- **Small steps:** one coherent change per PR. Keeps review fast.
- **Trustworthy tests:** everything runs offline — `MockProvider`, `HashEmbedding`, `bun:sqlite :memory:`, ephemeral `Bun.serve()` mocks. No network, no real API keys in tests.

Read `ARCHITECTURE.md` and `DESIGN.md` before structural changes.

## Branching & PR process

| Convention | Example |
|------------|---------|
| Branch name | `m12-ui-shell`, `m19-ci-release`, `fix/reader-offset` |
| Targets | `main` (rebased, PR-reviewed) |
| Commit messages | Imperative English, sentence start capitalized, scope optional: `Fix reader offset after crop`, `Add project memory sync` |
| Issue link | `Fixes #123` or `Part of #143` in PR body |
| Labels | Maintainer assigns `size:*`, `mNN`, `ticket`; contributor leaves labels alone unless opening from the CLI |

1. Open a discussion or issue for anything non-trivial before coding — saves wasted cycles.
2. Push your branch and open a draft PR early if you'd like directional feedback.
3. Ensure `bun run check` (and other gates below) pass **locally** before marking ready for review.
4. Keep PRs under ~400 net lines when possible; split
   feature > cleanup > tests if you need more.

### Gates (required on `main`)

| Gate | Command |
|------|---------|
| Lint | `eslint .` |
| Types | `bun run typecheck` (all workspaces + Rust via cargo check indirectly) |
| Tests | `bun run test` (`bun test` for `packages/core`, `vitest run` for `@abrys/desktop`) |
| Rust | `cargo clippy … -- -D warnings` |
| E2E (UI PRs) | `bun run e2e` |

CI runs the same checks. Do not bypass.

## Reporting bugs & requesting features

Use **GitHub Issues** with a concise, English-language title and:

- Expected vs actual behavior
- Reproduction steps and attachments (logs, screenshots, `*.abrys.db` redacted if sensitive)
- `bun --version`, `rustc --version`, OS + window manager, app snapshot if applicable
- Whether you reproduced it in `VITE_MOCK=1` mode

Pick the closest `ISSUE_TEMPLATE` when prompted.

## Code style

- TypeScript `strict` mode; avoid `any`; ESM everywhere; `camelCase` files, `PascalCase` components.
- No commented-out dead code; no stray `console.log`; UI strings via `apps/desktop/src/i18n/*.json`.
- Database schema evolves only via new files in `packages/core/migrations/`.
- If a library API differs from the spec, **follow the real API** and record the divergence in `docs/DEVIATIONS.md`.

Formatted by Prettier (`bun run lint` checks it). Test fixtures and commands are listed in `docs/design/Testing/Test Fixtures and Commands.md`.

## AI-assisted contributions welcome

We actively build with AI agents (Codex, Claude Code, Gemini, Cursor, Copilot, OpenCode). AI-authored PRs are reviewed the same as human ones and must satisfy the same gates.

- Start from `AGENTS.md` and `docs/design/Home.md`.
- `AGENTS.md` is the single source of project instructions. `CLAUDE.md`, `GEMINI.md`, `CONVENTIONS.md`, `.cursorrules`, `.cursor/rules/agents.mdc`, `.windsurfrules`, `.clinerules`, and `.github/copilot-instructions.md` only point to it.
- Obey `ARCHITECTURE.md`, `eslint.config.js` architectural bans, and `DESIGN.md`.
- Write English documentation, code comments, commit messages, and PR text in ASD-STE100 Simplified Technical English. See `AGENTS.md`.
- Keep `docs/DEVIATIONS.md` updated when behavior intentionally differs from the design.
- Disclose substantive AI assistance in the PR body (one sentence suffices).

## Licensing

By contributing, you agree that your contributions are licensed under the **Functional Source License 1.1 with MIT future (FSL-1.1-MIT)** described in `LICENSE.md`. No CLA is needed: your code ships under the same terms, and every release — including your contribution — converts to MIT two years after publication. Only your own work, correctly attributed, is accepted. Do not submit code or assets you don't have the rights to share.

## Questions?

Open an issue tagged `question` or start a GitHub Discussion. Response time is typically within 1–3 business days.

*Maintainer: [@harakhovich](https://github.com/harakhovich) — English preferred; short RU is fine if you're stuck.*
