---
title: "Final Turn Template"
tags: [abrys, prompts, context]
status: accepted
related: ["[[Thread Context Assembly]]", "[[Thread Type Instructions]]", "[[Citations and Sources]]", "[[Where Else Is It Found]]", "[[ADR-008 Volatile Context at the End]]"]
updated: 2026-10-30
---
# Final Turn Template

`renderTurn(opts)` builds the final user message (volatile part for prefix-cache):

```
{{#if focus}}FOCUS: {{focus}}{{/if}}
{{#if sources}}SOURCES:
{{#each sources}}[S{{idx}}] {{title}} p.{{pages}}: {{text}}{{/each}}{{/if}}
{{#if mapCtx}}MAP CONTEXT: {{mapCtx}}{{/if}}
{{#if summaries}}THREAD SUMMARIES:
{{#each summaries}}- on "{{anchor}}": {{summary}}{{/each}}{{/if}}
{{#if styleOp}}STYLE: {{styleInstruction}}{{/if}}
QUESTION: {{userText}}
```

Placement at the end ensures the stable prefix (system + history) can be cached.

---
Related: [[Thread Context Assembly]] · [[Thread Type Instructions]] · [[Citations and Sources]] · [[Where Else Is It Found]] · [[ADR-008 Volatile Context at the End]] · ↑ [[Home]]
