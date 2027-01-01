# Abrys

[![License: FSL-1.1-MIT](https://img.shields.io/badge/License-FSL--1.1--MIT-blue.svg)](LICENSE.md) [![Core](https://github.com/harakhovich/abrys/actions/workflows/ci.yml/badge.svg)](https://github.com/harakhovich/abrys/actions/workflows/ci.yml) [![Desktop build](https://github.com/harakhovich/abrys/actions/workflows/build.yml/badge.svg)](https://github.com/harakhovich/abrys/actions/workflows/build.yml)

### Read deeply. Ask freely. Keep every answer attached to its source.

Abrys is a local-first desktop tutor for people who learn from books, papers, and notes. It combines a real document reader, source-grounded chat, and Slack-style side discussions, so a question never pulls you out of what you are reading.

Most AI chat tools treat a book as a file to summarize. Abrys treats it as a place to work. You read the page, select the sentence that confuses you, ask about it, and keep the discussion beside the text. The main conversation stays clean; the evidence stays one click away.

<!-- Add a 16:9 screenshot here: reader with a cited answer and an open side discussion. -->

## Built for

- **Students working through a textbook.** Keep the chapter open, ask about the step that does not make sense, and return to the page without losing the thread.
- **Self-learners who read across sources.** Search project materials and follow saved citations back to the source.
- **Anyone who reads dense material.** Papers, specifications, and long reports become a workspace instead of an attachment.

If you have ever lost your place because an answer opened in another tab, this is for you.

## Why it feels different

- **The source is the interface.** PDFs, Markdown, text, and images open in a reader with search, zoom, rotation, and passage selection. Questions can be about the whole document or about the exact sentence under your cursor.
- **Answers have receipts.** A reply can point to a page, a passage, or a web source. Click the citation to return to the evidence. Saved citations keep a snapshot when the original file is removed.
- **Discussions stay where they started.** A thread is anchored to a message, a selected fragment, or a page region. It opens in a side panel, keeps its own context, and can be merged back as a summary.
- **Long projects stay coherent.** Abrys fits system rules, summaries, retrieved sources, and recent turns into the model window. It summarizes older turns and keeps the original messages.
- **The conversation becomes a document.** Turn a long chat and its side discussions into a Markdown or PDF document, then continue it as the project grows.
- **Your models, your keys, your disk.** Bring Azure OpenAI or any OpenAI-compatible endpoint. Learning data stays in local SQLite; API keys stay in the OS keychain.

## The loop that matters

1. **Add a source.** Open the project's **Materials** tab and drop a PDF, Markdown file, text file, or image.
2. **Read it properly.** Search, zoom, rotate, and select text or a page region.
3. **Ask in place.** Ask the document a question, or open a discussion on the exact passage.
4. **Follow the evidence.** Jump from a citation to the page, then back to the answer.
5. **Keep what matters.** Merge a side discussion into the main chat as a short summary.
6. **Make something durable.** Create a document from the conversation and continue it later.

That loop is the product. Everything else supports it.

## A reader, not a preview

- PDF.js rendering with page geometry, text selection, search, zoom, and rotation.
- Markdown and TXT with the same typography and formula rendering as chat.
- Images are stored; a selected page region can be sent to a vision-capable model.
- A fixed discussion rail in the margin keeps page discussions visible while you scroll.
- Citations open the exact page or selection, with a saved fallback if the source is gone.
- One document can have several conversations, with a switcher inside its Chat tab.

## Discussions without the mess

- Start a side chat from any message, selected fragment, or page region.
- Threads open in a right-hand panel and keep their own history, drafts, and unread state.
- The thread hub shows every discussion attached to one message.
- Merge a thread into the main chat as a short summary when the conclusion matters.
- The main conversation keeps its reading position when a panel opens.

## Chat that respects the source

- A document chat answers across the whole book with scoped retrieval.
- Hybrid search combines full-text and embeddings when an embedding model is configured.
- Answers keep document citations and web sources visually separate.
- In desktop chat, send a public HTML link and ask a model with tool support to read it. Abrys sends the extracted text to the model. This action needs no Tavily key. It does not add a project material.
- Optional Tavily web search lets the model check current facts without turning the app into a browser.
- The model receives sources as untrusted text and is asked to separate quotation, claim, inference, and critique.

## Context that survives a long project

- The context includes system instructions, summaries, retrieved sources, and recent turns.
- **Upgrade from the old Memory tab:** If you have saved entries, Abrys asks before it removes them. Cancel to keep the database unchanged. Copy any entries you need in the previous version before you approve removal. Chats and materials stay available after the upgrade.
- **Memory API:** Use `readMemory` and `changeMemory` in `@abrys/core` for the application or one project. An exact match of context and content returns the existing ID. A stale revision cancels the whole batch. Deletion requires confirmation and removes the entry text. Use `undoMemory` with the expected revision for a user-only undo of the last changed batch in one scope. Use `undoAvailability` to check the undoable revision first. The undo store keeps changed values only, in memory, until the next successful change in that scope. See [Project Memory](docs/design/Projects/Project%20Memory.md).
- **Memory loading:** Each turn loads active application memory. A project chat also loads that project's active memory. An independent reader discussion uses its saved `document_project_id`. If entries do not fit, Abrys omits whole entries and keeps them in storage. Open **Memory omissions** under the affected answer to see the entry IDs, token estimates, and reason.
- **Memory controls:** A project header shows that project's memory. The view shows scope, context, content, status, and source reference. It supports undo at the displayed revision, restore, and confirmed permanent deletion. It does not edit entries.
- **Memory tools:** In a project chat, a model that supports tools can save or correct project entries. Each operation requires an exact excerpt from the current user message. Regeneration cannot write memory. Model writes to application memory stay disabled. The CLI sets no write prompt.
- **Project context:** Select **Context** in the project header to edit the text. New projects start with an empty field. Enable the switch to include the text in project requests. Migration 15 keeps existing text disabled. Use `readProjectContext` and `saveProjectContext` in `@abrys/core` to read or save the field.
- Items are never cut in half. Pinned items are never evicted.
- Old turns are replaced by a summary, not deleted. The originals remain in the database.
- Above the composer, an estimate shows the active conversation's token count.
- Each request stores a snapshot of what was included and what was dropped.

## From conversation to document

- Generate a Markdown or PDF document from the main chat and its side chats.
- Long conversations are processed in batches with a rolling summary.
- The generated document is saved as parts with source references; **Continue document** adds new material.
- Documents open separately from the chat, so the conversation stays usable.

## Models without lock-in

- **Azure OpenAI** with your own resource and deployments.
- **Any OpenAI-compatible endpoint**: Nebius, OpenAI, CoreWeave, Ollama, LM Studio, and others.
- Separate roles for chat, fast background work, and embeddings.
- Optional vision input for models that support images.
- Optional Tavily key for web search.
- No bundled keys, no proxy, no usage markup.

## Local-first by architecture

- Chats, projects, materials, page geometry, citations, and settings live in SQLite and files on the device.
- API keys live in the OS keychain, never in the database, repository, logs, or `.env`.
- No account, no server, no telemetry.
- Model requests go only to the provider you configure. The app does not send your library anywhere else.

## Built for study, not just chat

- LaTeX through KaTeX, GFM tables, and syntax-highlighted code.
- Mermaid diagrams, Vega-Lite charts, and function plots rendered locally with strict security settings.
- Streaming answers with a readable display queue and safe rendering of unfinished blocks.
- Message versions for edits and regenerations.
- Interface languages: English, Russian, and Czech; light, dark, and system themes.

## Status

The macOS app is usable. Windows and Linux build from source. The macOS installer is ad-hoc signed and not notarized.

**Not shipped yet:** OCR for scans, backup/export, bundled MLX in the standard installer, and a remote backend for sync or sharing. The roadmap is in [docs/design/Risks/Roadmap.md](docs/design/Risks/Roadmap.md).

## Install

### Download the macOS app

The [Desktop builds](https://github.com/harakhovich/abrys/actions/workflows/build.yml) workflow builds the Apple Silicon installer with MLX for local models. It runs on demand and nightly at 01:00 UTC if there are commits from the last 24 hours. When update signing is enabled, it publishes the installer and the signed update manifest on the [Releases](https://github.com/harakhovich/abrys/releases/latest) page. The version contains the UTC year, the month and day as one number, and the workflow run number. For example, run 32 on January 1, 2027 uses `2027.101.32`. All releases use the stable channel.

CI signs every build with one self-signed certificate, without an Apple Developer ID or notarization. On first launch, macOS may require approval: right-click the app → Open, or **System Settings → Privacy & Security** → Open Anyway. That approval happens once; later updates through the app keep the same signature identity, so the Keychain and permission grants survive. [macOS signing limitations](https://v2.tauri.app/distribute/sign/macos/).

## Updates

The app checks for updates at startup when the last check is older than 24 hours. The macOS app menu has "Check for Updates…"; after the check it becomes "Download Update" and then "Restart to Update". Settings → Updates shows the same state, the current version, and a "Download updates automatically" checkbox: with it on, a new version is downloaded and installed on its own and starts on the next restart. Updates are verified with two independent signatures — minisign (Ed25519) and ML-DSA-65 (lattice-based, FIPS 204); a failed verification keeps the installed version. The manifest may also carry a kill switch that moves users off a broken build; it stays empty until needed ([ADR-026](docs/design/Decisions/ADR-026%20Auto-Update%20and%20Release%20Channels.md)). The full user-facing description of install and updates lives in [the design note](docs/design/Architecture/Install%20and%20updates.md).

### Build from source

Requirements: Bun ≥ 1.4, Rust ≥ 1.90, and the Tauri 2 system dependencies.

```bash
git clone https://github.com/harakhovich/abrys.git && cd abrys
bun install
cp .env.example .env                 # dev flags; no secrets in the repo
bun run dev                          # Tauri desktop; first Rust build takes a few minutes
```

Run `bun run dev` or `tauri:mlx dev` to open the desktop app as **Abrys-dev**.
Local macOS packages use `Abrys-dev.app`. Copy this bundle to `/Applications` to install it beside the GitHub release, `Abrys.app`.
The local build has a `DEV` label on its macOS icon and uses a separate profile in `~/Library/Application Support/app.abrys.desktop.dev`.

### Project Knowledge Map and Notes

Map and Notes are off by default. Enable either feature in **Settings → Profile**. Turning a feature off hides its tab and keeps its saved data.

Open a project and select **Map** to activate its map. Select **Update** to check it immediately. Local background updates follow idle conversations. A remote model needs separate permission for background updates. Select **Notes** and use **Generate notes** or **Update notes** to publish a document from the available sources. Opening the document makes no model request.

Map and Notes show source counts, progress, and update errors in a centered state block when there is no saved result. On an empty map, select **Generate map** to process eligible sources, including sources that previously produced no cards. The button is disabled if the project has no eligible sources. Select Search in the header and type to find items in the current tab. Notes previews completed sections before it publishes the document. Generation continues when you change project tabs. If a response reaches its token limit, Abrys retries the work in smaller parts and keeps saved results.

To use material excerpts, open a material and set its last allowed page under **Knowledge map access**. Select text in the reader, then select **Allow selected text**. A page limit alone gives Knowledge no access to the page text. You can lower the limit or clear the saved selections at any time.

See the [design and acceptance results](docs/design/Projects/Project%20Knowledge%20Map%20and%20Notes.md). Run the [Map evaluation](packages/learning-knowledge-engine/evaluation/MAP.md) and [Notes evaluation](packages/learning-knowledge-engine/evaluation/NOTES.md) with an authorized provider.

Optional: set `ABRYS_VERTICAL_DIR` to choose a vertical folder for Vite dev or build. The default is `verticals/learning`. Relative paths resolve from the repository root, and absolute paths can point outside the repository. The folder must contain `prompts/chatSystemPrompt.ts`. That file must contain one `export const CHAT_SYSTEM_PROMPT` declaration and no other statements. Initialize it directly with a non-empty string literal or a template literal without substitutions. The type annotation `: string` is optional. A missing, invalid, or empty prompt fails the build. Restart Vite dev after you edit the prompt file. The folder can also contain a static `config.json` file with exactly one field, `knowledgeEngine`, set to a package name from the static allowlist in `apps/desktop/vertical.ts`. The build emits one static import of the four Knowledge engine functions from the selected package only. A missing `config.json` in a prompt-only vertical uses the Learning engine and prints one diagnostic warning. An unknown package, malformed JSON, or extra field fails the build. Config files never run code.

- **macOS:** Xcode Command Line Tools (`xcode-select --install`).
- **Windows:** Microsoft C++ Build Tools, WebView2 Runtime, MSVC Rust toolchain.
- **Linux (Debian/Ubuntu):** `sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`; for the keychain, a running Secret Service (GNOME Keyring or KWallet).

#### Apple Silicon build with local inference

The `tauri:mlx` build downloads the prebuilt Apple Silicon archive from [Abrys Inference v0.1.1](https://github.com/harakhovich/abrys-inference/releases/tag/v0.1.1). It checks the archive against the pinned SHA-256 digest before it extracts the files. Later builds can use the verified cache. Update the version and digest in [`tauri-mlx.mjs`](apps/desktop/scripts/tauri-mlx.mjs) to adopt a different release.

The `tauri:mlx` build does not compile Swift or require the Metal Toolchain. The standard build does not fetch Abrys Inference.

Set `ABRYS_INFERENCE_PRODUCTS` to use Swift release products from a separate build. Set `ABRYS_INFERENCE_SOURCE` to compile a local checkout with full Xcode and the Metal Toolchain. These overrides bypass the release download.

```bash
bun run --filter @abrys/desktop tauri:mlx dev
bun run --filter @abrys/desktop tauri:mlx build --bundles app
```

The build includes both native executables and their resources. Signing uses `APPLE_SIGNING_IDENTITY` when set and defaults to an ad-hoc signature. macOS 14 is the deployment target; operation on macOS 14 has not been verified.

In **Settings → Models**, open the **Local** tab, then select **Add model** or **+** to open the catalog. Review the hardware recommendations or turn off the hardware filter to see other supported models. Type a model name to filter the loaded list. Use **Back** to return to the model list. Select the installed model in the chat model picker. Loading the catalog and installing models need a network connection. You can list and use installed models for text chat offline. Installed weights are in the Abrys application data directory. Local models do not supply embeddings, vision, or web-search tools.

### Try the browser demo

```bash
VITE_MOCK=1 bun run dev:web
```

`MockProvider` replies deterministically and SQLite runs in wasm. No keys, no Rust, no network.

## Connect a model

1. Open **Settings → Models → Add model**.
2. Paste the API base URL or the full URL ending in `/responses` or `/chat/completions`. For Azure, you can also paste the resource URL.
3. Enter the API key and model ID. For Azure, enter the deployment name from Foundry.
4. Select **Save**. Abrys checks a full URL as supplied. With a base URL, it checks Responses first, then Chat Completions if the first check fails.

The first model becomes the default. Add a separate embeddings model to enable semantic search. Add a Tavily key in **Settings → Web Search** if you want the model to search the web.

By default the app does not send `max_tokens` or `max_completion_tokens`. To set an optional ceiling:

```bash
LLM_MAX_OUTPUT_TOKENS=8192 bun run dev
```

This is a build-time Vite setting; an installed app needs a new frontend build to change it.

## Tests

```bash
bun run check                    # lint + typecheck + unit tests
bun run e2e                      # Playwright in VITE_MOCK mode
bun run e2e:native-local         # opt-in packaged app check for local models
bun run release:check            # PDF import, citation, and side-chat gate
bun apps/cli/src/main.ts demo    # headless core demo
```

The opt-in native local check is not part of `bun run e2e`. It needs:

- macOS on Apple Silicon
- a packaged `Abrys.app` with local inference resources
- Xcode Command Line Tools (`swiftc`)
- Accessibility permission for the terminal application

The default app is `apps/desktop/src-tauri/target/release/bundle/macos/Abrys-dev.app`. To select another app, run `bun run e2e:native-local -- --app /path/to/Abrys.app`. The check launches the app with a temporary HOME and a fixture server on `127.0.0.1`. It does not use the real profile or download model weights. The check starts an install from the Local catalog, observes download progress, cancels the install, retries the same model, and checks the Local inventory. Cleanup stops the app and removes the temporary profile.

## Documentation

- [Design specification](docs/design/Home.md) — product behavior and architecture rules
- [Component inventory](docs/design/UX/Component%20Inventory.md) — shared UI components and styles
- [Learning principles](docs/design/Learning%20Principles.md) — research, tutor behavior, and evaluation
- [Local inference roadmap](docs/roadmap/Local%20Inference.md) — planned MLX support
- [Implementation deviations](docs/DEVIATIONS.md)
- [Architecture](ARCHITECTURE.md) · [UI contracts](DESIGN.md) · [Contributing](CONTRIBUTING.md)
- [Agent instructions](AGENTS.md) · [Security](SECURITY.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

## Contributing

Abrys is built in the open with AI-assisted development. Issues, small PRs, and provider adapters are welcome. Tests never hit the network or require real keys.

<details>
<summary>Common issues</summary>

Retry the remote chat model connection. Look for `[Abrys connection]` in the development terminal or web inspector console. Each line shows the API, HTTP status when available, and failure reason.

| Symptom | Solution |
|---|---|
| `webkit2gtk-4.1 not found` (Linux) | install the packages from Requirements |
| `Secret Service not available` (Linux) | start `gnome-keyring-daemon` or install KWallet; CI builds use the `memory-keychain` feature |
| 401 from Azure | the key belongs to a different resource; check the endpoint and key |
| 404 from Azure | use the deployment name, not the model name |
| 429 from Azure | the deployment's TPM/RPM quota was reached; the app retries |
| Tauri HTTP plugin version mismatch | run `bun install --frozen-lockfile`; if the mismatch remains, update both HTTP plugin versions together |
| `bun install` fails on Windows | update Bun and run outside a OneDrive path |
| Slow Rust build | Cargo is cached; CI uses `Swatinem/rust-cache` |

</details>

## License

[FSL-1.1-MIT](LICENSE.md) — Functional Source License 1.1 with MIT future. Copyright 2026 Maksim Harakhovich.

Personal, research, education, and internal commercial use are allowed. Competing products and services are not. Every release becomes MIT two years after publication. This is source-available, not OSI open source.
