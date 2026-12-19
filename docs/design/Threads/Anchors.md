---
title: "Anchors"
tags: [abrys, threads, anchors]
status: accepted
related: ["[[Thread Model]]", "[[Thread Panel (Slack-style)]]", "[[Schema — Chats, Threads, Messages]]"]
updated: 2026-11-09
---
# Anchors
- Offsets are UTF-16 code units (as in `String.prototype.slice`) in the **source Markdown** of the message (or in `pages.text` for a book).
- Cmd-click (macOS) / Ctrl-click (Windows/Linux) on a message without selection or ⋯ → “Discuss separately” creates an anchor without a range (`anchor_type='message'`). A normal click does not create a thread.
- Selection is a hint about the subject of the user's question, without an auto-composed query and without changing the context assembly rules. Cmd-click (macOS) / Ctrl-click (Windows/Linux) on a selection creates a `fragment`.
- DOM selection → source mapping: a rehype plugin adds `data-src-start/data-src-end` to elements and text-node wrappers. Positions from normalized Markdown are translated via `prepareMarkdown.sourceOffsets` to source Markdown; repeated words and transformed TeX delimiters keep precise boundaries. Decoded entities/escapes whose lengths mismatch retain the whole source node.
- Selection crosses KaTeX → expanded to formula boundaries (`.katex` element with `data-src-*`).
- Selection outside the current message is not used as its anchor; selected text from another message is not carried into the new branch.
- Book (PdfViewer, pdf.js text layer): offset = nearest occurrence of the selected string in `pages.text` near the text element's position.
- Validation on load: `content.slice(start, end) === anchor_text`; otherwise search for `anchor_text` (first occurrence) and repair; not found → anchor is “orphaned”: thread opens, context shows the quote without highlight.
- Multiple threads with overlapping fragments: highlights overlay (semi-transparent), hovering a highlight shows the thread labels.

---
Related: [[Thread Model]] · [[Thread Panel (Slack-style)]] · [[Schema — Chats, Threads, Messages]] · ↑ [[Home]]
