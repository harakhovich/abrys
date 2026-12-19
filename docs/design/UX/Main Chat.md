---
title: "Main Chat"
tags: [abrys, ux, chat]
status: accepted
related: ["[[Message — Anatomy]]", "[[Message Actions]]", "[[Input Field]]", "[[Model Picker]]", "[[States — Empty, Loading, Errors]]", "[[Context Indicator]]", "[[US-2 Tutor Dialogue]]"]
updated: 2026-12-19
---
# Main Chat

The reading column is 768px. Answers use 16/26; user messages use 16/24 and sit on the right in a light-blue bubble with a 22px radius, at most 70% of the column (85% on narrow screens). Tutor answers have no bubble. Paragraph spacing is 16px; tables and lists are styled for readability.

The composer stays in the same column, pinned to the bottom in a populated chat and under the greeting in an empty one. Its radius is 28px and its minimum height is 52px. The model picker sits inside, next to the round send or stop button. It grows up to 180px.

## Ephemeral new conversation

- New chat, launch with no history, onboarding completion, and an empty project chat open `/new/$draftId`. No `chats` or `threads` rows are created.
- Typing or picking a model alone does not persist the conversation. The first non-empty sent text creates the chat and main thread, saves the project and chosen model, and moves to the permanent chat URL.
- Repeatedly creating an empty conversation, leaving, and reloading does not add empty records. Deleting the last chat returns to an ephemeral screen.

## One request per thread

Sending is locked synchronously and stays locked until the request finishes and the answer is revealed. Repeated Enter, submit, or rapid clicks do not send a second request. Text typed for the next question is kept. The lock survives leaving and returning to the chat.

Regeneration and editing use the same lock. While a request is in flight, model selection and version switching are disabled. **Stop** cancels the request; after cancellation or error the next message can be sent. Threads use the same mechanism.

## Context indicator

Above the input, **Tokens in chat: ≈ N** estimates the active history of the main conversation, including the visible part of the current answer. Old versions, side threads, and the unsent draft are not included. See [[Context Indicator]].

## Header

The title opens a native menu with **Rename**. Delete is disabled. For a draft the header has no title menu. Projects and materials are opened from the sidebar.

The main-chat header also holds **Create document** and the artifact list. After the first saved section the action becomes **Continue document**. The list shows created sections; Markdown and PDF open in a separate window. See [[Two-stage conversation documents]].

## Message feed

- The column is centered with `--chat-max-w` (768) and padding of at least 24px.
- User messages use `--bg-user-bubble`, `--radius-lg`, and at most 85% of the column. Tutor answers use the full column and `--font-reading`. See [[Message — Anatomy]].
- Between turns use `--space-6`; between consecutive messages from the same author use `--space-5`.
- **Waiting**: a line with three pulsing dots appears immediately, showing “Preparing message…” during local prep and then “Preparing answer…” until the first visible model text. It occupies the start of the answer and is replaced by text. Stop, error, or completion without text removes it. `role=status`; dots are static with reduced motion.
- **Streaming**: text passes through a display queue at up to 3 Unicode code points per 32 ms. Unclosed blocks render safely. See [[Message Rendering]].
- **Scrolling**: opening history shows the end. On send, the view moves once to the waiting indicator or the first non-empty answer line, then keeps the reading position. Wheel, touch, keys, or transcript interaction cancel the auto-jump. If text remains below (80px threshold), a **↓** button jumps once to the latest text. Reduced motion makes jumps instant.
- **Opening a side chat**: the anchor message keeps its screen position when the panel opens or closes. On windows up to 1100px the panel overlays the chat without changing its width.
- **Stop**: the ■ button in the input cancels the request. The partial answer stays marked “Stopped” with a **Continue** action.
- Compaction state is described in [[Context Indicator]].

## Versions

Editing your own message or regenerating an answer creates a sibling version. A `‹ 2 / 3 ›` switcher below the message selects it, and the feed shows the continuation of the selected version.

The chat has no next-question suggestion chips, date dividers, pin action, feed virtualization, or branch-to-new-chat action.

---
Related: [[Message — Anatomy]] · [[Message Actions]] · [[Input Field]] · [[Model Picker]] · [[States — Empty, Loading, Errors]] · [[Context Indicator]] · [[US-2 Tutor Dialogue]] · ↑ [[Home]]
