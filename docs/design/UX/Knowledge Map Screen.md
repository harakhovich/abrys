---
title: "Knowledge Map Screen"
tags: [abrys, ux, map]
status: accepted
related: ["[[US-4 Knowledge Map]]", "[[Map Edge Types]]", "[[Seed Maps]]", "[[Concept Extraction]]"]
updated: 2026-12-19
---
# Knowledge Map Screen

The map is a list, not a canvas. A seed map is created on first use. **Extract concepts** asks the `fast` model for concepts, validates the reply, and stores the result.

- Each row shows the concept label and its verification state: `unverified`, `verified`, or `rejected`.
- Unverified concepts have **Confirm** and **Reject** actions.
- A malformed model reply is skipped with a short notice instead of creating partial data.
- Concepts and edges are stored in the map tables. Source links and discussion references are kept in the schema.

There is no graph view, field layout, node search, or filter bar.

---
Related: [[US-4 Knowledge Map]] · [[Map Edge Types]] · [[Seed Maps]] · [[Concept Extraction]] · ↑ [[Home]]
