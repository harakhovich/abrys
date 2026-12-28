---
title: "Sidebar"
tags: [abrys, ux, sidebar]
status: accepted
related: ["[[Window Frame and Responsiveness]]", "[[Project Page]]", "[[Settings Window]]"]
updated: 2026-12-28
---
# Sidebar

- Width 340px, system font 14/20, row height 36px. The chat list scrolls independently; the profile stays at the bottom.
- Header: app name. The open sidebar has **New conversation** and **Knowledge map** actions. When no projects exist, the sidebar also shows a **New project** nav item, second after **New conversation**, with the same style as **New conversation**. There is no Projects section or heading in that state.
- Projects: a populated list shows a **Projects** heading with one `+` icon action beside it. Both create actions open the same create dialog. The whole project row expands or collapses its chats without navigating. Each project row has a `⋯` action with **Rename** and **Delete**. Rename opens the project dialog. Delete asks for confirmation and removes the project's chats and materials. The expanded list starts with **Open project**, followed by the project's chats and books with conversations. The actions follow the [Component Pyramid](../../../DESIGN.md#component-pyramid).
- Chats outside projects are grouped by last activity: Pinned, Today, Yesterday, Previous 7 days, Older. Each row shows a one-line title and an unread dot.
- A chat row menu contains **Rename**, **Move to project**, and **Delete**. Rename is inline; Enter saves, Escape cancels. Delete asks for confirmation.
- The profile menu at the bottom contains **Settings**.
- The collapse button sits on the right of the header. When collapsed, the open button stays at the top-left and a narrow strip keeps a new-conversation action and the profile avatar at the bottom. The avatar opens a menu with **Settings**. Cmd/Ctrl+Backslash toggles the sidebar; the choice survives reloads.
- Below 800px the sidebar becomes an overlay. It closes on Escape, click outside, or after selecting a chat.

The sidebar has no command palette, global search, pin action, export, or archive action.

---
Related: [[Window Frame and Responsiveness]] · [[Project Page]] · [[Settings Window]] · ↑ [[Home]]
