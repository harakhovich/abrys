---
title: "Light and Dark Themes"
tags: [abrys, ux, design-system]
status: accepted
related: ["[[Design Tokens]]", "[[Accessibility]]"]
updated: 2026-10-31
---
# Light and Dark Themes

Modes: "System" (default), "Light", "Dark". The theme is selected in appearance settings. Switch without reload: `data-theme` attribute on `<html>`. Palette updated per user-provided ChatGPT pages on 2026-10-31.

| Token | Light | Dark |
|---|---|---|
| `--bg-app` | `#FCFCFC` | `#212121` |
| `--bg-sidebar` | `#FCFCFC` | `#171717` |
| `--bg-surface` | `#FFFFFF` | `#2F2F2F` |
| `--bg-user-bubble` | `#E8F3FE` | `#263C50` |
| `--fg-user-bubble` | `#0C274A` | `#E5F2FF` |
| `--bg-hover` | `rgba(0,0,0,.045)` | `rgba(255,255,255,.07)` |
| `--fg-primary` | `#0D0D0D` | `#ECECEC` |
| `--fg-secondary` | `#4C4C4C` | `#B4B4B4` |
| `--fg-muted` | `#8F8F8F` | `#949494` |
| `--border-subtle` | `rgba(0,0,0,.08)` | `rgba(255,255,255,.1)` |
| `--accent` | `#3A83F7` | `#3A83F7` |
| `--anchor-highlight` | `#FFF0AC` | `#67531E` |
| `--unread` | `#3A83F7` | `#3A83F7` |
| `--danger` | `#C93636` | `#C93636` |
| `--code-bg` | `#F5F5F5` | `#171717` |
Current values live in `apps/desktop/src/styles/tokens.css`. Light and dark themes are verified in-browser together with the profile menu and mobile layout.

---
Related: [[Design Tokens]] · [[Accessibility]] · ↑ [[Home]]
