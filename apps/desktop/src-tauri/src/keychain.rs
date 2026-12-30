// OS keychain via keyring (macOS Keychain, Windows Credential Manager, Linux Secret Service).
// Secrets are never logged and never written to SQLite.
// CI builds with `--features memory-keychain` so tests do not need a Secret Service daemon.
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};

const SERVICE: &str = "abrys";
const DEV_SERVICE: &str = "abrys-dev";

/// Secrets saved before the rename stay readable until they are overwritten or deleted.
#[cfg(not(feature = "memory-keychain"))]
const LEGACY_SERVICE: &str = "marginalia";

/// Dev builds must not read or overwrite the credentials of the installed app.
/// The bundle identifier alone decides which keychain service this build uses.
fn profile_service(identifier: &str) -> &'static str {
    if identifier.ends_with(".dev") {
        DEV_SERVICE
    } else {
        SERVICE
    }
}

#[derive(Debug, thiserror::Error)]
pub enum SecretError {
    #[cfg(not(feature = "memory-keychain"))]
    #[error("keychain error: {0}")]
    Keyring(String),
    #[error("invalid account name")]
    InvalidAccount,
    #[error("keychain cache unavailable")]
    CacheUnavailable,
}

// Keep secrets only in process memory after the first successful OS read.
// Hold the lock through the operation so concurrent model requests do not open
// multiple authorization dialogs. Failed reads/writes never populate the cache.
#[derive(Default)]
struct SecretCache(Mutex<HashMap<String, Option<String>>>);

impl SecretCache {
    fn get(
        &self,
        account: &str,
        load: impl FnOnce() -> Result<Option<String>, SecretError>,
    ) -> Result<Option<String>, SecretError> {
        let mut values = self.0.lock().map_err(|_| SecretError::CacheUnavailable)?;
        if let Some(value) = values.get(account) {
            return Ok(value.clone());
        }
        let value = load()?;
        values.insert(account.to_string(), value.clone());
        Ok(value)
    }

    fn update(
        &self,
        account: &str,
        value: Option<&str>,
        save: impl FnOnce() -> Result<(), SecretError>,
    ) -> Result<(), SecretError> {
        let mut values = self.0.lock().map_err(|_| SecretError::CacheUnavailable)?;
        save()?;
        values.insert(account.to_string(), value.map(str::to_string));
        Ok(())
    }
}

fn cache() -> &'static SecretCache {
    static CACHE: OnceLock<SecretCache> = OnceLock::new();
    CACHE.get_or_init(SecretCache::default)
}

impl serde::Serialize for SecretError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

fn validate(account: &str) -> Result<(), SecretError> {
    let ok = account.len() <= 128
        && account
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '_' | '.'));
    if ok {
        Ok(())
    } else {
        Err(SecretError::InvalidAccount)
    }
}

#[cfg(not(feature = "memory-keychain"))]
mod store {
    use super::{SecretError, LEGACY_SERVICE, SERVICE};
    use keyring::v1::{Entry, Error};

    fn entry(service: &str, account: &str) -> Result<Entry, SecretError> {
        Entry::new(service, account).map_err(|e| SecretError::Keyring(e.to_string()))
    }

    fn read(service: &str, account: &str) -> Result<Option<String>, SecretError> {
        match entry(service, account)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(SecretError::Keyring(e.to_string())),
        }
    }

    pub fn set(service: &str, account: &str, secret: &str) -> Result<(), SecretError> {
        entry(service, account)?
            .set_password(secret)
            .map_err(|e| SecretError::Keyring(e.to_string()))
    }

    pub fn get(service: &str, account: &str) -> Result<Option<String>, SecretError> {
        if let Some(value) = read(service, account)? {
            return Ok(Some(value));
        }
        // The pre-rename entry belongs to the release service only. Dev builds
        // stay isolated and start with an empty keychain.
        if service != SERVICE {
            return Ok(None);
        }
        let Some(value) = read(LEGACY_SERVICE, account)? else {
            return Ok(None);
        };
        // Best effort: the legacy entry is removed when the secret is deleted.
        if let Ok(entry) = entry(service, account) {
            let _ = entry.set_password(&value);
        }
        Ok(Some(value))
    }

    pub fn delete(service: &str, account: &str) -> Result<(), SecretError> {
        let mut names = vec![service];
        if service == SERVICE {
            names.push(LEGACY_SERVICE);
        }
        for name in names {
            match entry(name, account)?.delete_credential() {
                Ok(()) | Err(Error::NoEntry) => {}
                Err(e) => return Err(SecretError::Keyring(e.to_string())),
            }
        }
        Ok(())
    }
}

#[cfg(feature = "memory-keychain")]
mod store {
    use super::SecretError;
    use std::{
        collections::HashMap,
        sync::{Mutex, OnceLock},
    };

    fn map() -> &'static Mutex<HashMap<String, String>> {
        static MEMORY: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
        MEMORY.get_or_init(|| Mutex::new(HashMap::new()))
    }

    pub fn set(_service: &str, account: &str, secret: &str) -> Result<(), SecretError> {
        map()
            .lock()
            .expect("keychain mutex")
            .insert(account.to_string(), secret.to_string());
        Ok(())
    }

    pub fn get(_service: &str, account: &str) -> Result<Option<String>, SecretError> {
        Ok(map().lock().expect("keychain mutex").get(account).cloned())
    }

    pub fn delete(_service: &str, account: &str) -> Result<(), SecretError> {
        map().lock().expect("keychain mutex").remove(account);
        Ok(())
    }
}

#[tauri::command]
pub fn secret_set(
    app: tauri::AppHandle,
    account: String,
    secret: String,
) -> Result<(), SecretError> {
    validate(&account)?;
    let service = profile_service(&app.config().identifier);
    cache().update(&account, Some(&secret), || {
        store::set(service, &account, &secret)
    })
}

#[tauri::command]
pub fn secret_get(app: tauri::AppHandle, account: String) -> Result<Option<String>, SecretError> {
    validate(&account)?;
    let service = profile_service(&app.config().identifier);
    cache().get(&account, || store::get(service, &account))
}

#[tauri::command]
pub fn secret_delete(app: tauri::AppHandle, account: String) -> Result<(), SecretError> {
    validate(&account)?;
    let service = profile_service(&app.config().identifier);
    cache().update(&account, None, || store::delete(service, &account))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dev_builds_use_a_separate_keychain_service() {
        assert_eq!(profile_service("app.abrys.desktop"), "abrys");
        assert_eq!(profile_service("app.abrys.desktop.dev"), "abrys-dev");
    }

    #[cfg(feature = "memory-keychain")]
    #[test]
    fn roundtrip() {
        let service = profile_service("app.abrys.desktop");
        store::set(service, "provider:azure-1", "k").unwrap();
        assert_eq!(
            store::get(service, "provider:azure-1").unwrap().as_deref(),
            Some("k")
        );
        store::delete(service, "provider:azure-1").unwrap();
        assert_eq!(store::get(service, "provider:azure-1").unwrap(), None);
        assert!(validate("../etc").is_err());
    }

    #[test]
    fn reads_once_per_account_including_missing_credentials() {
        let cache = SecretCache::default();
        let reads = std::cell::Cell::new(0);
        for _ in 0..3 {
            assert_eq!(
                cache
                    .get("provider:a", || {
                        reads.set(reads.get() + 1);
                        Ok(Some("test-key".into()))
                    })
                    .unwrap()
                    .as_deref(),
                Some("test-key")
            );
            assert_eq!(
                cache
                    .get("provider:b", || {
                        reads.set(reads.get() + 1);
                        Ok(None)
                    })
                    .unwrap(),
                None
            );
        }
        assert_eq!(reads.get(), 2);
    }

    #[test]
    fn writes_and_deletes_update_cached_values_only_on_success() {
        let cache = SecretCache::default();
        cache.update("provider:a", Some("old"), || Ok(())).unwrap();
        assert!(cache
            .update("provider:a", Some("bad"), || Err(
                SecretError::InvalidAccount
            ))
            .is_err());
        assert_eq!(
            cache
                .get("provider:a", || panic!("must use cache"))
                .unwrap()
                .as_deref(),
            Some("old")
        );
        cache.update("provider:a", Some("new"), || Ok(())).unwrap();
        assert_eq!(
            cache
                .get("provider:a", || panic!("must use cache"))
                .unwrap()
                .as_deref(),
            Some("new")
        );
        cache.update("provider:a", None, || Ok(())).unwrap();
        assert_eq!(
            cache
                .get("provider:a", || panic!("must use cache"))
                .unwrap(),
            None
        );
    }

    #[test]
    fn failed_reads_can_be_retried() {
        let cache = SecretCache::default();
        assert!(cache
            .get("provider:a", || Err(SecretError::InvalidAccount))
            .is_err());
        assert_eq!(
            cache
                .get("provider:a", || Ok(Some("test-key".into())))
                .unwrap()
                .as_deref(),
            Some("test-key")
        );
    }
}
