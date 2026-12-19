use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use hybrid_array::Array;
use ml_dsa::{MlDsa65, Signature, VerifyingKey};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri_plugin_updater::UpdaterExt;

/// ML-DSA-65 public key (SPKI DER, base64) generated with
/// `openssl genpkey -algorithm mldsa65` (ADR-026 D5: the lattice verification gate).
/// The raw key is the last 1952 bytes of the DER.
const MLDSA_PUBLIC_KEY: &str = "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";

/// Size of the raw ML-DSA-65 verifying key (FIPS 204).
const MLDSA_VK_SIZE: usize = 1952;
/// Size of the raw ML-DSA-65 signature (FIPS 204).
const MLDSA_SIG_SIZE: usize = 3309;

/// Progress events for the update download, mirroring the updater plugin events.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "event")]
pub enum UpdateDownloadEvent {
    Started {
        content_length: Option<u64>,
    },
    Progress {
        chunk_length: usize,
    },
    Finished,
}

/// Downloads the newest update, verifies both signatures, and installs it.
///
/// Gate 1 is the minisign (Ed25519) verification the updater plugin performs.
/// Gate 2 is our ML-DSA-65 check of the same archive before anything is installed.
/// The app must be restarted afterwards; relaunch goes through `tauri-plugin-process`.
#[tauri::command]
pub async fn download_and_install_verified(
    app: tauri::AppHandle,
    on_event: Channel<UpdateDownloadEvent>,
) -> Result<(), String> {
    let updater = app
        .updater()
        .map_err(|error| format!("updater is unavailable: {error}"))?;
    let update = updater
        .check()
        .await
        .map_err(|error| format!("updater check failed: {error}"))?;
    let Some(update) = update else {
        return Err("the update is no longer offered".into());
    };

    // The lattice signature is part of the same manifest entry as the minisign one.
    let lattice_signature = manifest_lattice_signature(&update.raw_json, &update.target)
        .ok_or_else(|| "the update is not signed with the ML-DSA key".to_string())?;

    let mut started = false;
    let bytes = update
        .download(
            |chunk_length, content_length| {
                if !started {
                    started = true;
                    let _ = on_event.send(UpdateDownloadEvent::Started { content_length });
                }
                let _ = on_event.send(UpdateDownloadEvent::Progress { chunk_length });
            },
            || {
                let _ = on_event.send(UpdateDownloadEvent::Finished);
            },
        )
        .await
        .map_err(|error| format!("update download failed: {error}"))?;

    // Gate 1: Ed25519 minisign, the same check the plugin performs before install.
    update
        .verify(&bytes)
        .map_err(|error| format!("the update failed the minisign signature check: {error}"))?;

    // Gate 2: ML-DSA-65 lattice signature over the same archive.
    verify_lattice_signature(&bytes, &lattice_signature, MLDSA_PUBLIC_KEY)
        .map_err(|error| format!("the update failed the lattice signature check: {error}"))?;

    // macOS replaces the bundle in place; the running process is not interrupted.
    update
        .install(&bytes)
        .map_err(|error| format!("failed to install the update: {error}"))
}

fn manifest_lattice_signature(raw_json: &serde_json::Value, target: &str) -> Option<String> {
    let platforms = raw_json.get("platforms")?;
    let entry = platforms.get(target).or_else(|| {
        platforms
            .as_object()?
            .iter()
            .find(|(name, _)| name.starts_with("darwin-"))
            .map(|(_, value)| value)
    })?;
    entry.get("mldsa_signature")?.as_str().map(str::to_string)
}

pub(crate) fn verify_lattice_signature(
    bytes: &[u8],
    signature: &str,
    public_key: &str,
) -> Result<(), String> {
    let key_der = BASE64
        .decode(public_key)
        .map_err(|error| format!("invalid lattice public key: {error}"))?;
    if key_der.len() < MLDSA_VK_SIZE {
        return Err("lattice public key is too short".into());
    }
    let mut key_bytes = [0u8; MLDSA_VK_SIZE];
    key_bytes.copy_from_slice(&key_der[key_der.len() - MLDSA_VK_SIZE..]);
    let encoded_key = Array::from(key_bytes);
    let verifying_key = VerifyingKey::<MlDsa65>::decode(&encoded_key);

    let sig_bytes = BASE64
        .decode(signature)
        .map_err(|error| format!("invalid lattice signature: {error}"))?;
    let sig_bytes: [u8; MLDSA_SIG_SIZE] = sig_bytes
        .try_into()
        .map_err(|_| "lattice signature has an unexpected length".to_string())?;
    let encoded_signature = Array::from(sig_bytes);
    let decoded = Signature::<MlDsa65>::decode(&encoded_signature)
        .ok_or("lattice signature is malformed")?;

    if verifying_key.verify_with_context(bytes, b"", &decoded) {
        Ok(())
    } else {
        Err("lattice verification failed".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ml_dsa::{Keypair, Seed, SigningKey};

    /// A throwaway test-only keypair; the release key never enters the repository.
    #[test]
    fn lattice_signature_round_trip_and_rejection() {
        let signing_key = SigningKey::<MlDsa65>::from_seed(&Seed::from([7u8; 32]));
        let verifying_key = signing_key.verifying_key();
        let signature = signing_key.expanded_key().sign_deterministic(b"update archive", b"").unwrap();

        let public_key = BASE64.encode(verifying_key.encode().as_slice());
        let signature_b64 = BASE64.encode(signature.encode().as_slice());

        assert!(verify_lattice_signature(b"update archive", &signature_b64, &public_key).is_ok());
        assert!(verify_lattice_signature(b"tampered archive", &signature_b64, &public_key).is_err());
        assert!(verify_lattice_signature(b"update archive", "bm90LWEtc2ln", &public_key).is_err());
    }

    /// Interop check with an OpenSSL-produced signature: set
    /// `MLDSA_TEST_PUB` (base64 DER), `MLDSA_TEST_SIG` (base64 signature) and
    /// `MLDSA_TEST_FILE` (the signed file) to run it. Skipped otherwise.
    #[test]
    fn lattice_signature_accepts_openssl_output() {
        let (Ok(public_key), Ok(signature), Ok(path)) = (
            std::env::var("MLDSA_TEST_PUB"),
            std::env::var("MLDSA_TEST_SIG"),
            std::env::var("MLDSA_TEST_FILE"),
        ) else {
            return;
        };
        let bytes = std::fs::read(path).expect("test file must exist");
        assert!(verify_lattice_signature(&bytes, &signature, &public_key).is_ok());
    }
}
