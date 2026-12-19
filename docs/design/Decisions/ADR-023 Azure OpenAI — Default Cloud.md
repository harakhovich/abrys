---
title: "ADR-023 Azure OpenAI — Default Cloud"
tags: [abrys, adr, decision]
status: accepted
related: ["[[Azure OpenAI Provider]]", "[[Provider Registry and Model Selection]]", "[[Model Settings (UX)]]"]
updated: 2026-10-30
---
# ADR-023 Azure OpenAI — Default Cloud

> [!note] ADR · status: accepted · 2026-10-30 · topic: MVP cloud provider

## Context
Founder chose ChatGPT models on Azure to start.

## Decision
`AzureOpenAIProvider` — default provider: v1 API (`/openai/v1/`, no `api-version`), deployment in `model` field, `api-key` header, Chat Completions streaming, 429 retries via `retry-after-ms`, content filter handling (400 and `finish_reason`). Entra ID — later. Other providers — via same registry later.

## Why
- Enterprise reliability, quotas, data residency.

## Consequences and Trade-offs
User needs an Azure resource; deployment names entered manually (data-plane API does not list deployments).

---
Related: [[Azure OpenAI Provider]] · [[Provider Registry and Model Selection]] · [[Model Settings (UX)]] · ↑ [[Home]]
