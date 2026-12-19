---
title: "Risks"
tags: [abrys, risks]
status: accepted
related: ["[[Roadmap]]"]
updated: 2026-12-19
---
# Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| WebView differences (WebKitGTK/WKWebView/WebView2) in KaTeX, Mermaid, and text selection | medium | medium | Playwright in Chromium plus manual checks on macOS and Windows; keep logic in core |
| Provider setup is hard for non-technical users | high | high | clear guide, connection test, copyable endpoint examples, no bundled keys |
| Content filters block educational topics | medium | medium | preserve partial answers, explain the error, let users choose another provider |
| Provider rate limits and quotas | medium | low | retry after `retry-after-ms`; use the `fast` role for background work |
| Compaction loses a condition or formula | medium | high | prompt requires verbatim preservation, originals are never deleted, snapshots are inspectable |
| Thread anchors drift after Markdown or KaTeX rendering | medium | medium | store anchor text and heal positions; require a deliberate gesture to open a thread |
| Vector memory grows on large projects | low | medium | per-project limits and lexical fallback; revisit with sqlite-vec |
| Local inference exceeds available memory | high | medium | catalog filtered by RAM, explicit model size, unload control, clear error |
| Users assume their data is backed up | medium | high | document local storage, add export/backup before promoting the app broadly |
| License confusion: FSL is source-available, not OSI open source | medium | medium | explain permissions and the MIT conversion in README and FAQ |

---
Related: [[Roadmap]] · ↑ [[Home]]
