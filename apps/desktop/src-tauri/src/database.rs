use sqlx::{
    migrate::{Migration, MigrationType, Migrator},
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    SqlitePool,
};
use std::{
    borrow::Cow,
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tauri::{
    plugin::{Builder as PluginBuilder, TauriPlugin},
    AppHandle, Manager, Runtime, State, WebviewWindow,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_sql::{DbInstances, DbPool};
use tokio::sync::OwnedMutexGuard;

/// Connection string shared by the plugin, the Rust layer and the frontend.
pub const DATABASE_URL: &str = "sqlite:abrys.db";

const LEGACY_IDENTIFIER: &str = "app.marginalia.desktop";
const LEGACY_STORAGE: [(&str, &str); 4] = [
    ("marginalia.db", "abrys.db"),
    ("marginalia.db-wal", "abrys.db-wal"),
    ("marginalia.db-shm", "abrys.db-shm"),
    ("blobs", "blobs"),
];

/// SQL statements in one JS transaction cross IPC separately. Keep all windows
/// outside the shared connection until the current operation releases it.
#[derive(Default)]
pub struct DatabaseAccess {
    gate: Arc<tokio::sync::Mutex<()>>,
    windows: Mutex<DatabaseWindows>,
}

#[derive(Default)]
struct DatabaseWindows {
    epochs: HashMap<String, u64>,
    next_lease: u64,
    owner: Option<DatabaseOwner>,
}

struct DatabaseOwner {
    label: String,
    lease: u64,
    permit: OwnedMutexGuard<()>,
}

impl DatabaseAccess {
    fn windows(&self) -> std::sync::MutexGuard<'_, DatabaseWindows> {
        self.windows
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }

    async fn acquire(&self, label: String, is_open: impl FnOnce() -> bool) -> Result<u64, String> {
        let epoch = self.windows().epochs.get(&label).copied();
        let permit = Arc::clone(&self.gate).lock_owned().await;
        let open = is_open();
        let mut windows = self.windows();
        if !open || windows.epochs.get(&label).copied() != epoch {
            return Err("Window changed before database access".into());
        }
        windows.next_lease += 1;
        let lease = windows.next_lease;
        windows.owner = Some(DatabaseOwner {
            label,
            lease,
            permit,
        });
        Ok(lease)
    }

    fn release(&self, label: &str, lease: u64) -> Option<OwnedMutexGuard<()>> {
        let mut windows = self.windows();
        if windows
            .owner
            .as_ref()
            .is_some_and(|owner| owner.label == label && owner.lease == lease)
        {
            windows.owner.take().map(|owner| owner.permit)
        } else {
            None
        }
    }

    fn invalidate_page(&self, label: &str) -> Option<OwnedMutexGuard<()>> {
        let mut windows = self.windows();
        *windows.epochs.entry(label.to_owned()).or_default() += 1;
        if windows
            .owner
            .as_ref()
            .is_some_and(|owner| owner.label == label)
        {
            windows.owner.take().map(|owner| owner.permit)
        } else {
            None
        }
    }
}

#[tauri::command]
pub async fn lock_database(
    window: WebviewWindow,
    access: State<'_, DatabaseAccess>,
) -> Result<u64, String> {
    let label = window.label().to_owned();
    access
        .acquire(label.clone(), || {
            window.app_handle().get_webview_window(&label).is_some()
        })
        .await
}

#[tauri::command]
pub fn unlock_database(window: WebviewWindow, access: State<'_, DatabaseAccess>, lease: u64) {
    access.release(window.label(), lease);
}

#[tauri::command]
pub async fn reset_database(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the main window can reset the database".into());
    }
    let app = window.app_handle();
    let access = app.state::<DatabaseAccess>();
    let _permit = access.gate.lock().await;
    replace_database(&app.state::<DbInstances>()).await?;
    for (label, viewer) in app.webview_windows() {
        if label != window.label() {
            let _ = viewer.close();
        }
    }
    Ok(())
}

async fn replace_database(instances: &DbInstances) -> Result<(), String> {
    let mut databases = instances.0.write().await;
    let Some(DbPool::Sqlite(pool)) = databases.get_mut(DATABASE_URL) else {
        return Err("Local database is not open".into());
    };
    let options = (*pool.connect_options()).clone();
    let path = options.get_filename();
    let staged = path.with_extension("db.reset");
    match std::fs::remove_file(&staged) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    let fresh = pool_options()
        .connect_with(
            SqliteConnectOptions::new()
                .filename(&staged)
                .create_if_missing(true),
        )
        .await
        .map_err(|error| error.to_string())?;
    let migrated = migrator().run(&fresh).await;
    fresh.close().await;
    migrated.map_err(|error| error.to_string())?;

    pool.close().await;
    // Stage and migrate first, then replace the old file in a single filesystem operation.
    // On rename failure the old database is still at the same path.
    let replaced = std::fs::rename(staged, path);
    *pool = pool_options().connect_lazy_with(options.create_if_missing(false));
    replaced.map_err(|error| error.to_string())
}

// Keep the SQLx history that the SQL plugin created in earlier releases.
fn migrator() -> Migrator {
    Migrator {
        migrations: Cow::Owned(
            crate::migrations()
                .into_iter()
                .map(|migration| {
                    Migration::new(
                        migration.version,
                        migration.description.into(),
                        MigrationType::ReversibleUp,
                        // The migration SQL is a compile-time constant; SqlStr keeps it zero-copy.
                        sqlx::SqlStr::from_static(migration.sql),
                        false,
                    )
                })
                .collect(),
        ),
        ..Migrator::DEFAULT
    }
}

async fn upgrade(
    pool: &SqlitePool,
    mut confirm: impl FnMut(&str, Option<String>) -> bool,
) -> Result<bool, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let legacy: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_memory')",
    )
    .fetch_one(&mut *tx)
    .await?;
    if legacy
        && sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM _sqlx_migrations WHERE version=13)",
        )
        .fetch_one(&mut *tx)
        .await?
    {
        return Err(sqlx::Error::Protocol(
            "Inconsistent migration history".into(),
        ));
    }
    if legacy
        && sqlx::query_scalar::<_, i64>("SELECT count(*) FROM project_memory")
            .fetch_one(&mut *tx)
            .await?
            > 0
    {
        let locale = sqlx::query_scalar("SELECT ui_locale FROM learner_profile LIMIT 1")
            .fetch_optional(&mut *tx)
            .await?;
        if !confirm("upgrade.removeMemory", locale) {
            tx.rollback().await?;
            return Ok(false);
        }
        sqlx::query("DELETE FROM project_memory")
            .execute(&mut *tx)
            .await?;
    }
    let knowledge_map: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='concept_maps')",
    )
    .fetch_one(&mut *tx)
    .await?;
    if knowledge_map
        && sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM _sqlx_migrations WHERE version=16)",
        )
        .fetch_one(&mut *tx)
        .await?
    {
        return Err(sqlx::Error::Protocol(
            "Inconsistent migration history".into(),
        ));
    }
    if knowledge_map
        && sqlx::query_scalar::<_, bool>(include_str!(
            "../../src/platform/knowledgeMapUserData.sql"
        ))
        .fetch_one(&mut *tx)
        .await?
    {
        let locale = sqlx::query_scalar("SELECT ui_locale FROM learner_profile LIMIT 1")
            .fetch_optional(&mut *tx)
            .await?;
        if !confirm("upgrade.removeKnowledgeMap", locale) {
            tx.rollback().await?;
            return Ok(false);
        }
        // Foreign keys are on: child rows cascade and chats.concept_id is set to NULL.
        sqlx::query("DELETE FROM concept_maps")
            .execute(&mut *tx)
            .await?;
    }
    migrator().run_direct(None, &mut *tx, false).await?;
    tx.commit().await?;
    Ok(true)
}

#[tauri::command]
pub async fn migrate_database(
    window: WebviewWindow,
    access: State<'_, DatabaseAccess>,
    locale: String,
) -> Result<(), String> {
    let _permit = access.gate.lock().await;
    let instances = window.state::<DbInstances>();
    let databases = instances.0.read().await;
    let Some(DbPool::Sqlite(pool)) = databases.get(DATABASE_URL) else {
        return Err("Local database is not open".into());
    };
    if window.label() != "main" {
        let version =
            sqlx::query_scalar::<_, i64>("SELECT max(version) FROM _sqlx_migrations WHERE success")
                .fetch_one(pool)
                .await
                .map_err(|error| error.to_string())?;
        return if crate::migrations()
            .last()
            .is_some_and(|step| step.version == version)
        {
            Ok(())
        } else {
            Err("Open the main window to upgrade the database".into())
        };
    }
    let mut cancelled = String::new();
    let ready = upgrade(pool, |key, saved| {
        let catalog = match saved.as_deref().unwrap_or(&locale) {
            "ru" => include_str!("../../src/i18n/ru.json"),
            "cs" => include_str!("../../src/i18n/cs.json"),
            _ => include_str!("../../src/i18n/en.json"),
        };
        let strings: serde_json::Value = serde_json::from_str(catalog).expect("Invalid UI catalog");
        cancelled = strings["upgrade.cancelled"].as_str().unwrap().to_owned();
        window
            .dialog()
            .message(strings[key].as_str().unwrap())
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancel)
            .blocking_show()
    })
    .await
    .map_err(|error| error.to_string())?;
    if ready {
        Ok(())
    } else {
        Err(cancelled)
    }
}

pub fn release_database_page(app: AppHandle, label: &str) {
    let Some(permit) = app.state::<DatabaseAccess>().invalidate_page(label) else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        let instances = app.state::<DbInstances>();
        let databases = instances.0.read().await;
        if let Some(DbPool::Sqlite(pool)) = databases.get(DATABASE_URL) {
            let _ = sqlx::query("ROLLBACK").execute(pool).await;
        }
        drop(permit);
    });
}

/// The TS driver sends BEGIN/statements/COMMIT in separate IPC calls. They must
/// all use the same connection, including after an idle period or a long session.
pub async fn configure(instances: &DbInstances) -> Result<(), sqlx::Error> {
    let mut instances = instances.0.write().await;
    for DbPool::Sqlite(pool) in instances.values_mut() {
        let replacement = single_connection_pool(pool).await?;
        let previous = std::mem::replace(pool, replacement);
        previous.close().await;
    }
    Ok(())
}

/// Startup runs before any window exists. A failed plugin initialization must be
/// visible as a native dialog: an unhandled error stops the app with no message.
pub fn report_startup_error(error: &tauri::Error) {
    let locale = sys_locale::get_locale().unwrap_or_default();
    let language = locale.split(['-', '_']).next().unwrap_or_default();
    let catalog = match language {
        "ru" => include_str!("../../src/i18n/ru.json"),
        "cs" => include_str!("../../src/i18n/cs.json"),
        _ => include_str!("../../src/i18n/en.json"),
    };
    let strings: serde_json::Value = serde_json::from_str(catalog).expect("Invalid UI catalog");
    let text = |key: &str| strings[key].as_str().unwrap_or_default().to_owned();
    let message = if error.to_string().contains("previously applied but is missing") {
        text("startup.database.newer")
    } else {
        text("startup.database.generic")
    };
    eprintln!("abrys: cannot start: {error}");
    rfd::MessageDialog::new()
        .set_title(text("startup.database.title"))
        .set_description(format!("{message}\n\n{error}"))
        .set_level(rfd::MessageLevel::Error)
        .show();
}

async fn single_connection_pool(pool: &SqlitePool) -> Result<SqlitePool, sqlx::Error> {
    pool_options()
        .connect_with((*pool.connect_options()).clone().foreign_keys(true))
        .await
}

fn pool_options() -> SqlitePoolOptions {
    SqlitePoolOptions::new()
        .max_connections(1)
        .min_connections(1)
        .max_lifetime(None)
        .idle_timeout(None)
}

/// Runs before the SQL plugin preloads `abrys.db`, so the renamed database is in place first.
pub fn legacy_storage_plugin<R: Runtime>() -> TauriPlugin<R> {
    PluginBuilder::<R>::new("abrys-legacy-storage")
        .setup(|app, _api| {
            migrate_legacy_storage(app);
            Ok(())
        })
        .build()
}

/// Move the database and blobs from the pre-rename app directory once.
/// Best-effort: a failed move leaves the legacy data untouched and must not block startup.
pub fn migrate_legacy_storage<R: Runtime>(app: &AppHandle<R>) {
    for dir in [
        app.path().app_config_dir().ok(),
        app.path().app_data_dir().ok(),
    ]
    .into_iter()
    .flatten()
    {
        let Some(parent) = dir.parent() else { continue };
        let legacy = parent.join(LEGACY_IDENTIFIER);
        if legacy == dir || !legacy.exists() {
            continue;
        }
        for (from, to) in LEGACY_STORAGE {
            let source = legacy.join(from);
            let target = dir.join(to);
            if !source.exists() || target.exists() {
                continue;
            }
            if let Err(error) =
                std::fs::create_dir_all(&dir).and_then(|()| std::fs::rename(&source, &target))
            {
                eprintln!("abrys: failed to migrate {}: {error}", source.display());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::SqliteConnectOptions;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn database_gate_releases_only_for_the_owner_and_skips_closed_windows() {
        tauri::async_runtime::block_on(async {
            let access = DatabaseAccess::default();
            let lease = access.acquire("main".into(), || true).await.unwrap();
            assert!(access.gate.try_lock().is_err());
            assert!(access.release("viewer", lease).is_none());
            assert!(access.gate.try_lock().is_err());
            let permit = access.invalidate_page("main").unwrap();
            assert!(access.gate.try_lock().is_err());
            drop(permit);
            assert!(access.acquire("closed".into(), || false).await.is_err());
            let next = access.acquire("main".into(), || true).await.unwrap();
            assert!(access.release("main", lease).is_none());
            drop(access.release("main", next));
            assert!(access.gate.try_lock().is_ok());
        });
    }

    #[test]
    fn empty_legacy_table_does_not_require_approval() {
        tauri::async_runtime::block_on(async {
            let pool = pool_options().connect("sqlite::memory:").await.unwrap();
            migrator().run_to(12, &pool).await.unwrap();
            assert!(upgrade(&pool, |_, _| panic!("no entries to remove"))
                .await
                .unwrap());
            assert_eq!(
                sqlx::query_scalar::<_, i64>(
                    "SELECT count(*) FROM sqlite_master WHERE name IN ('project_memory','idx_memory_project')"
                )
                .fetch_one(&pool)
                .await
                .unwrap(),
                0
            );
        });
    }

    #[test]
    fn upgrade_requires_consent_and_preserves_entries_on_migration_failure() {
        tauri::async_runtime::block_on(async {
            let pool = pool_options().connect("sqlite::memory:").await.unwrap();
            migrator().run_to(12, &pool).await.unwrap();
            sqlx::query("INSERT INTO settings VALUES ('ui.theme','\"dark\"')")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("INSERT INTO project_memory (id,kind,content,origin,created_at,updated_at) VALUES('1','fact','private','user','now','now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO learner_profile(id,display_name,ui_locale,created_at,updated_at) VALUES('default','Ada','cs','now','now')")
                .execute(&pool).await.unwrap();
            assert!(!upgrade(&pool, |key, locale| {
                assert_eq!(key, "upgrade.removeMemory");
                assert_eq!(locale.as_deref(), Some("cs"));
                false
            })
            .await
            .unwrap());
            // Simulate a damaged migration history after the user approves removal.
            sqlx::query("UPDATE _sqlx_migrations SET checksum = x'00' WHERE version = 12")
                .execute(&pool)
                .await
                .unwrap();
            assert!(upgrade(&pool, |_, _| true).await.is_err());
            assert_eq!(
                sqlx::query_scalar::<_, String>("SELECT content FROM project_memory")
                    .fetch_one(&pool)
                    .await
                    .unwrap(),
                "private"
            );
            let step = migrator();
            let original = step.iter().find(|step| step.version == 12).unwrap();
            sqlx::query("UPDATE _sqlx_migrations SET checksum = ? WHERE version = 12")
                .bind(original.checksum.as_ref())
                .execute(&pool)
                .await
                .unwrap();
            assert!(upgrade(&pool, |_, _| true).await.unwrap());
            assert!(upgrade(&pool, |_, _| panic!("duplicate prompt"))
                .await
                .unwrap());
            assert_eq!(
                sqlx::query_scalar::<_, i64>(
                    "SELECT count(*) FROM sqlite_master WHERE name='project_memory'"
                )
                .fetch_one(&pool)
                .await
                .unwrap(),
                0
            );
            assert_eq!(
                sqlx::query_scalar::<_, String>(
                    "SELECT value_json FROM settings WHERE key='ui.theme'"
                )
                .fetch_one(&pool)
                .await
                .unwrap(),
                "\"dark\""
            );
        });
    }

    #[test]
    fn seed_only_knowledge_map_does_not_require_approval() {
        tauri::async_runtime::block_on(async {
            let pool = pool_options().connect("sqlite::memory:").await.unwrap();
            migrator().run_to(15, &pool).await.unwrap();
            sqlx::query("INSERT INTO concept_maps VALUES ('seed-map','Algebra','algebra','seed',NULL,'now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO concepts VALUES ('seed-group','seed-map','group','{\"en\":\"Group\"}','{}','[]',NULL,'seed',NULL,'now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO concepts VALUES ('seed-ring','seed-map','ring','{\"en\":\"Ring\"}','{}','[]',NULL,'seed',NULL,'now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO concept_edges VALUES ('seed-edge','seed-map','seed-group','seed-ring','prerequisite_of','{}','seed',NULL,'now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO chats (id,title,last_activity_at,created_at,updated_at) VALUES ('c','Chat','now','now','now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO threads (id,chat_id,kind,created_at,updated_at) VALUES ('t','c','main','now','now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO messages (id,thread_id,role,content,created_at) VALUES ('m1','t','user','Hello','now')")
                .execute(&pool).await.unwrap();
            assert!(upgrade(&pool, |_, _| panic!("seed data must not prompt")).await.unwrap());
            assert_eq!(
                sqlx::query_scalar::<_, i64>("SELECT count(*) FROM sqlite_master WHERE name IN ('concept_maps','concepts','concept_edges','concept_sources','thread_concepts')")
                    .fetch_one(&pool).await.unwrap(),
                0
            );
            assert_eq!(
                sqlx::query_scalar::<_, String>("SELECT content FROM messages").fetch_one(&pool).await.unwrap(),
                "Hello"
            );
        });
    }

    #[test]
    fn knowledge_map_removal_requires_consent_and_preserves_data_on_decline() {
        tauri::async_runtime::block_on(async {
            let pool = pool_options().connect("sqlite::memory:").await.unwrap();
            migrator().run_to(15, &pool).await.unwrap();
            sqlx::query("INSERT INTO projects (id,title,created_at,updated_at) VALUES ('p','project','now','now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO materials (id,project_id,kind,title,status,created_at,updated_at) VALUES ('book','p','text','notes','ready','now','now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO chunks VALUES (1,'book','p',0,1,1,0,5,NULL,'group',1)")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO concept_maps VALUES ('seed-map','Algebra','algebra','seed',NULL,'now'),('extracted-map','Extracted','general','extracted',NULL,'now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO concepts VALUES ('seed-group','seed-map','group','{\"en\":\"Group\"}','{}','[]',NULL,'seed',NULL,'now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO concepts VALUES ('homo','extracted-map','homomorphism','{\"en\":\"Homomorphism\"}','{}','[]',NULL,'unverified',NULL,'now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO concept_edges VALUES ('user-edge','extracted-map','homo','seed-group','used_in','{}','unverified',NULL,'now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO chats (id,project_id,title,concept_id,last_activity_at,created_at,updated_at) VALUES ('c','p','Chat','homo','now','now','now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO threads (id,chat_id,kind,created_at,updated_at) VALUES ('t','c','main','now','now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO messages (id,thread_id,role,content,created_at) VALUES ('m1','t','user','Define a group.','now'),('m2','t','assistant','A group has an identity.','now')")
                .execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO concept_sources VALUES ('homo',1)").execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO thread_concepts VALUES ('t','homo')").execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO learner_profile(id,display_name,ui_locale,created_at,updated_at) VALUES('default','Ada','ru','now','now')")
                .execute(&pool).await.unwrap();
            assert!(!upgrade(&pool, |key, locale| {
                assert_eq!(key, "upgrade.removeKnowledgeMap");
                assert_eq!(locale.as_deref(), Some("ru"));
                false
            }).await.unwrap());
            assert_eq!(
                sqlx::query_scalar::<_, i64>("SELECT count(*) FROM concepts").fetch_one(&pool).await.unwrap(),
                2
            );
            assert_eq!(
                sqlx::query_scalar::<_, Option<String>>("SELECT concept_id FROM chats").fetch_one(&pool).await.unwrap(),
                Some("homo".to_string())
            );
            assert!(upgrade(&pool, |key, _| {
                assert_eq!(key, "upgrade.removeKnowledgeMap");
                true
            }).await.unwrap());
            assert!(upgrade(&pool, |_, _| panic!("duplicate prompt")).await.unwrap());
            assert_eq!(
                sqlx::query_scalar::<_, i64>("SELECT count(*) FROM sqlite_master WHERE name IN ('concept_maps','concepts','concept_edges','concept_sources','thread_concepts')")
                    .fetch_one(&pool).await.unwrap(),
                0
            );
            assert_eq!(
                sqlx::query_scalar::<_, i64>("SELECT count(*) FROM pragma_table_info('chats') WHERE name = 'concept_id'")
                    .fetch_one(&pool).await.unwrap(),
                0
            );
            assert!(sqlx::query("PRAGMA foreign_key_check").fetch_all(&pool).await.unwrap().is_empty());
            assert_eq!(
                sqlx::query_scalar::<_, i64>("SELECT count(*) FROM messages").fetch_one(&pool).await.unwrap(),
                2
            );
            assert_eq!(
                sqlx::query_scalar::<_, String>("SELECT title FROM chats").fetch_one(&pool).await.unwrap(),
                "Chat"
            );
        });
    }

    #[test]
    fn preloaded_schema_and_chat_transactions_use_one_persistent_connection() {
        tauri::async_runtime::block_on(async {
            let path = std::env::temp_dir().join(format!(
                "abrys-sql-test-{}-{}.db",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            let pool = SqlitePoolOptions::new()
                .min_connections(2)
                .max_connections(2)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(&path)
                        .create_if_missing(true),
                )
                .await
                .unwrap();
            let instances = DbInstances::default();
            instances
                .0
                .write()
                .await
                .insert(DATABASE_URL.into(), DbPool::Sqlite(pool));
            configure(&instances).await.unwrap();
            let pool = {
                let instances = instances.0.read().await;
                let DbPool::Sqlite(pool) = instances.get(DATABASE_URL).unwrap();
                pool.clone()
            };
            assert_eq!(pool.options().get_max_connections(), 1);
            assert!(upgrade(&pool, |_, _| panic!("empty database")).await.unwrap());
            assert_eq!(pool.options().get_max_lifetime(), None);
            assert_eq!(pool.options().get_idle_timeout(), None);
            assert_eq!(
                sqlx::query_scalar::<_, i64>("PRAGMA foreign_keys")
                    .fetch_one(&pool)
                    .await
                    .unwrap(),
                1
            );

            // The chat repository sends each statement as a separate plugin call.
            for id in ["first-chat", "second-chat"] {
                sqlx::query("BEGIN IMMEDIATE").execute(&pool).await.unwrap();
                sqlx::query(
                    "INSERT INTO chats (id, title, title_source, last_activity_at, created_at, updated_at)
                     VALUES ($1,$2,'user',$3,$3,$3)"
                ).bind(id).bind("Test").bind("2026-10-31T00:00:00Z").execute(&pool).await.unwrap();
                sqlx::query(
                    "INSERT INTO threads (id, chat_id, kind, depth, last_activity_at, created_at, updated_at)
                     VALUES ($1,$2,'main',0,$3,$3,$3)"
                ).bind(format!("{id}-main")).bind(id).bind("2026-10-31T00:00:00Z").execute(&pool).await.unwrap();
                assert_eq!(
                    sqlx::query_scalar::<_, i64>("SELECT count(*) FROM threads WHERE chat_id = $1")
                        .bind(id)
                        .fetch_one(&pool)
                        .await
                        .unwrap(),
                    1
                );
                sqlx::query("COMMIT").execute(&pool).await.unwrap();
            }

            // A failed thread insert must roll back its chat and leave the next call usable.
            sqlx::query("BEGIN IMMEDIATE").execute(&pool).await.unwrap();
            sqlx::query(
                "INSERT INTO chats (id, last_activity_at, created_at, updated_at)
                 VALUES ('failed-chat','now','now','now')",
            )
            .execute(&pool)
            .await
            .unwrap();
            assert!(sqlx::query(
                "INSERT INTO threads (id, chat_id, kind, depth, last_activity_at, created_at, updated_at)
                 VALUES ('bad-thread','missing-chat','main',0,'now','now','now')"
            ).execute(&pool).await.is_err());
            sqlx::query("ROLLBACK").execute(&pool).await.unwrap();
            assert_eq!(
                sqlx::query_scalar::<_, i64>("SELECT count(*) FROM chats")
                    .fetch_one(&pool)
                    .await
                    .unwrap(),
                2
            );
            assert_eq!(
                sqlx::query_scalar::<_, i64>("SELECT count(*) FROM threads WHERE kind = 'main'")
                    .fetch_one(&pool)
                    .await
                    .unwrap(),
                2
            );
            replace_database(&instances).await.unwrap();
            assert!(pool.is_closed());
            let databases = instances.0.read().await;
            let DbPool::Sqlite(fresh) = databases.get(DATABASE_URL).unwrap();
            let tables = [
                ("chats", "SELECT count(*) FROM chats"),
                ("threads", "SELECT count(*) FROM threads"),
                ("learner_profile", "SELECT count(*) FROM learner_profile"),
            ];
            for (table, query) in tables {
                assert_eq!(
                    sqlx::query_scalar::<_, i64>(query)
                        .fetch_one(fresh)
                        .await
                        .unwrap(),
                    0,
                    "table {table} must be empty after the swap"
                );
            }
            assert_eq!(
                sqlx::query_scalar::<_, i64>("SELECT count(*) FROM _sqlx_migrations")
                    .fetch_one(fresh)
                    .await
                    .unwrap(),
                crate::migrations().len() as i64
            );
            fresh.close().await;
            std::fs::remove_file(path).unwrap();
        });
    }
}
