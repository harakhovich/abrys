---
title: "Local Inference"
tags: [abrys, roadmap, mlx, local]
status: future
related: ["[[LLMProvider Interface]]", "[[OpenAI-Compatible Provider]]", "[[ADR-025 MLX and Local Inference Out of MVP]]", "[[Roadmap]]"]
updated: 2026-12-19
---
# Local Inference

> [!warning] Not shipped
> Abrys currently sends requests to a configured cloud or local HTTP endpoint. Running models inside the app is planned, not available in the current release.

## Goal

Let a user run a model on their own machine, choose it like any other model, and keep the conversation local. The main target is Apple Silicon with MLX. Windows and Linux can use llama.cpp or an existing local server such as Ollama or LM Studio.

The [MLX Package Implementation Plan](MLX%20Package%20Implementation%20Plan.md) proposes a first version for review: a reusable package, an app-owned MLX Swift LM worker, and an Abrys integration. The broader experience below is the long-term direction.

## Intended experience

1. Settings → Models → Local shows a short catalog filtered by available RAM.
2. The user downloads a model once; the app reports size and required memory.
3. The engine starts on a local port and exposes an OpenAI-compatible API.
4. The model appears in the existing model picker with roles for chat, fast, and embeddings.
5. Stop and unload release memory without deleting the downloaded files.

## Integration contract

- The local engine is just another `LLMProvider`. No changes to chat, threads, or context assembly.
- The app talks to `127.0.0.1` over the OpenAI-compatible protocol, with a process-local token.
- Capabilities (`streaming`, `tools`, `vision`, context window) come from the engine and the model catalog.
- Embeddings are optional. Without them, search stays keyword-only.
- Model files are downloaded on demand, not bundled into the installer.

## Open decisions

- Whether to publish the reusable SDK separately after validating the proposed bundled sidecar and the first integrations.
- Which quantization and model formats ship first.
- Minimum macOS version, RAM tiers, and download UX.
- Whether Windows and Linux get a bundled engine or rely on Ollama/LM Studio.
- How model downloads are signed, resumed, and removed.

## Not in scope

- Training or fine-tuning.
- Model sharing between users.
- Running models on the CPU inside the Tauri process.

---
Related: [[LLMProvider Interface]] · [[OpenAI-Compatible Provider]] · [[ADR-025 MLX and Local Inference Out of MVP]] · [[Roadmap]] · ↑ [[Home]]
