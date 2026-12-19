---
title: "ADR-025 MLX and Local Inference Out of MVP"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Local Inference]]", "[[LLMProvider Interface]]"]
updated: 2026-10-30
---
# ADR-025 MLX and Local Inference Out of MVP

> [!note] ADR · status: accepted · 2026-10-30 · topic: MVP scope

## Context
Local inference (MLX, llama.cpp, model manager) is a large effort with packaging and memory risks. The direction is in [[Local Inference]].

## Decision
Excluded from MVP; separate future project. MVP — Azure OpenAI + optional OpenAI-compatible endpoint (Ollama/LM Studio). Requirements "without refactoring": provider-agnostic interface, registry, `providerId+modelId`, capability flags, configurable `baseUrl`.

## Why
- MVP faster and simpler; later integration — new provider + sidecar.

## Consequences and Trade-offs
Without network, responses are only available with the user's local endpoint.

---
Related: [[Local Inference]] · [[LLMProvider Interface]] · ↑ [[Home]]
