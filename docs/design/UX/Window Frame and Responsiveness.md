---
title: "Window Frame and Responsiveness"
tags: [abrys, ux, layout, responsive]
status: accepted
related: ["[[Sidebar]]", "[[Main Chat]]", "[[Thread Panel (Slack-style)]]", "[[Design Tokens]]"]
updated: 2026-12-19
---
# Window Frame and Responsiveness

- Default window: 1280×820. Minimum: 720×520.
- Sidebar: 340px. Chat reading column: 768px. Thread panel: 420px.
- The sidebar collapses to a narrow strip with a new-conversation action. The preference survives reloads.
- The thread panel opens beside the chat on wide windows and overlays the chat on windows up to 1100px.
- Below 800px the sidebar becomes an overlay over the content. It closes on Escape, click outside, or after selecting a chat.
- In the browser demo the same layout is used without native window controls.
- The reader uses the full workspace and keeps its own scroll position, zoom, and rotation.
- Reduced-motion preferences make sidebar and panel transitions instant.

There is no resizable divider, persisted panel width, or separate viewer column.

---
Related: [[Sidebar]] · [[Main Chat]] · [[Thread Panel (Slack-style)]] · [[Design Tokens]] · ↑ [[Home]]
