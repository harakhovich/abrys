---
title: "Seed Maps"
tags: [abrys, map, seed]
status: accepted
related: ["[[Map Edge Types]]", "[[Knowledge Map Screen]]"]
updated: 2026-10-30
---
# Seed Maps

Format:
```json
{ "map": {"id": "seed-nt-algebra", "title": {"en": "Number theory & algebra", "ru": "…", "cs": "…"}, "domain": "math", "version": 1},
  "concepts": [
    {"slug": "lagrange-theorem", "field": "algebra",
     "label": {"en": "Lagrange's theorem", "ru": "…", "cs": "…"},
     "definition": {"en": "…", "ru": "…", "cs": "…"},
     "aliases": ["Lagrange"]}],
  "edges": [
    {"src": "fermat-little", "dst": "lagrange-theorem", "type": "special_case_of",
     "explanation": {"en": "…", "ru": "…", "cs": "…"}}] }
```
**Seed "Number Theory + Algebra"** (≥ 40 nodes, ≥ 60 edges; agent extends it, verifying mathematical correctness of each edge; omit doubtful ones):
nodes — integers, divisibility, gcd, euclid-algorithm-integers, bezout-identity, primes, fundamental-theorem-arithmetic, congruence, modular-arithmetic, ring-z-nz, z-pz-field, units-mod-n, euler-phi, fermat-little, euler-theorem, wilson-theorem, crt, crt-rings, rsa, group, subgroup, coset, lagrange-theorem, cyclic-group, order-of-element, group-homomorphism, kernel, normal-subgroup, quotient-group, isomorphism-theorems, ring, ideal, quotient-ring, field, finite-field, integral-domain, polynomial-ring, euclid-algorithm-polynomials, euclidean-domain, pid, ufd, irreducible-polynomial, primitive-root, quadratic-residue, legendre-symbol, quadratic-reciprocity.
Required edges:
- `modular-arithmetic same_idea_as ring-z-nz` ("arithmetic modulo n is computation in the ring ℤ/nℤ")
- `fermat-little special_case_of euler-theorem`; `euler-theorem special_case_of lagrange-theorem` (|(ℤ/nℤ)^×| = φ(n)); `fermat-little special_case_of lagrange-theorem`
- `euclid-algorithm-integers same_idea_as euclid-algorithm-polynomials` (division with remainder in ℤ and in k[x])
- `euclid-algorithm-integers used_in bezout-identity`; `euclid-algorithm-integers used_in gcd`
- `ring generalizes ring-z-nz`; `quotient-ring generalizes ring-z-nz` (ℤ/nℤ = ℤ/(n)); `ideal prerequisite_of quotient-ring`
- `z-pz-field special_case_of ring-z-nz`; `z-pz-field special_case_of finite-field`; `ring generalizes field`; `field generalizes finite-field`
- `quotient-group same_idea_as quotient-ring` (quotient by a normal subgroup / by an ideal); `normal-subgroup prerequisite_of quotient-group`
- `coset prerequisite_of lagrange-theorem`; `subgroup prerequisite_of coset`
- `euclidean-domain special_case_of pid`; `pid special_case_of ufd`; `fundamental-theorem-arithmetic special_case_of ufd` ("ℤ is a unique factorization domain")
- `crt used_in rsa`; `euler-theorem used_in rsa`; `crt-rings generalizes crt`
- `euler-phi used_in euler-theorem`; `units-mod-n used_in euler-theorem`
- `primitive-root same_idea_as cyclic-group` ("primitive root mod n exists ⇔ (ℤ/nℤ)^× is cyclic")
- `quadratic-residue prerequisite_of legendre-symbol`; `legendre-symbol used_in quadratic-reciprocity`
**Seed "Driving Theory (CZ) — example"** (≥ 25 nodes): right-of-way, priority-to-the-right, main-road-sign, roundabout, pedestrian-crossing, tram-priority, speed-limit-urban, speed-limit-outside, speed-limit-motorway, reaction-time, braking-distance, stopping-distance, alcohol-zero-tolerance, overtaking, lane-change, signaling, daytime-lights, emergency-vehicles, railway-crossing, parking-rules, first-aid, warning-triangle, winter-tyres, motorway-vignette, demerit-points. Edges, e.g.: `reaction-time used_in stopping-distance`, `braking-distance used_in stopping-distance`, `priority-to-the-right special_case_of right-of-way`, `main-road-sign used_in right-of-way`, `signaling prerequisite_of lane-change`. Do NOT include numeric values (speed limits, etc.) in definitions in the seed — concepts only; UI banner: "Example. Check official materials." Firearms exam map — LATER.

Seed loading: on first launch and when `version` increases (upsert by slug; `verification='seed'`; user statuses `rejected` are not overwritten).

---
Related: [[Map Edge Types]] · [[Knowledge Map Screen]] · ↑ [[Home]]
