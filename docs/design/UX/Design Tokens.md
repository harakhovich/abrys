---
title: "Design Tokens"
tags: [abrys, ux, design-system]
status: accepted
related: ["[[Light and Dark Themes]]", "[[Component Inventory]]", "[[UI Principles]]"]
updated: 2026-11-09
---
# Design Tokens

Tokens are CSS custom properties in `apps/desktop/src/styles/tokens.css`. Per user request on 2026-10-31, sizes and typography were verified in-browser against the provided ChatGPT reference pages: system font, neutral palette, compact sidebar, and 768px dialogue column.

## Spacing

| Token | px | Where |
|---|---|---|
| `--space-1` | 4 | icon ↔ label |
| `--space-2` | 8 | inside buttons, chips |
| `--space-3` | 12 | between list rows |
| `--space-4` | 16 | card padding, input field |
| `--space-5` | 20 | between messages from same author |
| `--space-6` | 24 | between messages from different authors |
| `--space-8` | 32 | page sections |
| `--space-12` | 48 | top margin of empty state |

## Typography

| Token | Size / line-height / weight | Usage |
|---|---|---|
| `--font-ui` | system: SF Pro (macOS), Segoe UI (Windows), Helvetica/Arial/sans-serif | UI |
| `--font-reading` | same, 16/26, 400 | model answers; user — 16/24 |
| `--font-mono` | JetBrains Mono (bundled, OFL) / SF Mono, 14/22 | code |
| `--text-xs` | 12/16 | timestamps, counters |
| `--text-sm` | 14/20 | sidebar, captions |
| `--text-md` | 16/24 | UI |
| `--text-lg` | 16/26 | answers in main and side chat; shared ChatMessage |
| `--text-xl` | 20/28, 600 | page headings |
| `--text-2xl` | 24/32, 500 | empty-state greeting |
KaTeX formulas — `1.1em` of current font; single MarkdownRenderer and styles for both conversations.

## Colors (semantic; theme values — [[Light and Dark Themes]])
`--bg-app`, `--bg-sidebar`, `--bg-surface` (cards, popovers), `--bg-elevated` (modals), `--bg-user-bubble`, `--fg-user-bubble`, `--bg-hover`, `--bg-selected`, `--fg-primary`, `--fg-secondary`, `--fg-muted`, `--border-subtle`, `--border-strong`, `--accent` (blue), `--accent-fg`, `--focus-ring`, `--anchor-highlight`, `--unread`, `--success`, `--warning`, `--danger`, `--code-bg`.

## Radii, shadows, layers, motion
- Radii: `--radius-sm 4`, `--radius-md 8`, `--radius-lg 16`, `--radius-xl 24`; user bubble — 22px, input field — 28px.
- Shadows: `--shadow-1` (popovers), `--shadow-2` (menus, modals); in both themes combined with a subtle outline.
- z-index: content 0, sticky 10, panel 20, popover 40, modal 50, toast 60, tooltip 70.
- Motion: `--dur-fast 120ms`, `--dur-base 200ms`, `--dur-slow 320ms`, `--ease-standard cubic-bezier(.2,0,0,1)`; with `prefers-reduced-motion` all animations → 0 (except stream cursor — static).

## Layout sizes
Below 1100px the side thread overlays the main chat while preserving its width; sidebar becomes overlay below 800px. Messages and input share the same global styles in both conversations.

`--sidebar-w 340` (on narrow — overlay up to 86vw), `--chat-max-w 768`, `--thread-panel-w 420`, `--header-h 52`. Chat row — 36px, list side padding — 6px, row inner padding — 10px. Bottom profile button — 52px. Input — min 52px; textarea grows to 180px, send button — 36px. Dialogue column padding — 32px on large screens, 16px on narrow; between messages — 32px/24px.

---
Related: [[Light and Dark Themes]] · [[Component Inventory]] · [[UI Principles]] · ↑ [[Home]]
