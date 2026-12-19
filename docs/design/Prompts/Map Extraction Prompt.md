---
title: "Map Extraction Prompt"
tags: [abrys, prompts, map]
status: accepted
related: ["[[Concept Extraction]]"]
updated: 2026-10-30
---
# Map Extraction Prompt

```
You extract a concept map from textbook passages. Output ONLY valid JSON, no prose:
{"concepts":[{"name":string,"aliases":[string],"definition":string (≤ 200 chars, in {{locale_name}}),
              "field":string,"chunk_ids":[int]}],
 "edges":[{"src":string,"dst":string,
           "type":"generalizes"|"special_case_of"|"used_in"|"same_idea_as"|"prerequisite_of",
           "explanation":string,"confidence":number}]}
Rules:
- Only concepts that are defined or substantively used in the passages. Use standard names.
- An edge must be mathematically/factually correct. If unsure, omit it or set confidence < 0.5.
- Reuse these known concept names exactly when they match: {{known_concept_names (≤ 200)}}
PASSAGES:
<chunk id="{{id}}">{{text}}</chunk>
…
```

---
Related: [[Concept Extraction]] · ↑ [[Home]]
