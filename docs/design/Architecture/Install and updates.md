---
title: "Install and updates"
tags: [abrys, distribution, updates]
status: accepted
related: ["[[ADR-026 Auto-Update and Release Channels]]", "[[Security and Privacy]]", "[[Non-functional Requirements]]", "[[Home]]"]
updated: 2026-12-18
---
# Install and updates

> [!abstract] Scope
> This note records how a user installs Abrys and how the app updates itself. It is the product-facing view. Decision trade-offs are in [[ADR-026 Auto-Update and Release Channels]]; the release operator procedure is in `docs/RELEASE.md`.

## First install

1. The user opens the Releases page of the repository. The newest release is at the top. Every release is a stable build; there is no beta channel.
2. The user downloads the DMG (`Abrys.dmg`, Apple Silicon arm64), opens it, and drags Abrys into Applications.
3. The app is not notarized. macOS shows a Gatekeeper warning at the first launch only. The user approves it once: right-click → Open, or System Settings → Privacy & Security → Open Anyway.
4. The app stores all data locally. The database lives in `~/Library/Application Support/app.abrys.desktop/abrys.db`. Model keys live in the macOS keychain. No server holds user data.

The Apple Silicon installer and update archive include MLX. Open **Settings → Models → Local** to download a local model.

Local macOS builds use `Abrys-dev.app` and store their data in `~/Library/Application Support/app.abrys.desktop.dev`.
You can install the local build beside the GitHub release in `/Applications`. Its icon has a `DEV` label.

On the first install the user must check the SHA-256 file on the release page, or rely on the Ed25519 update signature only. Both checks are independent; the SHA-256 file is a convention, not an automated check.

## What an update does

The app and the release page exchange one small JSON manifest, `latest.json`. It carries the version, the build date, the commit, the update URLs, the Ed25519 signatures, and an optional kill-switch policy.

The flow has five steps:

1. **Check.** The app fetches `latest.json` over HTTPS. It compares the manifest version with the running version. Checks happen on startup when the last check is older than 24 hours, or when the user clicks "Check for Updates…". The result is one of: latest version, update available, forced update.
2. **Download.** The user confirms, or the auto-download setting is on. The app downloads the update archive (a complete `.app` bundle inside a `.tar.gz`, a few tens of megabytes) into a temporary folder. The download shows progress and cannot be cancelled.
3. **Verify.** The app verifies the archive against two independent signatures compiled into the app: the classic minisign (Ed25519) one and the post-quantum ML-DSA-65 one. A mismatch in either stops the flow. The installed app is not touched.
4. **Replace.** The app unpacks the new bundle and replaces `Abrys.app` at the same path. The running process keeps its loaded binary in memory, so the current session is not interrupted.
5. **Restart.** The user clicks "Restart to Update", or quits and opens the app again. The new binary starts from the same path.

The version never goes down: a newer build always has a higher version, so the updater cannot roll a user back by mistake.

## What the user sees

The native macOS app menu (menu bar) carries one update item whose label follows the state:

| State | Menu label | Click does |
|---|---|---|
| No update known | "Check for Updates…" | Starts a check |
| Update found | "Download Update" | Downloads and installs the update |
| Download in progress | "Downloading update… N%" (disabled) | Nothing |
| Update installed | "Restart to Update" | Restarts the app into the new version |

Settings → Updates shows the same state, the current version, and one checkbox: "Download updates automatically". With the checkbox on, steps 2–4 run without a prompt as soon as a check finds an update, and the menu shows "Restart to Update". The user can also ignore it and let the next launch pick the new version.

## Failure behavior

- **Bad or missing signature.** The app aborts before touching the installed version and shows an error. Both the minisign (Ed25519) and the ML-DSA-65 signature must be valid. The old version keeps working.
- **No network.** The check fails; the app shows an error state. The old version keeps working. The next check happens on demand or on the next day.
- **Download fails midway.** The temporary archive is incomplete; the installed app is untouched. The user can retry.
- **Broken new build.** The old data is safe: updates do not run migrations and do not touch SQLite. The user can reinstall an older release by hand; the updater itself never installs a lower version.
- **The app is running from a folder without write access.** The install step fails with an error. The recommended install path is `/Applications`.

## Kill switch

`latest.json` may carry a policy: `min_version`, `mandatory`, and a localized `message`. When the running version is below `min_version`, the state becomes forced:

- With `mandatory: true`, the app downloads the update without a prompt, even when auto-download is off.
- The message stays visible in Settings and the menu shows the update until the user updates.
- The kill switch applies only when the app can read the manifest. An offline user keeps the old version.
- To release a kill switch, we publish a new `latest.json` with a lower or empty `min_version`. No app rebuild is needed.

## Why the same signature matters

Every build is signed with one self-signed certificate. The certificate identity is stable, so macOS treats every update as the same application:

- Keychain access to the stored model keys does not re-prompt after an update.
- Permission grants (TCC), such as accessibility or file access, survive updates.
- The updater does not set the quarantine flag, so in-app updates never trigger Gatekeeper. Only the first install does.

If the certificate is lost or replaced, the identity changes. Users must re-approve the app once. The certificate has a long validity and a renewal reminder in `docs/PROGRESS.md`.

## Platforms

- **macOS** — implemented: Apple Silicon (arm64) build, DMG installer, in-app updates. Intel is out of scope; the manifest schema already has a slot for `darwin-x86_64`.
- **Windows** — planned, same contract: NSIS/MSI targets, one stable Authenticode certificate, `windows-x86_64` entries in the same manifest. The UI, the state machine, and the manifest schema do not change.
- **Linux** — not planned for now.

## References

- Decision and trade-offs: [[ADR-026 Auto-Update and Release Channels]]
- Release operator procedure and secrets: `docs/RELEASE.md`
- Implementation notes: [[ADR-026 Auto-Update and Release Channels]]
