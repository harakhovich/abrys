# Release and Updates

How Abrys ships stable nightly builds and how the app updates itself.
The design lives in `docs/spec/15 Decisions/ADR-026 Auto-Update and Release Channels.md` and milestone `docs/spec/14 Milestones/M20 Release and Updates.md`.

## What happens in CI

`(.github/workflows/build.yml)`:

1. Builds an Apple Silicon (arm64) macOS DMG on push to `main`, on demand, and nightly at 01:00 UTC when commits exist in the last 24 hours.
2. Sets the version to `2026.<MMDD>.<run-number>` (for example `2026.1218.421`).
3. When the signing secrets exist: imports the code-signing certificate, signs the bundle, produces the updater archive `Abrys.app.tar.gz` with its `.sig` file (minisign, Ed25519) and its `.mldsa.sig` file (ML-DSA-65), composes `latest.json`, and publishes everything as the latest GitHub Release.
4. When the secrets do not exist: the build stays artifact-only (ad-hoc signed, stored in Actions Artifacts) and CI stays green.

On a public repository, GitHub Actions minutes are free, including macOS runners.

## One-time setup (repository owner)

### 1. Code-signing certificate (stable identity)

A self-signed certificate keeps the signature identity stable, so the macOS keychain and permission grants survive updates. No Apple Developer Program is required.

```bash
# 1. Create a certificate-signing request and a self-signed codesigning certificate.
openssl req -newkey rsa:4096 -nodes -keyout abrys.key -out abrys.csr \
  -subj "/CN=Abrys/O=Abrys/C=US" -days 3650

openssl x509 -req -in abrys.csr -signkey abrys.key -days 3650 \
  -out abrys.crt -extfile <(echo "basicConstraints=critical,CA:FALSE" \
  && echo "keyUsage=digitalSignature" && echo "extendedKeyUsage=codesigning")

# 2. Pack the certificate and the key into a P12.
openssl pkcs12 -export -out abrys.p12 -inkey abrys.key -in abrys.crt \
  -password pass:<your-password>

# 3. Import it once into your local keychain and trust it for code signing:
security import abrys.p12 -k ~/Library/Keychains/login.keychain-db -P <your-password>
# Keychain Access: find the "Abrys" certificate → Get Info → Trust → Code Signing: Always Trust.
```

A Keychain Access self-signed certificate (Certificate Assistant → Certificate Authority → Create) works too; any path is fine as long as the certificate is trusted for code signing and has one stable identity.

Add these repository secrets (`Settings → Secrets and variables → Actions`):

| Secret | Value |
|---|---|
| `MACOS_CERTIFICATE_P12` | base64 of the P12: `base64 -i abrys.p12 \| pbcopy` |
| `MACOS_CERTIFICATE_PASSWORD` | the P12 export password |

Keep a backup of the P12. A new certificate is a new identity: users would re-approve permissions once.

### 2. Update package signature (minisign)

The updater verifies the archive with an Ed25519 key pair independent of the code signature.

```bash
bunx tauri signer generate -w abrys-updates.key --password <your-password>
```

Add these repository secrets:

| Secret | Value |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | full content of `abrys-updates.key` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | the password (may be empty) |

The public key is already committed in `apps/desktop/src-tauri/tauri.updater.conf.json`. Keep a backup of the private key; without it no release can ship updates.

### 3. Update package signature (lattice gate, ML-DSA-65)

The archive is verified twice before install: by the minisign (Ed25519) key above and by an ML-DSA-65 key (FIPS 204, post-quantum). The Rust gate in `apps/desktop/src-tauri/src/updates_gate.rs` verifies both before replacing the bundle.

```bash
openssl genpkey -algorithm mldsa65 -out abrys-updates.mldsa.key
openssl pkey -in abrys-updates.mldsa.key -pubout -outform DER -out abrys-updates.mldsa.pub
```

Add this repository secret:

| Secret | Value |
|---|---|
| `UPDATES_MLDSA_PRIVATE_KEY` | full content of `abrys-updates.mldsa.key` (PEM) |

The public key is compiled into the app (`src/updates_gate.rs`). The CI finds an OpenSSL that supports ML-DSA by probing `genpkey -algorithm mldsa65`; Homebrew `openssl@3` (3.5+) provides it on the runners. ML-DSA is a one-shot algorithm, so the signing uses `openssl pkeyutl -sign -rawin`, not `openssl dgst`. Keep a backup of the private key; without it no release can ship updates.

### 4. Verify

Run the "Desktop builds" workflow manually (`workflow_dispatch`). With the secrets in place the run summary shows a public release with `latest.json`, and the DMG passes `codesign --verify --deep --strict`.

## First launch on macOS (user-facing)

The app is not notarized, so Gatekeeper asks once on the first install:

- Right-click the app in Finder → Open, or
- System Settings → Privacy & Security → Open Anyway.

After that one approval, later in-app updates do not trigger Gatekeeper, because the update flow does not set the quarantine flag and the signature identity stays the same.

## User-facing update flow

- The app checks for updates at startup when the last check is older than 24 hours.
- The native app menu (on macOS) shows "Check for Updates…", then "Download Update", then "Restart to Update".
- Settings → Updates shows the same state plus the current version and the "Download updates automatically" checkbox. With the checkbox on, a new version is downloaded and installed on its own; it starts on the next restart.
- `latest.json` may carry a kill switch (`min_version`, `mandatory`, and an i18n `message`). It is empty until needed (ADR-026 D8).

## Windows (later)

The same contract. The adapter and the CI gain `windows-x86_64` entries, `nsis`/`msi` targets, and one stable Authenticode certificate. See ADR-026 for the plan.
