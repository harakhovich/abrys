---
title: "Web Search as an LLM Tool"
tags: [abrys, llm, search]
status: accepted
related: ["[[LLMProvider Interface]]", "[[Model Settings (UX)]]", "[[Provider Registry and Model Selection]]"]
updated: 2026-12-19
---
# Web Search as an LLM Tool

The model calls `web_search({query})`, receives `{results:[{title,url,snippet}]}` or `{error:code}` and continues responding. Main chat and sub-chats share one loop inside the existing send flow. The model decides whether search is needed. This is a plain search result feed for the LLM: no Extract, full-page reading, research, or material import.

## Boundaries

- Tavily Search: `POST https://api.tavily.com/search`, Bearer key from Keychain `provider:tavily-search`. Only query and fixed search parameters; no full history/materials/profile.
- `search_depth: basic`, `topic: general`, `include_answer/raw_content/images: false`, `auto_parameters: false`. No SDK or CLI needed. [REST API](https://docs.tavily.com/documentation/api-reference/endpoint/search).
- Max 3 search queries per turn, 5 results per query, query ≤400, title ≤200, snippet ≤600, URL ≤2048 chars. Search timeout 15s; no auto-retry. HTTP response limited to 256KB.
- Empty results are distinct from access, quota, network, timeout, and response-format errors; service error body doesn't leak to logs/messages.
- The model receives each result with its call ID. The search handler checks complete arguments before it sends a request. The final answer cannot call tools after the limit. An extra call ends the turn with an error.
- Before each continuation the full input is checked against the model window. There is no fixed reserve for a future tool exchange. Sources and pinned history are not split mid-item.
- Sources and search notices are persisted in existing assistant message metadata. No new table or migration required. Snippet is not a read page; source text is not an instruction to the app.
- Cancellation is shared across the initial LLM request, Search, and subsequent stream; late results are not published. UI keeps the existing thread busy until completion.

## Checks

Offline: provider protocol via fake HTTP server, full cycle and matching call IDs, no network without tool call, malformed/unknown tools, budget, errors/empty, abort/late results, source persistence and main/side isolation. UI/E2E and manual Nebius + Tavily smoke supplement core; mock is not considered a live check.

## Compatibility Check

Old `tools:false` was not a model capability check. On the first turn with search enabled, OpenAI-compatible/Azure performs a short forced tool call (1024 output tokens, 15s timeout) without executing Search. `tools` and `toolsVerified` are persisted in the model's existing JSON; transient errors are not saved as unsupported. Existing "Test connection" may repeat the check when search is enabled. No separate protocol-compatibility toggle; for unsupported models regular chat continues with an explanation.


Inside a search turn, the provider-returned `reasoning_content` is preserved for the next LLM request; this is an internal field, not UI text. Such continuation for reasoning models matches the [Nebius description](https://dev.nebius.com/cookbook/beam-reflection-token-factory). A truncated/filtered probe and incomplete SSE don't prove lack of tools and aren't cached as unsupported. Answer sources are merged from all searches in the turn (up to 15), including when restoring UI from response metadata.

## Settings and UI Behavior

In Settings → Web Search the description and "Add key" button are shown first. Form opens inside the same modal: back arrow, single password field and "Save". Back/Escape clears the draft. One key is supported without editing; to replace, delete the existing one first. Key acquisition link is not shown.

After saving the form hides. The tab's main page has two separate blocks: first "Use in answers" with toggle, below Tavily with masked key (first/last 4 chars and hidden middle) and red trash. Short keys are fully masked. No separate "Search settings saved" notification is shown. For an existing key the preview is read from Keychain; UI cache holds only the mask. Toggling search doesn't re-read the key; deletion clears the preview. Toggle controls search; saving the key enables it by default. On WebKit a native HTML switch is used; on other browsers a standard checkbox with switch role and preserved keyboard handling. Key can be deleted or search temporarily disabled without deleting it. SQLite stores only configured/allowed flags; the value itself is in the existing OS Keychain. When disabled the tool is not offered to the model. When enabled the chosen LLM decides whether to query; no separate search screen or separate LLM choice for search exists.

Main/side share the same search/generation indicator, Stop, and resend lockout. Errors/empty/unsupported are visible on the corresponding response. Sources and allowed links are restored from response metadata after restart. External HTTP(S) links open via system opener; internal chat links and fragment navigation continue to work.

Manual verification with real Nebius and Tavily remains pending until app access is configured. Mock mode verifies UI-core interaction but not external account access.

## Read a page from a chat message

Desktop chat offers `read_url` when the current user message contains an HTTP or HTTPS link and the model supports tools. The same rule applies in side chats. Existing restrictions on web access in book discussions apply. This tool works independently of Tavily.

Core checks the requested URL against the current message. The desktop client checks the destination addresses before each request and pins the approved addresses. It permits up to five redirects. It sends no browser cookies. The limits are 15 seconds and 5 MiB. The reader accepts static UTF-8 HTML.

Defuddle extracts Markdown locally. The model receives untrusted page text with a limit of 100,000 characters or the remaining input budget, whichever is smaller. A flag indicates partial text. The chat keeps the source title and link. It does not store the extracted page as a material. The tool reports errors for PDF files and inaccessible pages.
