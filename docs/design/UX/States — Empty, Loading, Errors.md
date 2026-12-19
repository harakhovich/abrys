---
title: "States — Empty, Loading, Errors"
tags: [abrys, ux, states]
status: accepted
related: ["[[Main Chat]]", "[[Materials Tab]]"]
updated: 2026-12-19
---
# States — Empty, Loading, Errors

## Empty states

| Where | Content |
|---|---|
| New chat | “What do you want to understand?” and “Start with a question. Select any sentence later to open a side thread.” |
| Project without chats | “No chats yet. Start a new chat or add an existing one.” |
| Project without materials | “Add documents to use them in project chats.” |
| Reader without a discussion | The document and a thread composer for the selection or page. |
| Knowledge map without concepts | The map page with **Extract concepts**. |
| No models | Banner above the composer: “No model is connected yet. Add one in Settings.” |

## Loading

- The app shows the product name while the database and profile load.
- Waiting for the first token uses three pulsing dots: “Preparing message…”, then “Preparing answer…”. See [[Main Chat]].
- Material indexing shows its stage in the material row.
- Document tools show progress in the conversation while the model works.

## Errors

| Error | Display | Actions |
|---|---|---|
| Network or provider unavailable | “No network connection. Try again when you are back online.” | Retry |
| 401 invalid key | “The API key was not accepted. Check the provider settings.” | Open settings |
| 404 | “The model or API endpoint was not found. Check the provider settings.” | Open settings |
| Content filter | “The request was rejected by the provider's content filter.” Partial text is preserved. | Edit or retry |
| 429 rate limit | “The model is busy. Wait a moment and try again.” | Retry |
| Context overflow | The request is rejected before sending when it cannot fit. | Shorten the message or selection |
| Indexing error | Status `error` on the material row | Reindex or delete |
| Render error | Block source plus “Failed to render” | Show source |

Errors are shown next to the affected request or material, not as a global modal.

---
Related: [[Main Chat]] · [[Materials Tab]] · ↑ [[Home]]
