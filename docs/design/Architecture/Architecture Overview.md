---
title: "Architecture Overview"
tags: [abrys, architecture]
status: accepted
related: ["[[ADR-001 Tauri 2 and React]]", "[[ADR-002 Logic in TS Core]]", "[[Clean Architecture and Boundaries]]", "[[Thread Request Flow]]", "[[Repository Structure]]", "[[Stack and Reference Architecture]]"]
updated: 2026-12-12
---
# Architecture Overview

Cross-platform desktop application on **Tauri 2 + React/TypeScript** ([[ADR-001 Tauri 2 and React]] — with comparison to Electron). **All learning logic and data is local** (SQLite on device). **No server in MVP**: a local profile is created on first launch ([[ADR-013 Local Profile in MVP, Accounts in 2.0]]); Apple/Google accounts, sync, subscriptions, and sharing are future work ([[Roadmap]]).

Logic lives in the `@abrys/core` package ([[Clean Architecture and Boundaries]]); Rust is a thin layer of official plugins (sql, http, opener, fs, dialog) and three custom keychain commands. Models are **cloud-based, Azure OpenAI by default** ([[Azure OpenAI Provider]]); optionally — any OpenAI-compatible endpoint (Ollama/LM Studio). Local MLX inference is a future project ([[Local Inference]]), connecting via [[LLMProvider Interface]] without refactoring.

```mermaid
flowchart LR
  subgraph Device["User Device"]
    UI["React UI"] --> OPS["Application Operations"]
    OPS --> CORE["@abrys/core"]
    CORE --> DB[("SQLite: projects, chats, threads,<br/>materials, chunks, FTS5, vectors")]
    CORE --> FILES[("blobs/ by SHA-256")]
    OPS --> KC["OS keychain<br/>(Azure key)"]
  end
  CORE -- "HTTPS, SSE stream" --> AZ["Azure OpenAI<br/>/openai/v1"]
  CORE -. "opt." .-> LOC["OpenAI-compatible<br/>local endpoint"]
```
Core layers: [[Projects — Model]] → [[Materials — Import and Indexing]] → [[RAG — Hybrid Search]] → [[Context Manager]] (+ [[Compaction]]) → [[LLMProvider Interface]] → [[Message Rendering]].

See also: [[Thread Request Flow]] · [[Security and Privacy]] · [[Non-Functional Requirements]].

---
Related: [[ADR-001 Tauri 2 and React]] · [[ADR-002 Logic in TS Core]] · [[Clean Architecture and Boundaries]] · [[Thread Request Flow]] · [[Repository Structure]] · [[Stack and Reference Architecture]] · ↑ [[Home]]
