---
title: "Message Actions"
tags: [abrys, ux, chat, actions]
status: accepted
related: ["[[Message — Anatomy]]", "[[Thread Panel (Slack-style)]]"]
updated: 2026-12-19
---
# Message Actions

| Action | Where | Result |
|---|---|---|
| Copy | All messages | Copies the rendered Markdown text |
| Edit | Own messages | Inline editor; saving creates a new version, cancel discards |
| Regenerate | Answers | Creates a new version |
| Thread count | Messages with threads | Opens the thread or the thread hub |
| `⋯` → Discuss separately | Main chat | Opens a side thread with an abbreviated quote and an empty question field |
| `⋯` → Delete message | Main chat and side chats | Hides the message from the feed and from context; disabled during generation |

The `⋯` menu is a native Tauri menu on desktop and a standard `<select>` in the browser demo. Selecting text alone opens nothing. Right-click or Ctrl-click on a selection opens the OS menu with **Copy** and **Discuss separately**. The menu is reachable from the keyboard on focused messages. Links, editors, and buttons keep their own context menu.

There is no pin, exclude-from-context, style, or separate trash button. There are no single-letter message shortcuts.

---
Related: [[Message — Anatomy]] · [[Thread Panel (Slack-style)]] · ↑ [[Home]]
