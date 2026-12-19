---
title: "Accessibility"
tags: [abrys, ux, a11y]
status: accepted
related: ["[[Keyboard Shortcuts]]", "[[Light and Dark Themes]]", "[[Design Tokens]]"]
updated: 2026-10-30
---
# Accessibility

- WCAG 2.2 AA: contrast ≥ 4.5:1 for text, ≥ 3:1 for UI components; visible focus `--focus-ring` 2px.
- Semantics: `nav` (sidebar), `main` (chat), `complementary` (thread panel), `dialog` (modals, Radix), message list — `role="log"` with `aria-live="polite"`; stream is announced per completed paragraph, not per token.
- All actions are keyboard-accessible; Tab order: sidebar → header → feed → input → thread panel; "Skip to input" (skip link).
- KaTeX formulas — with MathML for screen readers; Mermaid/charts — `aria-label` from block caption + "Show source/data as table".
- Hit targets ≥ 24×24 (action icons 28×28).
- `prefers-reduced-motion`, `prefers-contrast: more` (stronger borders), font scale 90–150%.
- Tests: `axe-core` in RTL tests of key screens (0 serious violations).

---
Related: [[Keyboard Shortcuts]] · [[Light and Dark Themes]] · [[Design Tokens]] · ↑ [[Home]]
