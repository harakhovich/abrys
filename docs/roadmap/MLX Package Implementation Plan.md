---
title: "MLX Package Implementation Plan"
tags: [abrys, roadmap, mlx, local]
status: proposed
related: ["[[Local Inference]]", "[[OpenAI-Compatible Provider]]", "[[ADR-025 MLX and Local Inference Out of MVP]]"]
updated: 2026-12-20
---
# MLX Package Implementation Plan

**For review.** This plan covers the first implementation. It does not change the current product or the MVP scope.

**Writing standard:** This plan uses [ASD-STE100, Issue 9](https://www.asd-ste100.org/assets/files/ASD-STE100_ISSUE9.pdf), as a style guide. It uses short sentences, active voice, and one action per work step. Software names, API identifiers, and technical terms retain their usual meanings. This is not a claim of full controlled-dictionary compliance.

## 1. What v0.1 delivers

An app developer can bundle a Swift model library and an inference worker for Apple Silicon. The library searches Hugging Face, recommends models, installs files, and lists local installs. The worker runs as a child process when the app needs inference. A standard OpenAI client can send chat requests to the worker.

Abrys is the first consumer. The installed app can download a model, show its status, and stream text without a network connection. A Node CLI tests the SDK independently of Abrys. A small Electron test app checks that its main process can start and stop the bundled worker.

**v0.1 scope:** Apple Silicon macOS, text chat, one supported public checkpoint, one loaded model and one active generation per worker. No separately installed daemon, Python, cloud control plane, arbitrary Hub imports, tools, vision, embeddings, multi-GPU, or other operating systems. The server-deployment follow-up is described in §9.

## 2. Architecture and reference assessment

```text
Abrys settings / Node CLI / Electron app
    └── Tauri native bridge or Node SDK
          ├── abrys-models → Swift model library → Hugging Face + app-local store
          └── abrys-worker → authenticated 127.0.0.1 → MLX Swift LM → Metal
                              reads installed revisions from the same store

Abrys chat / standard OpenAI clients ── /v1/* ──► same worker
```

Call the Swift model library in process when possible. Node and Tauri can run
`abrys-models` for one operation. Send one JSON request on stdin. Read progress
and one result or error from stdout. The command exits when the operation ends.
It does not bind a socket. The app does not implement Hugging Face requests or
model compatibility rules.

Support three recommendation modes. **Automatic** is the default. Use local
hardware and storage estimates to choose and rank compatible models. **Custom**
uses the caller's filters instead of the hardware rules. **Off** omits automatic
ranking and filtering. Verify model compatibility at install in all modes.
The recommendation is an estimate, not a guarantee that a model will fit.

### Reference assessment

The links below identify the reviewed revisions. The limitations describe those revisions or their fit for this package. They do not describe all releases.

| Reference | What works well | Limitation for this package | Proposed change and verification |
|---|---|---|---|
| Jan: [build and launch instructions](https://github.com/janhq/jan/blob/49a84bdeaebdfc0f36c00f252eb638f516a48432/mlx-server/README.md#L27-L57) | Xcode builds the worker and its Metal resources. The server takes a local model path. | The caller supplies the files and starts the server for that model. The server does not manage downloads. | Start the worker without a model. Check that health responds before model load. Test load and unload without a process restart. |
| Jan: [launch arguments and readiness](https://github.com/janhq/jan/blob/49a84bdeaebdfc0f36c00f252eb638f516a48432/src-tauri/plugins/tauri-plugin-mlx/src/commands.rs#L64-L159) and [unload](https://github.com/janhq/jan/blob/49a84bdeaebdfc0f36c00f252eb638f516a48432/src-tauri/plugins/tauri-plugin-mlx/src/commands.rs#L319-L349) | Tauri owns the process. It can stop the process to unload a model. | Startup checks a text log. The optional API key goes in argv, and the launcher logs that argument list. | Use a versioned readiness frame and an authenticated health check. Send the key through a pipe. Verify that argv and logs contain no key. |
| Jan: [generation and usage](https://github.com/janhq/jan/blob/49a84bdeaebdfc0f36c00f252eb638f516a48432/mlx-server/Sources/MLXServer/ModelRunner.swift#L219-L275) and [stream cancellation](https://github.com/janhq/jan/blob/49a84bdeaebdfc0f36c00f252eb638f516a48432/mlx-server/Sources/MLXServer/ModelRunner.swift#L350-L376) | Stream termination cancels the generation task. Engine completion information supplies token counts. | The non-streaming fallback uses the text chunk count for both token counts. A chunk is not necessarily one token. | Use one generation path for both response formats. Use engine counts only. Test a text chunk that contains more than one token. |
| Gezel: [model management interface](https://github.com/bendyline/gezel/blob/9ae47825cdcd1a95085a3bab9729380aecdd617d/packages/app-sdk/src/model-manager.ts#L12-L43) and [readiness and cancellation](https://github.com/bendyline/gezel/blob/9ae47825cdcd1a95085a3bab9729380aecdd617d/docs/embedding-sdk.md#L139-L181) | The interface separates read-only inspection from explicit preparation. It reports progress and distinguishes cancellation of observation from cancellation of a download. | The shared HTTP job can continue after the consumer stops waiting. The documented desktop SDK uses Node/Electron; the Tauri WebView has no Node runtime. | Give each app a worker and an explicit cancel operation. Keep Node APIs outside the shared SDK entry point. Test both host adapters with the same contract fixtures. |
| MLX Swift LM: [integrations](https://github.com/ml-explore/mlx-swift-lm/blob/dd9d655bc52963a955f2adc593c1b91c9554906c/Libraries/MLXLMCommon/Documentation.docc/using.md#L64-L88) and [memory release](https://github.com/ml-explore/mlx-swift-lm/blob/dd9d655bc52963a955f2adc593c1b91c9554906c/Libraries/MLXLMCommon/Documentation.docc/using.md#L321-L335) | The library provides model implementations and supports loading from disk with a tokenizer adapter. | The app still needs an install policy and a process owner. Cache eviction does not clear the allocator cache. | Load verified local files through `MLXLLM` and `MLXLMCommon`. Drop the model on unload. Measure memory separately from the reported runtime state. |

Jan and Gezel are implementation references. Neither is a runtime dependency. Record the revision, path, license, and notices for any adapted code in [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).

### Design trade-offs

| Decision | Benefit | Cost and release check |
|---|---|---|
| Keep one worker alive while models load and unload. | The endpoint stays stable. Management requests work when no model is loaded. | The worker can retain allocator memory after unload. Measure memory after repeated load and unload cycles. Exit the worker at app shutdown. |
| Use authenticated loopback HTTP for inference. | Abrys can reuse its OpenAI-compatible provider. Other apps can use their existing clients. | The app must protect an endpoint and a credential. Verify that the client never forwards credentials to another host. |
| Give each app its own worker and store. | Each app controls its own downloads, cache, and shutdown. | Two apps can download the same checkpoint and use memory at the same time. Do not claim that v0.1 coordinates memory across apps. |
| Use a small Swift worker with MLX Swift LM. | Upstream supplies model code. The worker can keep a smaller API than a general-purpose runtime. | The package team owns process supervision, HTTP compatibility, and release packaging. Test the public API from a client outside Abrys. |

**First toolchain decision:** Pin the resolved Swift dependencies. Record the Xcode version and deployment target. Start with macOS 14 as the target. Confirm that target with the selected dependencies and a packaged test.

### Proposed repo layout

| Location | Owner and boundary |
|---|---|
| `packages/local-inference/` | TypeScript SDK, model/status types, HTTP client, and `./node` launcher. The root import uses standard web APIs and accepts an injected `fetch`. Start as a private package with separate build instructions and no Abrys imports. |
| `native/mlx-worker/` | Swift package and Xcode build/staging instructions. Owns HTTP, model catalog and store, download jobs, and one MLX model container. Build only for the supported desktop target; ordinary web/CLI development needs no Xcode or weights. |
| `apps/cli/` | A headless example entry point using the Node launcher and SDK. Exercise the compiled package on Node, not just source imports under Bun. |
| `apps/desktop/src/platform/` and `apps/desktop/src-tauri/` | Tauri launch/stop bridge, packaged resources, and transport wiring. Application operations expose model-management actions to settings. React screens use operations; they do not spawn processes or call the SDK directly. |

Keep the existing `LLMProvider` contract. Use [`OpenAICompatibleProvider`](../../packages/core/src/llm/openaiCompatible.ts) in the app’s provider wiring. Resolve the port and token at runtime. Keep both out of persistent provider settings. Reuse the model picker and chat path.

Advertise the tested context and output limits. Leave tools, vision, JSON mode, embeddings, and Responses API disabled. Use the same inference API from Abrys, Node, and a standard OpenAI client.

Set model capabilities from the worker descriptor. Do not use the generic provider’s 8,192-token default for this model. Wire the local provider at the [desktop provider setup](../../apps/desktop/src/app.ts#L191). At the provider boundary, resolve the worker endpoint again after a restart. Apply that endpoint only to the local provider.

## 3. Worker startup and ownership

1. Start the worker on the first inference action. Share one launch across all app windows. Search, install, and local inventory work before the worker starts.
2. Select a private app-data directory. Resolve the executable from the app resources. Start the executable directly, without a shell.
3. Send a random bearer token and store path in one JSON line on stdin. Keep stdin open. Do not pass the token in argv or save it to disk.
4. Bind the worker to `127.0.0.1:0`. Write one readiness frame to stdout. Keep logs on stderr. Check the protocol version before sending an authenticated health request.
5. Require bearer authentication on all HTTP routes. Use the Tauri privileged HTTP bridge or the Node host. Do not grant browser CORS access. Send only model file requests to Hugging Face.
6. On app exit, close stdin. On end-of-file, the worker stops accepting requests and cancels its work. If the worker exceeds the shutdown deadline, terminate it and wait for exit.
7. If the worker exits unexpectedly, invalidate its endpoint and token. Fail in-flight operations. On the next explicit action, start a worker if necessary. Do not replay a completion automatically.

Use a proposed startup timeout of 10 seconds and a shutdown grace period of 2 seconds. Start does not wait for model load. Confirm both values in the packaged tests.

Construct the worker URL from `127.0.0.1` and the validated port in the readiness frame. Reject redirects on worker requests. Never attach a worker token to a cloud provider request.

```jsonc
// Host → worker (stdin)
{"protocolVersion":1,"token":"<per-launch bearer token>","storeRoot":"/absolute/app-data/models"}
// Worker → host (stdout)
{"type":"ready","protocolVersion":1,"port":51234}
```

**CAUTION:** Do not log prompts, generated text, or bearer tokens. Logs can contain token counts and request timings.

**Restart behavior:** Installed files remain on disk. A new worker starts with no loaded model. Abrys keeps the selected model ID. On the next explicit send to an installed model, the host prepares it with `load` before dispatching chat. Public chat requests never load a model implicitly.

## 4. Public contracts

### Inference HTTP API

| Route | v0.1 behavior |
|---|---|
| `GET /v1/models` | OpenAI list shape (`object: "list"`, `data: [...]`); lists the loaded model, or an empty list. Downloadable models live in the management API. |
| `POST /v1/chat/completions` | Accepts `model`, text `messages`, `stream`, `max_tokens` or `max_completion_tokens`, `temperature`, and `stream_options.include_usage`. Supports one choice. Returns `400` for unsupported features or invalid limits. |

Accept `system`, `user`, and `assistant` text roles. Preserve message order. Do not silently drop a system message that the model template cannot represent. Reject a request that supplies both token-limit fields. Reject requests for unloaded models. Chat never downloads, loads, or replaces a model.

Non-streaming returns `choices[].message.content`, a finish reason, and usage. Server-sent events (SSE) carry `chat.completion.chunk` objects. Send text deltas with a stable request ID and model ID. Send `finish_reason: "stop"` or `"length"`. If `include_usage` is true, send the usage-only chunk next. End with `[DONE]`.

Use actual input and output token counts from the engine. If a stream fails after the HTTP headers, close it without a success marker. A client disconnect cancels generation. Return to `ready` after the task has stopped.

Render and tokenize the full conversation for each request. Enforce `prompt tokens + requested output tokens <= effective context`. Return `context_length_exceeded` for a request above that limit. Do not retain hidden chat history across requests. If the checkpoint supports non-thinking mode, verify that the tokenizer adapter applies it before release.

Use these Abrys contract references:

- [Chat request builder](../../packages/core/src/llm/azureOpenAI.ts#L64): Abrys asks for streaming usage and sends one of the two token-limit fields.
- [SSE reader](../../packages/core/src/llm/chatStream.ts#L23): Abrys needs a finish reason to accept the stream as complete.
- [Tauri permissions](../../apps/desktop/src-tauri/capabilities/default.json#L16): The desktop app already permits loopback HTTP. Add no new broad network permission.

### Management HTTP API

| Route | v0.1 behavior |
|---|---|
| `GET /management/v1/health` | Protocol version, worker version, hardware readiness, and a typed reason if inference is unavailable. |
| `GET /management/v1/search` | Searches Hugging Face. Filter by query, quantization, or maximum download bytes. Returns repository IDs and revisions. |
| `POST /management/v1/install` | Starts a download for the selected repository and revision. Returns a download job with the local model ID. |
| `GET /management/v1/installed` | Lists installed models from the local store. No network access is necessary. |
| `GET /management/v1/models` | Returns the catalog, including bundled entries that are not installed. This route does not change state. |
| `POST /management/v1/models/{id}/download` | Starts a download. Returns `202` and a job ID. A repeat request returns the active job. An installed checkpoint returns a completed result. |
| `GET /management/v1/downloads/{jobId}` | Returns the job state. Terminal results remain available for the life of the worker. |
| `DELETE /management/v1/downloads/{jobId}` | Requests cancellation. The job reports `cancelled` when cleanup completes. If the install already committed, the job stays `complete`. |
| `POST /management/v1/models/{id}/load` | Loads an installed checkpoint and returns `ready` when finished. Loading the already-ready model is idempotent. If a different model is loaded, the caller must unload it first. |
| `POST /management/v1/models/{id}/unload` | Drops the model and its cache when idle. Idempotent if already unloaded; return `busy` during load or generation. Do not promise an immediate drop in process RSS. |
| `DELETE /management/v1/models/{id}/files` | Removes only that pinned install if it is neither loaded nor being downloaded. Idempotent if missing. |

The SDK exports `listModels`, `download`, `load`, `generate`, `unload`, `remove`, and `close`. `download` accepts `onProgress` and `AbortSignal`. When the signal aborts, send the cancel request with a separate signal. Cancel the worker job, not only the progress poll. `generate` returns an async text stream and uses HTTP abort. `close` stops polling and closes the app-owned worker. The app host owns `close`; a window does not close the shared worker.

**State:** Keep catalog identity, disk state, and runtime state separate. Use `missing`, `downloading`, `installed`, or `invalid` for disk state. Use `unloaded`, `loading`, `ready`, `generating`, or `unloading` for runtime state. Use `queued`, `downloading`, `verifying`, `complete`, `cancelled`, or `failed` for a download job. The total byte count can be unknown.

**Errors:** Use the OpenAI error envelope with a stable `error.code`. The UI translates the code. Use these initial mappings:

| HTTP status | Error codes |
|---|---|
| `400` | `invalid_request`, `context_length_exceeded` |
| `401` | `unauthorized` |
| `404` | `unknown_model`, `unknown_job` |
| `409` | `model_not_installed`, `model_not_loaded`, `busy` on management routes |
| `429` | `busy` for a second generation; no server queue |
| `503` | `engine_unavailable`, `insufficient_memory` |
| `507` | `insufficient_disk` |

Use typed SDK errors for `worker_start_timeout` and `worker_exited`. Verify that retries for `429` are bounded. Freeze exact fixture shapes in workstream A. This is a proposed fixture for the management model list:

```json
{
  "models": [
    {
      "id": "qwen3-4b-4bit",
      "label": "Qwen3 4B (4-bit)",
      "downloadBytes": 2274445183,
      "fit": "unknown",
      "contextWindow": 4096,
      "maxOutputTokens": 1024,
      "diskState": "installed",
      "runtimeState": "ready",
      "download": null
    }
  ]
}
```

The fixture byte count is illustrative. The release manifest supplies the sum for required files.

### Manual API check

On a running worker with an installed checkpoint, use the session endpoint and bearer token. This example uses placeholders for both values.

```sh
curl --fail-with-body -X POST \
  -H 'Authorization: Bearer <session-token>' \
  'http://127.0.0.1:<port>/management/v1/models/qwen3-4b-4bit/load'

curl --fail-with-body --no-buffer \
  -H 'Authorization: Bearer <session-token>' \
  -H 'Content-Type: application/json' \
  -d '{"model":"qwen3-4b-4bit","messages":[{"role":"user","content":"Reply with one word."}],"stream":true,"max_tokens":64,"stream_options":{"include_usage":true}}' \
  'http://127.0.0.1:<port>/v1/chat/completions'
```

Check for text deltas, a finish reason, a usage event, and `[DONE]`, in that order.

## 5. Model catalog and storage

### Discovery, installation, and inference

The CLI and Tauri use the same Swift model library for these operations:

1. **Search and install.** Search Hugging Face from the CLI or the Tauri model picker. Accept a name query and optional quantization and download-size filters. Start with public `mlx-community` repositories. Show which results the worker can install. Start a download only when the user selects Install. An online search does not change the local store.
2. **List installed models.** Read the local store. Show the installed revision and runtime state. This operation works when Hugging Face is unavailable. A result from an online search does not appear in this list until installation succeeds.
3. **Run an installed model.** Load the model selected by the user and send chat requests to the worker. Load and inference use only local files. If the selected model is missing, return `model_not_installed`.

Keep discovery and local inventory separate. The Node model client exposes `search`, `install`, and `list`. Tauri calls the same native command protocol from its Rust host. Keep `GET /v1/models` for the model that the inference worker can serve now. The worker's model-management HTTP routes remain available to existing clients. New hosts do not use them for search, install, or local inventory.

Before installation, resolve the repository to a commit. Check that the worker supports the architecture and file format. Record the stable model ID, repository, commit, architecture, quantization, license link, and tested limits. Record the name, size, and SHA-256 digest of each required file. Keep the manifest with the verified checkpoint so that a new worker can load it offline.

Use [`mlx-community/Qwen3-4B-4bit`](https://huggingface.co/mlx-community/Qwen3-4B-4bit/tree/4dcb3d101c2a062e5c1d4bb173588c54ea6c4d25) and [`mlx-community/Qwen3-0.6B-4bit`](https://huggingface.co/mlx-community/Qwen3-0.6B-4bit/tree/73e3e38d981303bc594367cd910ea6eb48349da8) as initial validation checkpoints.

Start with these proposed limits:

- Total context: 4,096 tokens.
- Default output: 512 tokens.
- Maximum output: 1,024 tokens.

Measure on the lowest intended Mac configuration. Include the weights, key-value cache, temporary buffers, and memory for other apps in the fit estimate. Keep measured recommendations separate from live load checks. Report `unknown` when the fit is not known.

### Installation procedure

1. Use a private app store keyed by model ID and revision. Derive directory paths from the manifest. Reject file paths and Hub URLs supplied through HTTP.
2. Check available disk space. Download only the necessary data files into a staging directory on the same volume. Do not execute code from the repository.
3. Verify required files, sizes, and digests. Move the complete directory into place with an atomic rename.
4. If the job fails or is cancelled, remove staging files. Leave any published revision in place. Before retrying an install, remove abandoned staging files for that model under the store lock.

Use a Hugging Face downloader if it can meet these requirements. Load from verified files on disk. Load and chat never fetch missing files. A retry can start the download again. Partial download resume is outside v0.1.

Use an interprocess lock when two instances have the same store. A loaded model holds a shared lock on its files. Removal needs an exclusive lock. Unload leaves the files on disk.

### Runtime state changes

Reserve `loading` or `generating` before starting asynchronous work. Reject incompatible operations until that work stops. Clear the reserved state on every exit path. Allow one active download independently of generation. Reject a second download for a different model.

## 6. Implementation workstreams

| Workstream | Deliverables | Depends on |
|---|---|---|
| **A. Contract and native feasibility** | Freeze route examples, status/error types, and readiness frame; run a real local MLX Swift LM streaming spike for the pinned checkpoint. Confirm context/token counts, cancellation API, Metal resource packaging, exact dependency pins, and macOS target. Record measured model baseline and any needed contract adjustments. | First |
| **B. Worker lifecycle and HTTP** | Swift executable with authenticated loopback server, versioned readiness, and parent-pipe shutdown. Implement inference routes, stream framing, cancellation, and one-model admission. Use a deterministic generation fixture for offline tests and the pinned MLX adapter for native verification. | A contracts and native API |
| **C. Catalog, downloads and storage** | Catalog manifest, verified atomic store, explicit cancellable download jobs, fit estimates and status snapshots. Implement route wiring with the worker owner; test malformed and interrupted downloads against a local HTTP fixture. | A contracts; can run alongside B |
| **D. TypeScript SDK and consumers** | Portable client, Node launcher, typed errors, CLI example and Electron-main smoke consumer. Test against a fake worker with the real readiness and HTTP contract, then repeat against the shipped binary. | A contracts; fake first, real worker after B/C |
| **E. Abrys desktop** | Tauri app-owned launcher and bundled resources; management operations and a localized Settings → Models → Local card; use existing provider wiring for chat and existing model picker. Verify browser/unsupported OS gating and that cloud providers are untouched. Follow [DESIGN.md](../../DESIGN.md) for native controls, accessibility, and shared UI patterns. | D client contract, B/C binary for end-to-end |
| **F. Distribution and release checks** | Xcode build/staging script, signed/notarized packaged-app verification, Node consumer build/install instructions, version compatibility notes and third-party notices. Record real offline smoke results and known constraints. | Starts with A packaging spike; closes after B–E |

Report changed paths, check results, and unresolved questions for each workstream. Merge the contract and fixtures first. Review the worker, SDK, and desktop integration as separate changes. Keep each host adapter with its host. Wait for approval and passing packaged tests before publishing or enabling the feature by default.

### First implementation task

1. Build a worker that loads the candidate from a local directory.
2. Run text generation from the packaged worker on Apple Silicon.
3. Stop the generation before it completes. Verify that the next request works.
4. Compare the tokenizer count with the engine’s reported input count.
5. Check the checkpoint against the proposed context and memory limits.
6. Record the build command and dependency pins. Attach the startup and HTTP fixtures.

Workstream A is complete when the packaged worker passes these checks. If the model, dependency set, or minimum OS fails, report the result before freezing the contract.

## 7. Acceptance and verification

**Offline automated tests** use a fake engine/child and local download fixtures. Cover:

- Missing or wrong bearer token, bounded request sizes, version mismatch, startup timeout, and one launch across concurrent callers.
- Loopback binding, redirect rejection, expired connection data after restart, and child shutdown.
- Download progress, cancellation/retry, disk-full and digest errors, interrupted staging cleanup, reopening an installed cache, and remove/load races. Confirm no network request is made by list, load, or generation.
- Load/unload state, an unknown or unloaded model, invalid options, context overflow, concurrent generation, streaming and non-streaming parity in response shape, usage accounting, and abort/crash without a false success.
- An external OpenAI client and the real Abrys provider consuming the same SSE contract. Tauri/browser tests use a fake launcher and check that unsupported environments never launch or download.

### Native release test

1. On a clean Apple Silicon Mac, install the packaged app.
2. Open the local model list. Make sure that listing does not start a download.
3. Download the checkpoint from the app. Make sure that the model shows `installed`.
4. Disconnect the network.
5. Load the model. Make sure that it shows `ready`.
6. Send a chat request. Make sure that text arrives before generation ends.
7. Cancel a second request during generation. Make sure that the model returns to `ready`.
8. Send another request. Make sure that it completes.
9. Unload the model. Make sure that the files remain installed.
10. Exit and restart the app. Make sure that no model is loaded.
11. During generation, force the parent app to exit. Make sure that the worker exits.

Record macOS version, chip, memory, context size, load time, first-token latency, generation rate, and peak memory. Test the minimum configuration before advertising it. Run the same download and offline chat sequence from Node. Check worker startup and shutdown from the Electron main process.

### Repository checks

- Run `bun run check`.
- For desktop UI changes, run `bun run e2e`.
- For Rust changes, run `cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings`.
- For Rust changes, run `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml`.
- In workstream A, record the Xcode build and test commands in the worker README.
- Keep network and real Metal checks separate from ordinary CI.
- When the feature ships, update the root README and current design documents. Record actual deviations in [docs/DEVIATIONS.md](../DEVIATIONS.md).

## 8. Review points before implementation

- Approve Apple Silicon text chat as the v0.1 target, the one-checkpoint baseline, and authenticated loopback HTTP as the integration contract.
- Confirm the lowest Mac configuration for the pilot. Keep the macOS target and RAM guidance provisional until the native tests finish.
- Confirm whether the SDK stays in this repository through the first external pilot. Pending that choice, the package has no Abrys imports and need not be published.

## 9. Next proof: managed inference on a company GPU

After v0.1, run the same workload through a gateway and vLLM. Start with one Nebius GPU or one company-owned server. Change the base URL, token, and model ID. Keep the client’s chat and streaming code.

Test team authentication, quotas, usage, latency metrics, and model rollout and rollback. Compare quality, latency, and cost with the OpenAI baseline. Include idle GPU time in the cost. The server management API does not need the Mac catalog or worker lifecycle.
