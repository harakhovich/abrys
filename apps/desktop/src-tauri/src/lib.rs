mod database;
mod icons;
mod keychain;
mod updates_gate;

use tauri::Manager;
use tauri_plugin_sql::{Migration, MigrationKind};

/// Schema source of truth: packages/core/migrations. The same files are applied by core `migrate()` in tests and the CLI.
fn migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "init",
            sql: include_str!("../../../../packages/core/migrations/0001_init.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "fts",
            sql: include_str!("../../../../packages/core/migrations/0002_fts.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "model overrides",
            sql: include_str!("../../../../packages/core/migrations/0003_model_overrides.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "typed message history",
            sql: include_str!("../../../../packages/core/migrations/0004_message_history.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "message context controls",
            sql: include_str!("../../../../packages/core/migrations/0005_message_controls.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "context idempotency keys",
            sql: include_str!("../../../../packages/core/migrations/0006_context_keys.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "conversation documents",
            sql: include_str!(
                "../../../../packages/core/migrations/0007_conversation_documents.sql"
            ),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "chat read timestamp",
            sql: include_str!("../../../../packages/core/migrations/0008_chat_read_at.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "document reader and independent discussions",
            sql: include_str!("../../../../packages/core/migrations/0009_reader.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "material names and authors",
            sql: include_str!("../../../../packages/core/migrations/0010_material_names.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 11,
            description: "automatic book chat titles",
            sql: include_str!("../../../../packages/core/migrations/0011_book_chat_titles.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 12,
            description: "material title source",
            sql: include_str!("../../../../packages/core/migrations/0012_material_title_source.sql"),
            kind: MigrationKind::Up,
        },
    ]
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(database::DatabaseAccess::default())
        .plugin(database::legacy_storage_plugin())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(database::DATABASE_URL, migrations())
                .build(),
        )
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            tauri::async_runtime::block_on(database::configure(
                &app.state::<tauri_plugin_sql::DbInstances>(),
            ))?;
            Ok(())
        })
        .on_page_load(|webview, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                database::release_database_page(webview.app_handle().clone(), webview.label());
            }
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                database::release_database_page(window.app_handle().clone(), window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            database::lock_database,
            database::unlock_database,
            database::reset_database,
            keychain::secret_set,
            keychain::secret_get,
            keychain::secret_delete,
            icons::native_interface_icons,
            updates_gate::download_and_install_verified
        ])
        .run(tauri::generate_context!())
        .expect("error while running Abrys");
}
