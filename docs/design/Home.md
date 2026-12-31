---
title: "Home"
tags: [abrys, design, index]
status: accepted
related: []
updated: 2026-12-19
---
# Abrys — Design Specification

> [!abstract] What this is
> Abrys is a local-first desktop tutor for projects with sources: projects, materials and a reader, ChatGPT-style chat, Slack-style threads, layered context management, and rich rendering. Learning data stays on the device in SQLite. Models come from Azure OpenAI or any OpenAI-compatible endpoint, with the user's own key.

This directory is the **current product and design specification**. It documents what the app does and why. For user-facing instructions, start with the repository [README](../../README.md). For contribution rules, see [CONTRIBUTING.md](../../CONTRIBUTING.md) and [ARCHITECTURE.md](../../ARCHITECTURE.md).

## Vision
[[Mission and Principles]] · [[Learning Principles]] · [[MVP Non-Goals]]

## Users
[[Personas]] · [[US-1 Project Materials]] · [[US-2 Tutor Dialogue]] · [[US-3 Message Threads]] · [[US-5 Model Selection]] · [[US-7 Interface Languages]] · [[US-8 Offline]] · [[US-9 Projects]] · [[US-11 Learning Without Documents]] · [[US-12 Rich Rendering]] · [[US-13 Local Profile]]

## UX
[[UI Principles]] · [[Window Frame and Responsiveness]] · [[Sidebar]] · [[Main Chat]] · [[Input Field]] · [[Message — Anatomy]] · [[Message Actions]] · [[Model Picker]] · [[States — Empty, Loading, Errors]] · [[Thread Button on Message]] · [[Thread Panel (Slack-style)]] · [[Context Indicator]] · [[Project Page]] · [[Materials Tab]] · [[Memory Tab]] · [[Settings Window]] · [[Settings Visual Reference]] · [[Onboarding Screen]] · [[Light and Dark Themes]] · [[Design Tokens]] · [[Component Inventory]] · [[Micro-interactions]] · [[Accessibility]] · [[Keyboard Shortcuts]]

## Architecture
[[Architecture Overview]] · [[Clean Architecture and Boundaries]] · [[Repository Structure]] · [[Stack and Reference Architecture]] · [[Thread Request Flow]] · [[Security and Privacy]] · [[Non-Functional Requirements]]

## Data Model
[[DB Schema — Overview]] · [[Schema — Chats, Threads, Messages]] · [[Schema — Materials and Chunks]] · [[Schema — FTS and Vectors]] · [[Schema — Providers and Models]] · [[Schema — Profile and Settings]] · [[Schema — Projects and Memory]] · [[Schema — Compaction and Knowledge Notes]]

## Models and Providers
[[LLMProvider Interface]] · [[Provider Registry and Model Selection]] · [[Azure OpenAI Provider]] · [[OpenAI-Compatible Provider]] · [[MockProvider and HashEmbedding]] · [[Model Settings (UX)]] · [[KV Prefix Cache]] · [[Web Search as an LLM Tool]]

## Materials, Reader and Search
[[Materials — Import and Indexing]] · [[File Storage]] · [[Project Reader]] · [[RAG — Hybrid Search]] · [[Citations and Sources]] · [[Knowledge Notes]] · [[Two-stage conversation documents]]

## Threads, Context and Rendering
[[Thread Model]] · [[Anchors]] · [[Thread Context Assembly]] · [[Send, Stream, Stop]] · [[Closing a Thread and Summary]] · [[Context Manager]] · [[Token Budgets by Model]] · [[Compaction]] · [[Unified History, Context & Compaction]] · [[Context Budget Tests]] · [[Formatting Contract]] · [[Message Rendering]]

## Prompts
[[Tutor System Prompt]] · [[Final Turn Template]] · [[Thread Type Instructions]] · [[Thread Summary Prompt]] · [[Title and Classifier Prompts]] · [[i18n]]

## Projects
[[Projects — Model]] · [[Project Memory]] · [[Project Knowledge Map and Notes]]

## Testing
[[Testing Strategy]] · [[Test Fixtures and Commands]]

## Decisions
[[ADR-001 Tauri 2 and React]] · [[ADR-002 Logic in TS Core]] · [[ADR-003 SQLite, FTS5 and Vectors in TS]] · [[ADR-006 Unified LLMProvider Abstraction]] · [[ADR-007 Message Tree and Anchored Threads]] · [[ADR-008 Volatile Context at the End]] · [[ADR-009 Slack-Style Threads]] · [[ADR-011 BYOK and Local Data]] · [[ADR-012 Tests without GPU and Network]] · [[ADR-013 Local Profile in MVP, Accounts in 2.0]] · [[ADR-016 Projects like in ChatGPT]] · [[ADR-017 Materials by SHA-256 and Knowledge Notes]] · [[ADR-018 Layered Context Manager with Budgets]] · [[ADR-019 Compaction Replaces Instead of Deleting]] · [[ADR-020 Learner Model — Invisible Layer After MVP]] · [[ADR-021 Safe Rendering]] · [[ADR-022 Design System and UI Patterns]] · [[ADR-023 Azure OpenAI — Default Cloud]] · [[ADR-024 Monorepo with Bun Workspaces]] · [[ADR-025 MLX and Local Inference Out of MVP]] · [[ADR-026 Auto-Update and Release Channels]]

## Roadmap and Risks
[[Roadmap]] · [[Risks]] · [Local inference (future)](../roadmap/Local%20Inference.md)

[Design system study and proposal](../roadmap/Design%20System%20Study%20and%20Plan.md) · [Project memory planning record](../roadmap/Shared%20Context%20and%20Memory.md) · [Knowledge Map and Notes V1 plan](../roadmap/Knowledge%20Map%20and%20Notes%20V1.md) (proposal and decision record)

## Reference
[[Glossary]]

---
Related: [[Glossary]] · ↑ [[Home]]
