# Security Policy

## Supported versions

| Version | Supported |
|---------|-----------|
| `main` (0.1.x pre-release) | ✅ |
| Tagged releases ≥ `v0.1.0` | ✅ |
| Older seeded builds & forks | ❌ best-effort |

Until the first stable tag, treat `main` as the only supported branch.

## Reporting a vulnerability

- **Preferred:** GitHub private vulnerability reporting — open a draft advisory at
  https://github.com/harakhovich/abrys/security/advisories/new with the summary in the title.
- Include: affected commit/tag, brief description, reproduction steps, impact assessment, and whether the flaw requires local file access, network access, or both.
- Please also **do not** open a public issue or discussion until a fix is coordinated.

We aim to acknowledge within **2 business days** and to ship a fix or mitigation within **14 calendar days** for critical issues (longer for lower severity where noted).

You will be credited in the advisory (or kept anonymous if you prefer). If you disclosed responsibly, we publicly thank you in the release notes.

## What we consider security

- Hardening of the Tauri host (Rust boundary, IPC, file and clipboard surfaces).
- Key storage in the OS keychain (backed by `keyring`).
- Update/distribution integrity (DMG artifacts, SHA-256 sums).
- Third-party dependency risk (JS/TS + Rust) around those surfaces.

Features still in development or hidden behind flags may carry caveats noted in `docs/DEVIATIONS.md`; mention the flag/version when reporting.

## Handling & timeline

1. Triage and severeness scoring (CVSS-ish).
2. Fix on a private fork or commit directly (with minimal detail) if public history exposure itself creates risk.
3. Release patch + GitHub Security Advisory (`GHSA-…`) for high-severity findings.
4. Coordinated public disclosure after a practical upgrade window.

## Sensitive data

Issue reporters sometimes paste models, logs, or database contents. Redact API keys before sharing; credentials belong only in the **OS keychain**, never in issues, PRs, `.env`, fixtures, or logs. Our CI does not require real keys.

## Thanks

Security researchers and bug hunters make this project safer for everyone. We appreciate responsible disclosure.
