---
title: "Component Inventory"
tags: [abrys, ux, components]
status: accepted
related: ["[[Design Tokens]]", "[[UI Principles]]"]
updated: 2026-12-19
---
# Component Inventory

The shared foundation is in `apps/desktop/src/components/` and `styles/`.

| Area | Components |
|---|---|
| Shell and navigation | `Shell`, `SidebarList`, `ChatListRow`, `ProfileMenu`, `UnreadDot` |
| UI primitives | `ui/Button`, `ui/IconButton`, `ui/Field`, `ui/Switch`, `ui/Modal`, `AppIcon`, `ActionMenu`, `TitleMenu` |
| Chat | `ChatExperience`, `ChatConversation`, `ChatMessage`, `ChatComposer`, `ModelPicker`, `ResponsePending`, `MessageActionsMenu` |
| Markdown | `MarkdownRenderer`, math, code, Mermaid, Vega-Lite, and function-plot blocks |
| Threads | `ThreadFrame`, `ThreadPanel`, `ThreadList`, `ThreadActionsMenu`, `BranchMerge` |
| Projects | `ProjectPage`, `ProjectChats`, `ProjectMaterials`, `ProjectMemory`, `ProjectDialog`, `MoveChatDialog` |
| Reader | `DocumentWorkspace`, `ReadingPane`, document actions, discussion rail |
| Documents | `StudyNotes`, `DocumentViewer` |
| Settings | `SettingsPage`, profile, model, web-search, and appearance sections |
| Map | `MapPage` concept list |

Styles are split into `tokens.css`, `globals.css`, `ui.css`, `chat.css`, and `reader.css`. Components use design tokens; platform menus and icons are isolated in `platform/`.

Not present: Radix UI, cmdk, react-virtual, a storybook, a sign-in screen, or a graph canvas.

---
Related: [[Design Tokens]] · [[UI Principles]] · ↑ [[Home]]
