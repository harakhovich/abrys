---
title: "Input Field"
tags: [abrys, ux, composer]
status: accepted
related: ["[[Main Chat]]", "[[Model Picker]]", "[[Keyboard Shortcuts]]"]
updated: 2026-12-19
---
# Input Field

- The field is constrained to the 768px column, with a 28px radius and a 52px minimum height.
- The textarea uses system font 16/24, starts at 36px, grows to 180px, then scrolls.
- Inside, on the right: the model picker and a 36px round send button. During generation the send button becomes **Stop**.
- The picker shows the model that will be used for this chat. Choosing another model saves a chat or project override.
- Enter sends; Shift+Enter inserts a new line; Enter during IME composition does not send. The send button is disabled when the field is empty or a request is running.
- While a request is running, the next message can be typed. It is not sent until the current run finishes or is stopped.
- The placeholder is short and ellipsized; typed text wraps and grows the field.
- In a populated chat the composer is pinned to the bottom; in an empty chat it sits under the greeting.
- The composer has no attachments, style menu, slash commands, or context meter.

---
Related: [[Main Chat]] · [[Model Picker]] · [[Keyboard Shortcuts]] · ↑ [[Home]]
