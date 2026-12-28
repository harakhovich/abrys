---
title: "Settings Window"
tags: [abrys, ux, settings]
status: accepted
related: ["[[Model Settings (UX)]]", "[[US-13 Local Profile]]", "[[Roadmap]]"]
updated: 2026-12-19
---
# Settings Window

A modal-sized window, constrained by the viewport. Up to about 680px wide it becomes fullscreen. The header and close button stay visible; tabs are on the left and become a horizontal row on narrow windows. The content scrolls on the right. The backdrop is not clickable and is not in the Tab order. Escape closes the add-model form or the window. Tabs support Arrow keys, Home, and End.

| Tab | Content |
|---|---|
| **Profile** | Editable local name. Delete account and all local data. Account sync and sharing are future work ([[Roadmap]]). |
| **Models** | Added providers and models, default model, per-model actions, adding a chat or embedding model. See [[Model Settings (UX)]]. |
| **Web Search** | Tavily key, enable/disable switch, masked key preview, delete. |
| **Appearance** | Interface language (ru/en/cs) and theme (light/dark/system). Both apply immediately. |
| **Memory** | Inspect application memory. Undo the last change, restore an archived entry, or confirm permanent deletion. See [[Project Memory]]. |

Adding a model opens inside the same panel. A model's `⋯` menu contains **Delete model** with confirmation. The window has no General, Personalization, Context, Threads, Data, or About tabs.

---
Related: [[Model Settings (UX)]] · [[US-13 Local Profile]] · [[Roadmap]] · ↑ [[Home]]
