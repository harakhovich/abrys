mod database;
mod web_page;
mod icons;
mod keychain;
mod local_inference;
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
        Migration {
            version: 13,
            description: "remove legacy memory",
            sql: include_str!("../../../../packages/core/migrations/0013_remove_memory.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 14,
            description: "project memory JSON",
            sql: include_str!("../../../../packages/core/migrations/0014_memory_json.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 15,
            description: "project context enabled",
            sql: include_str!("../../../../packages/core/migrations/0015_project_context_enabled.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 16,
            description: "remove knowledge map",
            sql: include_str!("../../../../packages/core/migrations/0016_remove_knowledge_map.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 17,
            description: "knowledge v1",
            sql: include_str!("../../../../packages/core/migrations/0017_knowledge_v1.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 18,
            description: "chat knowledge origin",
            sql: include_str!("../../../../packages/core/migrations/0018_chat_knowledge_origin.sql"),
            kind: MigrationKind::Up,
        },
    ]
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut context = tauri::generate_context!();
    let app_name = context.package_info().name.clone();
    if let Some(window) = context
        .config_mut()
        .app
        .windows
        .iter_mut()
        .find(|window| window.label == "main")
    {
        window.title = app_name;
    }
    tauri::Builder::default()
        .manage(database::DatabaseAccess::default())
        .manage(local_inference::LocalInference::new())
        .plugin(database::legacy_storage_plugin())
        // Preload the pool. Wait for the localized confirmation before upgrading.
        .plugin(tauri_plugin_sql::Builder::default().build())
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
                webview
                    .app_handle()
                    .state::<local_inference::LocalInference>()
                    .cancel_webview(webview.label());
            }
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                database::release_database_page(window.app_handle().clone(), window.label());
                window
                    .app_handle()
                    .state::<local_inference::LocalInference>()
                    .cancel_webview(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            web_page::fetch_web_page,
            database::lock_database,
            database::migrate_database,
            database::unlock_database,
            database::reset_database,
            keychain::secret_set,
            keychain::secret_get,
            keychain::secret_delete,
            icons::native_interface_icons,
            local_inference::local_inference_available,
            local_inference::local_inference_models,
            local_inference::local_inference_cancel,
            local_inference::local_inference_remove,
            local_inference::local_inference_chat,
            updates_gate::download_and_install_verified
        ])
        .build(context)
        .expect("error while building Abrys")
        .run(|app_handle, event| {
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                let inference = app_handle.state::<local_inference::LocalInference>();
                tauri::async_runtime::block_on(inference.shutdown());
            }
        });
}
