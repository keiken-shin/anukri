mod commands;
mod core;
mod db;

use core::run::RunRegistry;
use db::Database;
use std::path::PathBuf;
use tauri::Manager;

const DB_FILE: &str = "anukri.db";

/// The folder that holds `anukri.db` and the object store.
/// `ANUKRI_DATA_DIR` points the app at another folder, so checks and design
/// work can run on a copy instead of the user's real data.
pub(crate) fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("ANUKRI_DATA_DIR") {
        return Ok(PathBuf::from(dir));
    }
    app.path().app_data_dir().map_err(|e| e.to_string())
}

/// One-time move of data from before the rebrand: the `com.verdant.app`
/// folder becomes `com.anukri.app`, and `verdant.db` becomes `anukri.db`.
/// Never overwrites: if the new folder already has a database, the old
/// folder is left alone.
fn migrate_legacy_data(legacy: &std::path::Path, current: &std::path::Path) -> std::io::Result<()> {
    let has_db = |d: &std::path::Path| d.join(DB_FILE).exists() || d.join("verdant.db").exists();
    if legacy.is_dir() && !has_db(current) {
        if !current.exists() {
            std::fs::rename(legacy, current)?;
        } else {
            // The new folder exists but holds no database (for example an
            // empty folder). Move the old entries in one by one.
            for entry in std::fs::read_dir(legacy)? {
                let entry = entry?;
                let to = current.join(entry.file_name());
                if !to.exists() {
                    std::fs::rename(entry.path(), to)?;
                }
            }
            let _ = std::fs::remove_dir(legacy);
        }
    }
    rename_legacy_db(current)
}

/// `verdant.db` becomes `anukri.db`. The database runs in WAL mode, so the
/// write-ahead log is folded into the main file first: a log left behind
/// under the old name would be ignored, and its writes lost.
fn rename_legacy_db(dir: &std::path::Path) -> std::io::Result<()> {
    let old = dir.join("verdant.db");
    let new = dir.join(DB_FILE);
    if !old.exists() || new.exists() {
        return Ok(());
    }
    rusqlite::Connection::open(&old)
        .and_then(|c| c.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);"))
        .map_err(std::io::Error::other)?;
    for side in ["-wal", "-shm"] {
        let _ = std::fs::remove_file(dir.join(format!("verdant.db{side}")));
    }
    std::fs::rename(old, new)
}

/// The window, in its own color from the first moment. Else it is white until
/// the page is drawn, and a dark app begins with a flash.
fn open_window(app: &tauri::App) -> tauri::Result<()> {
    let config = &app.config().app.windows[0];
    let window = tauri::WebviewWindowBuilder::from_config(app.handle(), config)?.visible(false).build()?;
    let dark = match core::ledger::setting(&app.state::<Database>(), "theme").as_deref() {
        Some("dark") => true,
        Some("light") => false,
        _ => window.theme()? == tauri::Theme::Dark,
    };
    // `--background` in index.css.
    let desk = if dark { tauri::window::Color(10, 12, 17, 255) } else { tauri::window::Color(237, 236, 232, 255) };
    window.set_background_color(Some(desk))?;
    window.show()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    core::start::watch();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_uri_scheme_protocol(core::canvas::SCHEME, |ctx, req| {
            core::canvas::serve(&ctx.app_handle().state::<Database>(), req.uri().path())
        })
        .register_uri_scheme_protocol(core::canvas::THUMB_SCHEME, |ctx, req| {
            core::canvas::serve(&ctx.app_handle().state::<Database>(), req.uri().path())
        })
        .setup(|app| {
            let app_dir = data_dir(app.handle()).expect("Windows did not say where Anukri can keep its files");
            core::start::note("the data folder is known");
            // A test folder (ANUKRI_DATA_DIR) only gets its database renamed;
            // the user's real old folder is never moved into it.
            let moved = if std::env::var_os("ANUKRI_DATA_DIR").is_some() {
                rename_legacy_db(&app_dir)
            } else {
                migrate_legacy_data(&app_dir.with_file_name("com.verdant.app"), &app_dir)
            };
            moved.expect("The data from before the rename could not be moved");
            std::fs::create_dir_all(&app_dir).expect("The folder for the data could not be made");
            let db_path = app_dir.join(DB_FILE);
            let db = Database::new(db_path.to_str().unwrap()).expect("The database could not be opened");
            // Attachments live only in the chat box, so after a restart any
            // document still unowned was never sent. Remove it and its file.
            core::docs::discard_unsent(&db, &app_dir.join("objects"), None);
            // One that was open when the app stopped without closing.
            if let Err(e) = commands::sessions::erase_incognito(&db, &app_dir.join("objects")) {
                eprintln!("[incognito] a chat could not be deleted: {}", e);
            }
            core::start::note("the database is open");
            app.manage(db);
            // Tracks the cancel flag of every run in flight.
            app.manage(RunRegistry::default());
            // Holds the permission prompts a run is parked on.
            app.manage(core::approval::ApprovalDesk::default());
            app.manage(core::diagram::DiagramDesk::default());
            // Symbols already read, so a rebuilt map only parses what changed.
            app.manage(core::map::MapCache::default());
            // Scratch copies nobody will answer any more. Only with the list
            // of runs in hand: without it every copy would look forgotten.
            let runs = {
                let db = app.state::<Database>();
                let conn = db.conn.lock().map_err(|e| e.to_string())?;
                let mut stmt = conn.prepare("SELECT id FROM runs")?;
                let ids = stmt.query_map([], |r| r.get::<_, String>(0))?;
                ids.collect::<Result<std::collections::HashSet<_>, _>>()?
            };
            let copies = app_dir.join("worktrees");
            tauri::async_runtime::spawn(async move { core::worktree::sweep(&copies, &runs).await });
            core::voice::sweep(&app_dir);
            let set = |name| core::ledger::setting(&app.state::<Database>(), name).unwrap_or_default();
            core::engine::begin(&app_dir, (set("ollama_host") == core::engine::AT).then(|| set("default_model")));
            // Files added to a linked folder while the app was closed.
            core::docs::sync_all_folders(app.handle());
            open_window(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            core::canvas::canvas_show,
            core::models::model_advice,
            core::jobs::search_try,
            core::models::model_get,
            core::models::model_stop,
            core::engine::engine_look,
            core::engine::engine_set_up,
            core::engine::engine_stop,
            core::engine::engine_remove,
            core::jobs::ask_once,
            core::diagram::diagram_checked,
            core::provider::server_look,
            core::provider::find_servers,
            core::provider::key::server_key_set,
            core::provider::key::server_has_key,
            // Sessions
            commands::sessions::get_sessions,
            commands::sessions::get_project_sessions,
            commands::sessions::get_session,
            commands::sessions::create_session,
            commands::sessions::update_session,
            commands::sessions::set_session_summary,
            commands::sessions::delete_session,
            commands::sessions::end_incognito,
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
            commands::graph::delete_graph_node,
            commands::graph::delete_graph_edge,
            core::learn::unread_chats,
            core::learn::read_chat,
            core::learn::remember_message,
            core::learn::forget_note,
            core::learn::note_origins,
            // Settings
            commands::settings::get_settings,
            commands::settings::get_setting,
            commands::settings::set_setting,
            // Providers
            // Export
            commands::export::export_session_json,
            commands::export::export_session_markdown,
            commands::export::export_graph_json,
            // Objects
            commands::objects::store_object,
            commands::objects::read_object_base64,
            commands::objects::read_object_bytes,
            commands::objects::read_object_text,
            commands::objects::delete_object,
            // Runs: the agent loop, which now lives in Rust rather than in
            // ChatPage.tsx. See core/run.rs.
            core::run::start_run,
            core::run::cancel_run,
            core::run::answer_permission,
            core::run::pending_permissions,
            core::run::active_runs,
            core::map::get_code_map,
            core::tasks::get_tasks,
            core::tasks::set_tasks,
            core::drafts::list_drafts,
            core::drafts::get_draft,
            core::drafts::get_draft_versions,
            core::drafts::get_session_drafts,
            core::drafts::link_draft,
            core::drafts::revert_draft,
            core::drafts::delete_draft,
            core::drafts::save_draft,
            core::checks::run_project_checks,
            core::worktree::pending_changes,
            core::worktree::get_run_changes,
            core::worktree::approve_run_changes,
            core::worktree::discard_run_changes,
            core::run::list_tools,
            core::run::get_memory_blocks,
            core::run::set_memory_block,
            core::run::undo_memory_block,
            core::docs::read_recording,
            core::voice::recording_piece,
            core::voice::voice_pack,
            core::dictate::microphones,
            core::dictate::dictate_start,
            core::dictate::dictate_stop,
            core::voice::voice_pack_get,
            core::voice::voice_pack_stop,
            core::voice::voice_pack_remove,
            core::docs::index_document,
            core::docs::get_documents,
            core::docs::sync_folder,
            core::docs::open_source,
            core::cite::check_sources,
            core::proofread::check_text,
            core::looks::file_look,
            core::looks::pdf_pages,
            core::looks::pdf_page,
            core::looks::video_picture,
            core::docs::claim_documents,
            core::docs::document_for_prompt,
            core::docs::get_document_text,
            core::docs::discard_attachment,
            core::docx::save_answer,
            core::docx::print_to_pdf,
            core::docx::download_path,
            core::docx::open_saved_file,
            core::open::open_link,
            core::open::show_in_folder,
            core::open::open_data_folder,
            core::clear::stored_things,
            core::clear::clear_things,
            core::open::open_license,
            core::docx::save_text,
            core::docx::save_picture,
            core::run::get_context_report,
            core::run::get_run,
            core::run::get_session_runs,
            core::run::get_run_steps,
        ])
        .build(tauri::generate_context!())
        .expect("The window could not be made")
        .run(|app, event| {
            if let tauri::RunEvent::Ready = event {
                core::start::done();
            }
            if let tauri::RunEvent::Exit = event {
                if let Ok(objects) = commands::objects::get_objects_dir(app) {
                    let _ = commands::sessions::erase_incognito(&app.state::<Database>(), &objects);
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root() -> PathBuf {
        let root = std::env::temp_dir().join(format!("anukri-migrate-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    /// A WAL-mode database with one row still only in the log.
    fn old_db(dir: &std::path::Path) -> rusqlite::Connection {
        std::fs::create_dir_all(dir.join("objects")).unwrap();
        std::fs::write(dir.join("objects").join("a.txt"), "x").unwrap();
        let c = rusqlite::Connection::open(dir.join("verdant.db")).unwrap();
        c.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
             CREATE TABLE t(v TEXT); INSERT INTO t VALUES ('kept');",
        )
        .unwrap();
        c
    }

    #[test]
    fn moves_old_folder_and_keeps_wal_writes() {
        let root = temp_root();
        let (legacy, current) = (root.join("com.verdant.app"), root.join("com.anukri.app"));
        // Copy the files while the database is open, as after a crash, so
        // the row exists only in the log. A clean close would fold it in.
        let src = root.join("src");
        let conn = old_db(&src);
        std::fs::create_dir_all(legacy.join("objects")).unwrap();
        std::fs::copy(src.join("objects").join("a.txt"), legacy.join("objects").join("a.txt")).unwrap();
        for f in ["verdant.db", "verdant.db-wal"] {
            std::fs::copy(src.join(f), legacy.join(f)).unwrap();
        }
        drop(conn);
        assert!(std::fs::metadata(legacy.join("verdant.db-wal")).unwrap().len() > 0);
        migrate_legacy_data(&legacy, &current).unwrap();
        assert!(!legacy.exists());
        assert!(current.join("objects").join("a.txt").exists());
        assert!(!current.join("verdant.db").exists());
        let c = rusqlite::Connection::open(current.join(DB_FILE)).unwrap();
        let v: String = c.query_row("SELECT v FROM t", [], |r| r.get(0)).unwrap();
        assert_eq!(v, "kept");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn moves_into_an_empty_new_folder() {
        let root = temp_root();
        let (legacy, current) = (root.join("com.verdant.app"), root.join("com.anukri.app"));
        drop(old_db(&legacy));
        std::fs::create_dir_all(&current).unwrap();
        migrate_legacy_data(&legacy, &current).unwrap();
        assert!(current.join(DB_FILE).exists());
        assert!(current.join("objects").join("a.txt").exists());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn never_overwrites_a_new_database() {
        let root = temp_root();
        let (legacy, current) = (root.join("com.verdant.app"), root.join("com.anukri.app"));
        drop(old_db(&legacy));
        std::fs::create_dir_all(&current).unwrap();
        std::fs::write(current.join(DB_FILE), "new").unwrap();
        migrate_legacy_data(&legacy, &current).unwrap();
        assert!(legacy.join("verdant.db").exists(), "old data left alone");
        assert_eq!(std::fs::read_to_string(current.join(DB_FILE)).unwrap(), "new");
        let _ = std::fs::remove_dir_all(root);
    }
}
