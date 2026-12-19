---
title: "Glossary"
tags: [abrys, glossary]
status: accepted
related: ["[[Home]]", "[[Thread Model]]", "[[Context Manager]]", "[[Compaction]]", "[[Projects — Model]]"]
updated: 2026-12-19
---
# Glossary

| Term | Meaning |
|---|---|
| **Project** | name + materials + project memory + chats ([[Projects — Model]]) |
| **Chat** | main dialogue; contains messages and threads |
| **Thread** | side discussion attached to a message, fragment, or book page; opens on the right like in Slack ([[Thread Model]]) |
| **Anchor** | message, fragment, or page region to which a thread is attached ([[Anchors]]) |
| **Thread summary** | short summary shown in thread lists and on close ([[Closing a Thread and Summary]]) |
| **Material** | imported file, URL, or knowledge note ([[Materials — Import and Indexing]]) |
| **Reader** | the document view with search, selection, and document discussions ([[Project Reader]]) |
| **Knowledge note** | chat digest indexed as a material ([[Knowledge Notes]]) |
| **Conversation document** | Markdown or PDF generated from a chat and its side chats ([[Two-stage conversation documents]]) |
| **Project memory** | short facts visible to all chats in the project ([[Project Memory]]) |
| **Compaction** | replacing old messages with a summary in context, without deletion ([[Compaction]]) |
| **Context manager** | layered request assembly within budget ([[Context Manager]]) |
| **Context budget** | how many input tokens are available to the model ([[Token Budgets by Model]]) |
| **Pinned item** | an item that is never evicted from context (task statement, anchor, recent turns) |
| **Model role** | chat / thread / fast / embedding ([[Provider Registry and Model Selection]]) |
| **Deployment** | model deployment name in Azure OpenAI, passed in the `model` field ([[Azure OpenAI Provider]]) |
| **ModelRef** | pair `providerId + modelId` |
| **RRF** | Reciprocal Rank Fusion, merging full-text and vector search ([[RAG — Hybrid Search]]) |
| **Content filter** | provider safety filter: 400 on the prompt or `finish_reason: content_filter` |
| **Local profile** | user profile in SQLite without a server ([[US-13 Local Profile]]) |
| **ctx** | plain object `{ db, providers, files, now }` passed to core functions ([[Clean Architecture and Boundaries]]) |
| **Local inference** | planned in-app model runtime on MLX or llama.cpp ([[Local Inference]]) |
| **Remote backend** | future accounts, sync, backup, and sharing; not in the current product |

---
Related: [[Home]] · [[Thread Model]] · [[Context Manager]] · [[Compaction]] · [[Projects — Model]] · ↑ [[Home]]
