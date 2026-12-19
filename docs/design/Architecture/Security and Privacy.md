---
title: "Security and Privacy"
tags: [abrys, security, privacy]
status: accepted
related: ["[[ADR-011 BYOK and Local Data]]"]
updated: 2026-10-30
---
# Security and Privacy

- Data is local in `appDataDir`. There is no telemetry. Cloud requests go only to the selected provider.
- API keys — OS keychain via Rust crate `keyring` (service `abrys`, account = `provider:<id>`); only `has_secret` in DB. Keys never appear in logs (masking `sk-…abcd`), never returned to UI after saving (only "•••• abcd"). If Secret Service is unavailable (Linux without a keyring), the app warns and keeps the key only in memory for the session.
- Tauri capabilities: minimal required commands; `plugin-http` scope — preset domains + `http://127.0.0.1:*` + `http://localhost:*`. Azure domains (`*.openai.azure.com`, `*.cognitiveservices.azure.com`, `*.services.ai.azure.com`) and loopback for OpenAI-compatible endpoints.
- No server or accounts. Personal data goes nowhere except the chosen model provider ([[ADR-013 Local Profile in MVP, Accounts in 2.0]]).
- Azure content filter: blocked request does not save a response; user message without prompt details.
- Prompt injections from books: chunks marked as data (`SOURCES`), rule 7 of system prompt. Markdown — no raw HTML (no `rehype-raw`), links open in external browser (`plugin-opener` or `shell.open` with http/https scheme check).
- **Delete account** removes the profile, database, managed files, and credentials after a confirmation dialog, then opens onboarding.
- LATER: DB encryption (SQLCipher), kids mode (parental controls, GDPR-K).

---
Related: [[ADR-011 BYOK and Local Data]] · ↑ [[Home]]
