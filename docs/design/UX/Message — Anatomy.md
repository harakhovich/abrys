---
title: "Message — Anatomy"
tags: [abrys, ux, chat]
status: accepted
related: ["[[Main Chat]]", "[[Message Actions]]", "[[Thread Button on Message]]", "[[Message Rendering]]", "[[Citations and Sources]]"]
updated: 2026-11-11
---
# Message — Anatomy

```
 Tutor answer
 ┌─────────────────────────────────────────────────────────────┐
 │ Answer text with $\mathbb{Z}/n\mathbb{Z}$, tables, code,   │
 │ Mermaid diagram or chart.                                   │
 │ [p. 42 · Ireland&Rosen] [from chat "Residue rings"]        │ ← source chips
 │ 📋 ↻ ✎ style ▾ 💬 ⑂ ⋯                          ‹ 1/2 ›   💬 3 •│ ← actions (hover) · versions · threads
 └─────────────────────────────────────────────────────────────┘
 User message                                  ┌───────────────┐
                                               │ Why not a field?│
                                               └───────────────┘
                                                 ✎ 📋    💬 1
```
- **Actions** appear on hover/focus (for the last answer they are always visible) — [[Message Actions]].
- **⋯ menu** contains message deletion; in the main chat also "Discuss separately". No pin, X, or separate trash bin in the panel.
- **Source chips**: materials (`p. N · title`), knowledge notes ("from chat …"), map. Click — open source with highlight ([[Citations and Sources]]).
- **Thread button** on the right — [[Thread Button on Message]].
- **Anchor highlighting**: fragments with threads — subtle underline `--anchor-highlight` on message hover; open thread — filled highlight.
- **Badges**: "Stopped", "Error — Retry", "No network — Retry", model badge on hover over timestamp.
- Timestamp on hover (tooltip with full date).
- User attachments — cards above text (type icon, name, indexing status).

---
Related: [[Main Chat]] · [[Message Actions]] · [[Thread Button on Message]] · [[Message Rendering]] · [[Citations and Sources]] · ↑ [[Home]]
