---
title: "ADR-026 Auto-Update and Release Channels"
tags: [marginalia, adr, decision]
status: accepted
related: ["[[Install and updates]]", "[[Architecture Overview]]", "[[Security and Privacy]]", "[[Non-functional Requirements]]", "[[ADR-024 Monorepo with Bun Workspaces]]"]
updated: 2026-12-18
---
# ADR-026 Auto-Update and Release Channels

> [!note] ADR · status: accepted · 2026-12-18 · topic: Distribution and updates
> Approved and implemented for macOS. Windows stays future work. The product-facing view of install and updates is [[Install and updates]].

## Goal

Users can download the app from a public page. The app checks for updates once per day, shows an update in the app menu, and installs it. A setting can make the app download updates on its own; the new version then starts on the next restart. Every build carries the same code signature, so the keychain and permission grants stay valid. macOS comes first. Windows comes later. The update module is modular: we can replace the transport and the platform without a rewrite.

## Context — current state

`.github/workflows/build.yml` already does this:

- Builds an Apple Silicon (arm64) macOS DMG on push to `main`, on demand, and nightly at 01:00 UTC when commits exist in the last 24 hours.
- Signs the bundle ad-hoc (`APPLE_SIGNING_IDENTITY: '-'`) and does not notarize it.
- Stores the DMG and a SHA-256 file in GitHub Actions Artifacts for 30 days.

Result: only people with a GitHub account can download a build. Every nightly has a different ad-hoc signature. macOS treats each nightly as a new app. The user must re-approve permissions after each update. There is no in-app update flow.

## Problem

1. Public distribution: open-source users cannot download a build from a public URL.
2. Stable identity: updates must not reset keychain access and permission grants (TCC). macOS binds these grants to the code signature identity.
3. In-app updates: the app must check, download, install, and restart without external tools.
4. Control: we must be able to move users off a broken build later (a kill switch), even if we do not use it at first.

## Decisions

### D1. Publish every nightly build as a stable release

There are no beta or prerelease channels. Each nightly build is a complete, stable build. The workflow publishes it as a regular GitHub Release:

- The release holds the installers, the update artifacts, and the `latest.json` manifest.
- The release is not marked as a prerelease, so the stable URL `releases/latest/download/latest.json` always points to the newest build.
- If a build is broken, we do not delete it. The kill switch (D8) moves users to the next good build.

### D2. Version scheme — release date plus run number, in semver form

The updater compares versions with the semver format. The semver format requires exactly three numeric parts: `MAJOR.MINOR.PATCH`. A four-part version such as `2026.12.18.421` will not parse. We therefore map the release date and the run number into semver parts:

```
<year>.<month-day>.<run-number>     for example 2027.101.32
```

- `MAJOR` is the UTC year. `MINOR` is the UTC month multiplied by 100 plus the day. `PATCH` is the workflow run number.
- The order matches the time order. Within a year, `MMDD` grows. Within a day, the run number grows. Across a year boundary, the year resets the order.
- The date and the run number stay visible, so users see which build they run.
- The manifest also stores the build date and the commit SHA as separate fields for display.

One property of this scheme is important: a newer build always has a higher version. The updater never installs an older build over a newer one, even if the manifest points to it.

### D3. Update engine — one contract, two sides

Follow `ARCHITECTURE.md`. The UI talks only to an application operation. The core owns rules. The adapter owns transport. The contract exists because there are two real implementations: the real adapter and the mock for tests and the browser demo.

**Contract** (`packages/core`): `UpdateBackend` has three functions.

- `check()` — fetch the manifest from the update source and return it as data.
- `download()` — fetch the update archive to a local path.
- `install()` — replace the installed app with the downloaded version.

Progress and errors come back as events. This is a thin boundary, not a subsystem. It keeps `packages/core` free of Tauri imports, as `AGENTS.md` requires.

**Rules** (`packages/core`): `UpdateService` holds the state machine as a discriminated union: `idle | checking | upToDate | available | downloading | readyToInstall | forced | error`. It compares versions with semver, decides when a check is allowed, and applies the kill-switch policy. Tests run it with a fake backend. No network in tests.

**Adapter** (`apps/desktop/src/platform`): `updates.ts` wraps `tauri-plugin-updater`. The plugin does the work on the platform side. `app.ts` wires the backend into `ctx`.

**Mock** (`apps/desktop`): `mockUpdates.ts` returns a fake manifest and a fake download. The browser demo and e2e use it. This follows the pattern of `mockWebSearch.ts`.

The plugin is the first implementation, not a hard dependency. If we later replace the transport (for example, a CDN in 2.0), we replace the adapter only.

### D4. macOS code signature — self-signed certificate, no Apple Developer Program

We sign every build with one self-signed code-signing certificate:

- Generate the certificate once (for example, with Keychain Access or `openssl` + import to the keychain) and export it as a P12 file.
- Store the P12 and its password in repository secrets. CI imports it into a temporary keychain on `macos-15` and signs with it. No secret enters the repo or the logs.
- All builds use the same certificate, so the designated code requirement stays the same. macOS treats every update as the same app. Keychain and TCC grants survive updates.
- The app is not notarized. Gatekeeper shows a warning on the first launch of the first install. The user approves it once: right-click → Open, or System Settings → Privacy & Security → Open Anyway. The README explains this step. Later in-app updates do not trigger Gatekeeper, because the updater does not set the quarantine flag.
- Protect the P12. If we lose it and generate a new one, the identity changes, and users must re-approve everything. Add a renewal reminder to `docs/PROGRESS.md`.

### D5. Update package signature — two independent gates

The code signature does not verify the downloaded archive. The updater verifies the archive with two independent signatures before installing:

- **Minisign (Ed25519)** — the classic gate. `tauri build` signs each update artifact and produces the `.sig` file. The private key lives in secrets (`TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`); the public key goes into `tauri.conf.json` under `plugins.updater.pubkey`.
- **ML-DSA-65 (lattice-based, FIPS 204)** — the post-quantum gate. The archive is signed in CI with OpenSSL 3.5+ (`openssl dgst -sign`, private key in secrets as `UPDATES_MLDSA_PRIVATE_KEY`). The public key (SPKI DER, base64) is compiled into the Rust binary. A Rust command in `src-tauri/src/updates_gate.rs` downloads the archive through the plugin, re-checks the minisign signature, verifies the ML-DSA signature, and only then installs. A missing or bad ML-DSA signature aborts the update and keeps the installed version.

The manifest carries both signatures per platform: `signature` (minisign) and `mldsa_signature` (ML-DSA). The gates fail closed: an artifact without both signatures never installs.

### D6. UI states and entry points

- **Startup check**: the app checks at launch if the last check is older than 24 hours. The check runs in the background and does not block startup. No setting is needed for the check itself.
- **App menu**: a native menu item. Menus are native Tauri menus, per `AGENTS.md`. No HTML imitation. The label changes with the state:

| State | Menu label (i18n key) |
|---|---|
| `idle` / `upToDate` | `updates.menu.checkNow` — "Check for Updates…" |
| `available` | `updates.menu.download` — "Download Update" |
| `downloading` | `updates.menu.downloading` — progress, disabled (the plugin does not support aborting a download) |
| `readyToInstall` | `updates.menu.restartToUpdate` — "Restart to Update" |
| `forced` | `updates.menu.restartToUpdate` — shown as the active item, with a note |
| `error` | `updates.menu.checkNow` — the previous error shows in Settings only |

- **Settings screen** (from `[[Settings]]`): a section "Updates" with the current version, the build date, the checkbox `updates.autoDownload`, and the same primary button per state.
- **Auto-download**: when `updates.autoDownload` is on, the app downloads and installs a new version as soon as it detects one, without a prompt. The running version keeps working. The new version starts on the next restart. The menu shows `readyToInstall` so the user can also restart at once.
- **Forced state**: when the kill switch applies (D8), the menu shows the update, and Settings shows the kill-switch message. The user can still postpone a restart, but the message stays until they update.

All strings go through i18n (ru/en/cs). States are a discriminated union in the store, so the UI cannot render an impossible combination.

### D7. Safety rules

1. Verify the minisign signature before install. On failure: abort, keep the old version, show `error`.
2. Do not modify local data during an update. SQLite, migrations, and profile stay untouched.
3. Relaunch through the Tauri process API only. Do not spawn shell commands.
4. One check per launch at most. Store the last check time to avoid loops.
5. The update module must not hold network or install logic in `packages/core`. Effects stay at the boundary.

### D8. Kill switch — reserved from day one

The manifest carries a policy object. It is empty at first; the schema exists from day one.

```json
{
  "version": "2026.1218.421",
  "pub_date": "2026-12-18T01:30:00Z",
  "build_date": "2026-12-18",
  "commit": "a1b2c3d",
  "notes": "…",
  "kill_switch": {
    "min_version": "2026.0501.300",
    "mandatory": true,
    "message": "Version 2026.0430.298 has a data-loss bug. Update now."
  },
  "platforms": { "darwin-aarch64": { … }, "darwin-x86_64": { … } }
}
```

- Core rule: if `min_version` is present and the current version is lower, the state becomes `forced`. If `mandatory` is true, the auto-download setting is ignored and the download starts at once.
- The `message` field carries a translation key, not raw text, so the note renders through i18n.
- The kill switch applies only when the app can read the manifest. An offline user keeps the old version. We accept this limit.
- To release a kill switch, we publish a new `latest.json` with a lower or empty `min_version`. The build itself does not need to change.

## How the download and replacement work

This section answers the question "what actually happens on disk".

**The update is always the full bundle.** The archive holds the complete app: the compiled Rust binary, the resources, and the web assets. We never update the JS assets alone. A JS-only update would break the match between the frontend and the native commands, and the code signature would not cover both sides. The price is a full download of a few tens of megabytes; this is acceptable for a desktop app and keeps one code path.

1. The adapter asks the plugin for an update. The plugin fetches `latest.json` over HTTPS from the GitHub Release URL.
2. The core rule compares the manifest version with the current version. If the manifest version is higher, the state becomes `available` (or `forced`).
3. The user confirms, or `updates.autoDownload` is on. The plugin downloads the archive, for example `Abrys.app.tar.gz`, into a temporary directory.
4. The plugin verifies the minisign signature of the archive against the public key in the app config. A mismatch stops the flow. The installed app is not touched.
5. The plugin unpacks the archive. The archive holds a complete `Abrys.app` bundle.
6. The plugin replaces the current bundle in place: it moves the old `Abrys.app` aside and puts the new bundle at the same path. The running process keeps its loaded binary in memory, so the current session is not interrupted.
7. When the user clicks "Restart to Update", or on the next launch, the Tauri process API restarts the process. macOS executes the new binary from the same path. The signature is the same, so the keychain does not re-prompt.

For us, steps 1 to 6 are the plugin. Our adapter starts them and reports progress and errors. This is also why the adapter is thin: the platform code already handles archive handling, signature verification, and bundle replacement.

If we ever need to replace the plugin, the `UpdateBackend` contract stays. A new adapter must implement the same three functions and the same events.

## CI changes (`.github/workflows/build.yml`)

The nightly job gains steps:

1. Import the self-signed certificate from secrets into a temporary keychain.
2. Build with `APPLE_SIGNING_IDENTITY` and updater signing (`TAURI_SIGNING_PRIVATE_KEY`).
3. Compose `latest.json` with URLs and signatures for `darwin-aarch64`. Intel stays out of scope; adding `darwin-x86_64` is a manifest entry, not a code change.
4. Create the GitHub Release for the run, upload the artifacts and the manifest, and mark it as the latest release.
5. Record the run number, the build date, and the commit SHA in the manifest.
6. Optional, later: the kill-switch fields stay off until we need them.

Push builds and manual builds publish to the latest release only when they succeed.

## File changes

| Path | Change |
|---|---|
| `apps/desktop/src-tauri/tauri.conf.json` | `createUpdaterArtifacts: true`, `plugins.updater` |
| `apps/desktop/src-tauri/Cargo.toml` | `tauri-plugin-updater` dependency |
| `apps/desktop/src-tauri/src/lib.rs` | Register the plugin |
| `apps/desktop/src/platform/updates.ts` | Adapter over the plugin (new) |
| `packages/core/src/updates/*` | `UpdateService`, `UpdateBackend` contract, semver compare, kill-switch policy (new) |
| `apps/desktop/src/stores/*` | Update state store (new) |
| `apps/desktop/src/i18n/*.json` | `updates.*` strings |
| `.github/workflows/build.yml` | Signing, manifest, release publish |
| `README.md` | Download instructions, first-launch approval steps |
| `docs/spec/` | Update this note and related notes after approval |

## Windows plan (later, same contract)

The contract stays. The adapter and the CI change:

- Build `nsis` and `msi` targets on a `windows-latest` runner.
- Sign with one Authenticode certificate for all builds. SmartScreen reputation depends on a stable certificate. We decide later between a paid certificate and the same self-signed approach with its own first-launch approval step.
- `latest.json` gains `windows-x86_64` entries. The same manifest serves both platforms.
- Notarization has no equivalent. The code signature is the only trust anchor.

## PR plan (small PRs, one concern each)

1. **PR A — stable code signature in CI.** Self-signed certificate secrets, keychain import, signed DMG. Verify the signature with `codesign` and record the certificate identity.
2. **PR B — updater keys and manifest.** Minisign keys, `createUpdaterArtifacts`, `latest.json` composition, publish to the GitHub Release.
3. **PR C — core update logic.** `UpdateBackend` contract, `UpdateService` state machine, semver compare, kill-switch policy. Unit tests with a fake backend.
4. **PR D — adapter, menu, and UI.** `platform/updates.ts`, native menu item, Settings section, i18n. E2E with the mock backend.
5. **PR E — Windows channel** (after macOS is proven). Signing, targets, manifest entries.

## Acceptance tests

- `UpdateService` transitions: idle → checking → available → downloading → readyToInstall; error paths return to a safe state. No network.
- A manifest with a lower version yields `upToDate`.
- Versions of the scheme `2026.<MMDD>.<run-number>` sort in build order, including across a year boundary. A four-part version string is rejected with a clear error.
- A manifest with a bad signature aborts the download; the installed version stays.
- A manifest with `kill_switch.min_version` above the current version yields `forced`, and `mandatory` starts the download without a prompt.
- The daily check runs only when the last check is older than 24 hours.
- With `updates.autoDownload` on, the flow reaches `readyToInstall` without user input; the version change applies after restart.
- The browser demo renders all states with the mock backend, and no real request leaves the app.
- CI artifacts: the DMG passes `codesign --verify --deep --strict`; `latest.json` contains valid signatures for both Darwin targets.
- After an update on macOS: `codesign -dv` shows the same certificate identity before and after; keychain access does not re-prompt.

## Risks and trade-offs

| Risk | Response |
|---|---|
| Gatekeeper warns on the first install; the app is not notarized | Document the one-time approval in the README. In-app updates do not trigger it. |
| The P12 or the minisign key is lost | Back both up as repository secrets. A new certificate changes the identity and resets user approvals. |
| A nightly can be broken and install to many users | Updates install on the next restart, not in the middle of work. The kill switch moves users to the next good build. |
| Many users pull `latest.json` from GitHub | GitHub Releases is acceptable for an open-source project. Add a CDN only if download counts demand it. |
| The self-signed certificate expires | Set a long validity (for example, 10 years) and add a renewal reminder to `docs/PROGRESS.md`. |

## Resolved decisions

1. Repository: `harakhovich/marginalia` (the remote of record).
2. The owner generates and holds the self-signed certificate and the minisign keys; both go into GitHub Secrets. `docs/RELEASE.md` documents the procedure.
3. Default `updates.autoDownload`: off. The startup check runs regardless.
4. Version scheme: `2026.<MMDD>.<run-number>`.
5. Milestone: M20 "Release and Updates"; M19 scope stays as written.

---

Related: [[Non-functional Requirements]] · [[Security and Privacy]] · [[ADR-024 Monorepo with Bun Workspaces]] · ↑ [[Home]]
