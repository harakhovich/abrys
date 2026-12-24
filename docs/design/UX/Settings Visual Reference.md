---
title: "Settings Visual Reference"
tags: [abrys, ux, settings, reference]
status: accepted
related: ["[[Settings Window]]", "[[Model Settings (UX)]]", "[[Design Tokens]]"]
updated: 2026-12-24
---
# Settings Visual Reference

This note is the visual baseline for the Settings window. It records the hierarchy rules that the shared components and `styles/globals.css` implement. Use it when you change a Settings panel. Keep the rules in both themes and at narrow widths.

## Hierarchy Rules

| Element | Rule | Concrete example |
| --- | --- | --- |
| Heading hierarchy | Use one window title (h1). Give a panel title level h2. The Models list uses its tab bar as its heading. | "Settings" is the window title. "Web search" is a panel title. Remote, Local, and Embeddings identify the Models lists. |
| Panel heading | Use the same heading style and spacing for comparable panel titles. | "Web search" and "Profile" use the same heading size and spacing. |
| Populated model list | Model rows are unboxed. A subtle divider separates rows. The default radio and the action menu sit at the trailing edge. | After you save a model, the Models tab shows one row per model with dividers. |
| Empty model list | A centered message and one primary "Add model" button. No outline around the block. | Before you save a model, the Models tab shows "No models added yet" and "Add model". |
| Unboxed switch row | A standalone switch row has no outline. The label and hint start the row and the switch ends it. | "Use in answers" in Web search and "Download updates automatically" in Updates. |
| Grouped rows | Draw an outline only when several rows form one useful group. Separate standalone rows with a divider instead. | Appearance keeps one outline for language and theme. Profile and Web search rows stay unboxed. |
| Field feedback | Keep the entered value. Mark the invalid input and put the message under it. A disabled action stays in place and looks disabled. | A rejected model API key shows the error under the key field. In Web search, an empty key disables Save. |

## Primary and Subordinate Actions

- Keep one clear primary action per task. Use secondary for an alternative and an icon button for a low-emphasis action.
- Add model keeps its fields, order, and Save. The detected provider is information only.
- The destructive Delete action uses the danger style. The edit and remove actions use icon buttons.

## Themes and Width

- Apply the rules in light and dark themes. Use the semantic tokens only.
- At a narrow width the window is fullscreen and the tabs form one row. Keep the panel free of horizontal overflow. Keep the trailing controls visible.

---
Related: [[Settings Window]] · [[Model Settings (UX)]] · [[Design Tokens]] · ↑ [[Home]]
