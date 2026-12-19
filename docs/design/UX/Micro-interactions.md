---
title: "Micro-interactions"
tags: [abrys, ux, motion]
status: accepted
related: ["[[Design Tokens]]", "[[Main Chat]]", "[[Thread Panel (Slack-style)]]"]
updated: 2026-10-30
---
# Micro-interactions

| Interaction | Behavior |
|---|---|
| Send | message "flies" out of input (translateY 8px → 0, opacity, 120 ms) |
| Stream | cursor ▍ blinks; new blocks — fade-in 120 ms |
| Open thread | panel slides in from right 200 ms; anchor flashes with fill for 600 ms |
| Close thread | panel slides out; `💬 N` button "pulses" once |
| New reply in closed thread | unread dot appears with scale 0 → 1 |
| Copy | icon 📋 → ✓ for 1.5 s |
| Hover on message | actions appear after 80 ms (no flicker while moving) |
| Jump to found message | background highlight for 1.5 s with fade-out |
| Material indexing | progress bar smooth, stage crossfades |
| Compaction | "Context compressed" divider fades in |
| Delete | element collapses 200 ms + toast "Undo" |
| Drag-and-drop | overlay with dashed border, target highlighted |
All animations are disabled with `prefers-reduced-motion`.

---
Related: [[Design Tokens]] · [[Main Chat]] · [[Thread Panel (Slack-style)]] · ↑ [[Home]]
