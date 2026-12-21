---
title: "Mission and Principles"
tags: [abrys, vision]
status: accepted
related: ["[[MVP Non-Goals]]", "[[Personas]]", "[[Thread Panel (Slack-style)]]", "[[Context Manager]]", "[[ADR-011 BYOK and Local Data]]"]
updated: 2026-12-21
---
# Mission and Principles

> [!abstract] Mission
> Help people (and eventually children) learn more effectively in a style that suits them; explore and understand the world by seeing connections between ideas.

Working title — **Abrys**. Default cloud model in MVP — **Azure OpenAI** ([[Azure OpenAI Provider]]). Local inference on MLX is planned but not shipped ([[Local Inference]]).

## Principles
1. **Think, don't just get answers.** Socratic guidance with questions, hints, and partial steps is optional. Give the full solution directly when the learner asks for it. → [[Tutor System Prompt]]
2. **Thinking styles differ.** Explanations should adapt to intuition versus rigor, examples versus formulas, and top-down versus bottom-up. Explicit delivery controls are a future direction.
3. **Familiar interface, powerful threads.** Chat and projects follow familiar ChatGPT patterns; clarifications live in threads like in Slack. → [[Main Chat]], [[Thread Panel (Slack-style)]]
4. **Learn even without documents.** Chats themselves become a knowledge source: compaction turns them into knowledge notes and project memory. → [[Compaction]], [[US-11 Learning Without Documents]]
5. **Explain accounting for gaps (post-MVP).** Books often assume the reader already knows everything. In the future the system will invisibly detect gaps (e.g., weak number-theory background or unfamiliar notation) and explain those spots in a bit more detail with links to the relevant topic — without grades or "recommendations" in the UI. In MVP — only an empty "known gaps" slot in the context. → [[ADR-020 Learner Model — Invisible Layer After MVP]]
6. **Don't overload the model.** Context is assembled in layers with a token budget. → [[Context Manager]]
7. **Connections across domains.** Knowledge map: ℤ/nℤ ≈ modular arithmetic, Fermat's little theorem ⊂ Lagrange's theorem. → [[Map Edge Types]]
8. **Local-first.** All learning logic and data stays on-device (SQLite). A remote backend is future work; its scope and privacy model are not decided. → [[ADR-013 Local Profile in MVP, Accounts in 2.0]]
9. **Honesty about unverified content.** AI-generated concepts, links, and mastery estimates are marked and editable. → [[ADR-010 Unverified AI Concepts]]

---
Related: [[MVP Non-Goals]] · [[Personas]] · [[Thread Panel (Slack-style)]] · [[Context Manager]] · [[ADR-011 BYOK and Local Data]] · ↑ [[Home]]
