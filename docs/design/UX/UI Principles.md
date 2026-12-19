---
title: "UI Principles"
tags: [abrys, ux]
status: accepted
related: ["[[Window Frame and Responsiveness]]", "[[Design Tokens]]", "[[Component Inventory]]", "[[ADR-022 Design System and UI Patterns]]"]
updated: 2026-11-09
---
# UI Principles

> [!info] Reference
> The structure follows familiar ChatGPT patterns (sidebar with projects and chats, centered dialogue column, input at the bottom, modal settings), while threads follow Slack patterns. **Copy, icons, and visual style are original**; interface wording is not copied ([[ADR-022 Design System and UI Patterns]]).

1. **Reading first.** The tutor's answer is a long study text with formulas: generous whitespace, large typography, calm colors.
2. **One primary action per screen.** In chat — the input field; in a thread — reply in thread; in materials — "Add".
3. **Nothing is lost.** A thread collapses into a button, compaction never deletes originals, deletion is undoable (toast "Undo", 8 s).
4. **AI transparency.** It's clear which model is answering (🔒 local / ☁ cloud), which sources and how much context were used ([[Context Indicator]]).
5. **Keyboard as a first-class input** ([[Keyboard Shortcuts]]).
6. **Accessibility by default** ([[Accessibility]]).
7. **Follow OS native components and standards.** Message-action and selection menus on desktop are native menus via Tauri (`Menu.popup`), no HTML imitation. Selection alone does not open a popover; the context menu is triggered by right-click, Ctrl-click on macOS, or keyboard. Native editing commands and OS behaviors are preserved. In the browser demo — standard browser controls, no custom popup.
8. **Icons match the OS.** On macOS 11+ — installed SF Symbols via AppKit, on Windows — Segoe Fluent Icons with Segoe MDL2 Assets fallback. A shared `AppIcon` picks the set by platform; Apple artwork is not shipped on Windows. Icons are monochrome, follow `currentColor`, theme, and button state; accessible name belongs to the button itself. For Linux, browser on macOS, and missing glyphs a vector fallback remains. OS menus use native template images on macOS and the matching system glyph on Windows.

---
Related: [[Window Frame and Responsiveness]] · [[Design Tokens]] · [[Component Inventory]] · [[ADR-022 Design System and UI Patterns]] · ↑ [[Home]]
