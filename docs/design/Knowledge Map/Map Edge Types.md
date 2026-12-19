---
title: "Map Edge Types"
tags: [abrys, map]
status: accepted
related: ["[[Schema — Knowledge Map]]", "[[Seed Maps]]", "[[US-4 Knowledge Map]]"]
updated: 2026-10-30
---
# Map Edge Types

| type | meaning | example |
|---|---|---|
| `generalizes` | src generalizes dst | Ring → ℤ/nℤ |
| `special_case_of` | src is a special case of dst | Fermat's little theorem → Lagrange's theorem |
| `used_in` | src is used in dst | Euler's theorem → RSA |
| `same_idea_as` | same idea in different form (symmetric; store one edge, `src.slug < dst.slug`) | Modular arithmetic ≈ ℤ/nℤ |
| `prerequisite_of` | src must be known before dst | Cosets → Lagrange's theorem |
Validation: edge `A special_case_of B` is rejected if `A generalizes B` exists (contradiction); `A generalizes B` and `B special_case_of A` — duplicate, the second is not stored (UI shows one). Cycles over `generalizes`/`special_case_of`/`prerequisite_of` are forbidden (DFS check on insert).

---
Related: [[Schema — Knowledge Map]] · [[Seed Maps]] · [[US-4 Knowledge Map]] · ↑ [[Home]]
