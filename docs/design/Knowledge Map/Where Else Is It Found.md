---
title: "Where Else Is It Found"
tags: [abrys, map, threads]
status: accepted
related: ["[[Thread Type Instructions]]", "[[Main Chat]]", "[[Map Edge Types]]"]
updated: 2026-10-30
---
# Where Else Is It Found

- `resolveConcept(text)`: exact/fuzzy match against labels and aliases (normalized strings, Levenshtein distance ≤ 2 for words ≥ 6 characters) → otherwise embedding search over concept labels (similarity > 0.8) → otherwise `null`.
- `contextFor(concept)`: BFS depth 2 over edges (excluding `rejected`), priority `same_idea_as` > `special_case_of` > `generalizes` > `used_in` > `prerequisite_of`; ≤ 12 nodes; text block `MAP CONTEXT` like `ℤ/nℤ —same_idea_as→ Modular arithmetic: …` with `[unverified]` tag.
- `where_else` thread reply ends with block ```json {"edges":[…]}```; core strips it from displayed text, resolves names → nodes (creates `unverified` if missing) and shows card "Add connections to map? [✓][✗]".
- **Before a new topic**: when starting a session from a map node or if the first question resolves to a concept — card "Place on the map" (generalizations, prerequisites, ≤ 3 cross-area connections) + button "Start with the big picture" (pre-selected for top-down profile), which sends the tutor an overview request with `opts.newTopic=true`.

---
Related: [[Thread Type Instructions]] · [[Main Chat]] · [[Map Edge Types]] · ↑ [[Home]]
