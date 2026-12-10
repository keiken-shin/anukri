mod commands;
mod core;
mod db;

use core::run::RunRegistry;
use db::Database;
use std::path::PathBuf;
use tauri::Manager;

/// The folder that holds `verdant.db` and the object store.
/// The app id changed from `com.verdant.app` to `com.anukri.app` at the rebrand.
/// Until the data move ships (spec task T6.5), an install that already has the
/// old folder keeps using it, so nobody loses their chats.
/// `ANUKRI_DATA_DIR` points the app at another folder, so checks and design
/// work can run on a copy instead of the user's real data.
pub(crate) fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("ANUKRI_DATA_DIR") {
        return Ok(PathBuf::from(dir));
    }
    let current = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let legacy = current.with_file_name("com.verdant.app");
    Ok(if legacy.is_dir() { legacy } else { current })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            let app_dir = data_dir(app.handle()).expect("Failed to get app data dir");
            std::fs::create_dir_all(&app_dir).expect("Failed to create app data dir");
            let db_path = app_dir.join("verdant.db");
            let db = Database::new(db_path.to_str().unwrap()).expect("Failed to initialize database");
            // Attachments live only in the chat box, so after a restart any
            // document still unowned was never sent. Remove it and its file.
            core::docs::discard_unsent(&db, &app_dir.join("objects"), None);
            app.manage(db);
            // Tracks the cancel flag of every run in flight.
            app.manage(RunRegistry::default());
            // Files added to a linked folder while the app was closed.
            core::docs::sync_all_folders(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Sessions
            commands::sessions::get_sessions,
            commands::sessions::get_project_sessions,
            commands::sessions::get_session,
            commands::sessions::create_session,
            commands::sessions::update_session,
            commands::sessions::set_session_summary,
            commands::sessions::delete_session,
            commands::sessions::search_sessions,
            commands::sessions::fork_session,
            // Projects
            commands::projects::get_projects,
            commands::projects::get_project,
            commands::projects::create_project,
            commands::projects::update_project,
            commands::projects::touch_project,
            commands::projects::delete_project,
            commands::projects::search_projects,
            // Personas
            commands::personas::get_personas,
            commands::personas::create_persona,
            commands::personas::update_persona,
            commands::personas::delete_persona,
            // Project files (knowledge base)
            commands::project_files::get_project_files,
            commands::project_files::create_project_file,
            commands::project_files::delete_project_file,
            commands::project_files::update_project_file_mode,
            commands::project_files::update_project_file_summary,
            // Messages
            commands::messages::get_messages,
            commands::messages::create_message,
            commands::messages::update_message,
            commands::messages::delete_message,
            commands::messages::delete_messages_from,
            // Graph
            commands::graph::get_graph_data,
            commands::graph::create_graph_node,
            commands::graph::create_graph_edge,
            commands::graph::update_node_positions,
            commands::graph::update_node_metadata,
            commands::graph::delete_graph_node,
            commands::graph::delete_graph_edge,
            commands::graph::record_graph_extraction,
            // Settings
            commands::settings::get_settings,
            commands::settings::get_setting,
            commands::settings::set_setting,
            // Providers
            commands::providers::get_providers,
            commands::providers::update_provider,
            // Export
            commands::export::export_session_json,
            commands::export::export_session_markdown,
            commands::export::export_graph_json,
            // Objects
            commands::objects::store_object,
            commands::objects::read_object_base64,
            commands::objects::read_object_text,
            commands::objects::delete_object,
            // Runs: the agent loop, which now lives in Rust rather than in
            // ChatPage.tsx. See core/run.rs.
            core::run::start_run,
            core::run::cancel_run,
            core::run::active_runs,
            core::run::list_tools,
            core::run::get_memory_blocks,
            core::run::set_memory_block,
            core::run::undo_memory_block,
            core::docs::index_document,
            core::docs::get_documents,
            core::docs::sync_folder,
            core::docs::claim_documents,
            core::docs::document_for_prompt,
            core::docs::get_document_text,
            core::docs::discard_attachment,
            core::docx::save_answer,
            core::run::get_context_report,
            core::run::get_run,
            core::run::get_session_runs,
            core::run::get_run_steps,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
