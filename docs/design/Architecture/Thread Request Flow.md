---
title: "Thread Request Flow"
tags: [abrys, architecture, threads]
status: accepted
related: ["[[Thread Context Assembly]]", "[[Context Manager]]", "[[RAG — Hybrid Search]]", "[[LLMProvider Interface]]", "[[Send, Stream, Stop]]"]
updated: 2026-10-30
---
# Thread Request Flow

```mermaid
sequenceDiagram
  participant U as UI (hook useThread)
  participant S as core.sendMessage
  participant DB as SQLite (SqlDriver)
  participant R as core.search
  participant C as core.assembleContext
  participant P as LLMProvider (Azure)
  U->>S: sendMessage(ctx, {threadId, text})
  S->>DB: user message + assistant(status=streaming)
  S->>R: hybridSearch(query, projectId)
  R->>DB: FTS5 + vectors (exact KNN) → RRF
  S->>C: assembleContext(ctx, {thread, chunks, budget})
  C-->>S: messages + snapshot (what was included/dropped)
  S->>P: chat({messages, stream:true, signal})
  P-->>U: deltas (AsyncIterable)
  S->>DB: final text, usage, citations, context_snapshot
```
Steps: [[Thread Context Assembly]] (thread path) inside [[Context Manager]] (layers and budget), [[RAG — Hybrid Search]], [[Send, Stream, Stop]], [[KV Prefix Cache]].

---
Related: [[Thread Context Assembly]] · [[Context Manager]] · [[RAG — Hybrid Search]] · [[LLMProvider Interface]] · [[Send, Stream, Stop]] · ↑ [[Home]]
