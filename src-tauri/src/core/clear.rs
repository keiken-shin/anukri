//! Delete things for good (T9.96): all chats, all files, all drafts, all notes,
//! or everything, so that Anukri starts like new.
//!
//! What a person kept elsewhere is never touched: the files in a linked
//! folder, the models, and what was saved out of Anukri.

use crate::commands::objects::safe_id;
use crate::db::Database;
use rusqlite::config::DbConfig;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Manager, State};

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum What {
    Chats,
    Files,
    Drafts,
    /// Notes and the graph: both are what Anukri learned.
    Notes,
    Everything,
}

#[derive(Serialize, Default, Debug, PartialEq, Clone, Copy)]
pub struct Stored {
    chats: i64,
    files: i64,
    bytes: u64,
    drafts: i64,
    notes: i64,
    ideas: i64,
    workspaces: i64,
}

#[tauri::command]
pub async fn stored_things(app: AppHandle, db: State<'_, Database>) -> Result<Stored, String> {
    count(&db, &crate::data_dir(&app)?.join("objects"))
}

fn count(db: &Database, objects: &Path) -> Result<Stored, String> {
    let sizes: Vec<u64> = kept_files(objects).filter_map(|f| f.metadata().ok()).map(|m| m.len()).collect();
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let n = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0)).map_err(|e| e.to_string());
    let notes: String = conn
        .query_row("SELECT COALESCE(group_concat(content, char(10)), '') FROM memory_blocks", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    Ok(Stored {
        chats: n("SELECT COUNT(*) FROM sessions WHERE incognito = 0")?,
        files: sizes.len() as i64,
        bytes: sizes.iter().sum(),
        drafts: n("SELECT COUNT(*) FROM drafts")?,
        notes: notes.lines().filter(|l| !l.trim().is_empty()).count() as i64,
        ideas: n("SELECT COUNT(*) FROM graph_nodes")?,
        workspaces: n("SELECT COUNT(*) FROM projects")?,
    })
}

/// The files the app keeps. Each has an id as its name, so anything else in
/// that folder is not one of them.
fn kept_files(objects: &Path) -> impl Iterator<Item = std::fs::DirEntry> {
    std::fs::read_dir(objects).into_iter().flatten().flatten().filter(|f| safe_id(&f.file_name().to_string_lossy()).is_ok())
}

#[tauri::command]
pub async fn clear_things(what: What, app: AppHandle, db: State<'_, Database>) -> Result<(), String> {
    // An answer that is being written would write into what is gone.
    super::run::cancel_all(&app);
    let runs = app.state::<super::run::RunRegistry>();
    for tries in 0.. {
        if runs.active().is_empty() {
            break;
        }
        if tries == 100 {
            return Err("An answer is still being written. Try again in a moment.".into());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }

    let home = crate::data_dir(&app)?;
    let left = clear(&db, &home.join("objects"), what)?;
    if matches!(what, What::Chats | What::Everything) {
        // Changes to code that waited for a yes in one of these chats.
        super::worktree::sweep(&home.join("worktrees"), &HashSet::new()).await;
    }
    if matches!(what, What::Chats | What::Files | What::Everything) {
        // Copies made to open a file in its own program. One that is still
        // open there cannot go now.
        if let Ok(cache) = app.path().app_cache_dir() {
            let _ = std::fs::remove_dir_all(cache.join("opened"));
        }
    }
    // Windows has one list of keys, so a test copy would take the real ones.
    if what == What::Everything && std::env::var_os("ANUKRI_DATA_DIR").is_none() {
        super::provider::key::forget_all("")?;
    }
    match left {
        0 => Ok(()),
        n => Err(format!("{} could not be deleted, because another program uses them. Close it and try again.", if n == 1 { "One file".into() } else { format!("{} files", n) })),
    }
}

/// Gives how many files could not be deleted.
fn clear(db: &Database, objects: &Path, what: What) -> Result<usize, String> {
    let text = |e: rusqlite::Error| e.to_string();
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    if what == What::Everything {
        // SQLite's own way to empty a database, whatever is in it.
        conn.set_db_config(DbConfig::SQLITE_DBCONFIG_RESET_DATABASE, true).map_err(text)?;
        let emptied = conn.execute_batch("VACUUM");
        conn.set_db_config(DbConfig::SQLITE_DBCONFIG_RESET_DATABASE, false).map_err(text)?;
        emptied.map_err(text)?;
        Database::prepare(&conn).map_err(text)?;
    } else {
        let all = conn.unchecked_transaction().map_err(text)?;
        all.execute_batch(match what {
            // A document belongs to a workspace, or to a chat that goes now.
            What::Chats => {
                "UPDATE memories SET source_session = NULL;
                 DELETE FROM documents WHERE owner NOT IN (SELECT id FROM projects);
                 DELETE FROM sessions;"
            }
            // One with a path is in a linked folder.
            What::Files => {
                "DELETE FROM documents WHERE path IS NULL;
                 DELETE FROM project_files;"
            }
            What::Drafts => "DELETE FROM drafts;",
            // How far each chat was read stays, or the old chats would bring
            // it all back.
            What::Notes => {
                "DELETE FROM memory_blocks;
                 DELETE FROM memory_block_history;
                 DELETE FROM memories;
                 DELETE FROM graph_edges;
                 DELETE FROM graph_nodes;
                 UPDATE runs SET learned = NULL;"
            }
            What::Everything => unreachable!(),
        })
        .map_err(text)?;
        if what == What::Files {
            forget_covers(&all).map_err(text)?;
        }
        all.commit().map_err(text)?;
        // Gives the room back. The words are written over already, so without
        // the room to do this, nothing is left to read.
        if let Err(e) = conn.execute_batch("VACUUM") {
            eprintln!("[clear] the database was not made smaller: {}", e);
        }
    }
    // The log of the database still has the words.
    conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(())).map_err(text)?;

    let used: HashSet<String> = match what {
        What::Drafts | What::Notes => return Ok(0),
        What::Chats => {
            let mut stmt = conn
                .prepare("SELECT object_id FROM project_files WHERE object_id IS NOT NULL UNION SELECT object_id FROM documents")
                .map_err(text)?;
            let ids = stmt.query_map([], |r| r.get(0)).map_err(text)?;
            ids.collect::<Result<_, _>>().map_err(text)?
        }
        What::Files | What::Everything => HashSet::new(),
    };
    Ok(kept_files(objects)
        .filter(|f| !used.contains(f.file_name().to_string_lossy().as_ref()))
        .filter(|f| std::fs::remove_file(f.path()).is_err())
        .count())
}

/// A message about a video has a small picture out of it, which is not a file.
fn forget_covers(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    let mut stmt = conn.prepare("SELECT id, attachments FROM messages WHERE attachments LIKE '%\"picture\"%'")?;
    let rows: Vec<(String, String)> = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
    for (id, json) in rows {
        let Ok(mut files) = serde_json::from_str::<Vec<serde_json::Value>>(&json) else { continue };
        for file in files.iter_mut().filter_map(|f| f.as_object_mut()) {
            file.remove("picture");
        }
        conn.execute("UPDATE messages SET attachments = ?2 WHERE id = ?1", rusqlite::params![id, serde_json::json!(files).to_string()])?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const OF_CHAT: &str = "11111111-1111-4111-8111-111111111111";
    const OF_WORKSPACE: &str = "22222222-2222-4222-8222-222222222222";

    /// One of each thing, with a word in each that must not stay in the file.
    fn full(dir: &Path) -> Database {
        std::fs::create_dir_all(dir.join("objects")).unwrap();
        for f in [OF_CHAT, OF_WORKSPACE, "not-ours.txt"] {
            std::fs::write(dir.join("objects").join(f), "12345").unwrap();
        }
        let db = Database::new(dir.join("t.db").to_str().unwrap()).unwrap();
        db.conn
            .lock()
            .unwrap()
            .execute_batch(&format!(
                r#"INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'Shed', '', '');
                 INSERT INTO sessions (id, title, project_id, archived, created_at, updated_at) VALUES ('a', 'WALRUS-CHAT', 'p', 0, '', ''), ('b', 'Old', NULL, 1, '', '');
                 INSERT INTO messages (id, session_id, role, content, created_at, sort_order, attachments)
                   VALUES ('m', 'a', 'user', 'WALRUS-CHAT', '', 0, '[{{"objectId":"{OF_CHAT}","name":"clip.mp4","picture":"data:WALRUS-FILE"}}]');
                 INSERT INTO runs (id, session_id, model_id, status, step_cap, started_at, learned) VALUES ('r', 'a', 'm', 'done', 1, '', 'WALRUS-NOTE');
                 INSERT INTO documents (object_id, owner, name, status, text, path, created_at, updated_at)
                   VALUES ('{OF_CHAT}', 'a', 'x', 'ready', 'WALRUS-FILE', NULL, '', ''), ('{OF_WORKSPACE}', 'p', 'y', 'ready', 'WALRUS-FILE', NULL, '', ''),
                          ('dir-1', 'p', 'z', 'ready', 'linked', 'z.txt', '', '');
                 INSERT INTO project_files (id, project_id, name, content_text, object_id, created_at) VALUES ('f', 'p', 'y', 'WALRUS-FILE', '{OF_WORKSPACE}', '');
                 INSERT INTO drafts (id, origin_session_id, kind, title, created_at, updated_at) VALUES ('d', 'a', 'document', 'WALRUS-DRAFT', '', '');
                 INSERT INTO memories (id, content, source_session, created_at, updated_at) VALUES ('k', 'WALRUS-NOTE', 'a', '', '');
                 INSERT INTO memory_blocks (id, scope, label, content, char_cap, updated_at) VALUES ('n', '', 'user_facts', 'WALRUS-NOTE' || char(10) || 'two', 900, '');
                 INSERT INTO graph_nodes (id, label, created_at, updated_at) VALUES ('g', 'WALRUS-NOTE', '', '');
                 INSERT INTO settings (key, value, updated_at) VALUES ('user_name', 'Pip', '');"#
            ))
            .unwrap();
        db
    }

    #[test]
    fn each_kind_goes_whole_and_takes_nothing_else() {
        use What::*;
        let all = Stored { chats: 2, files: 2, bytes: 10, drafts: 1, notes: 2, ideas: 1, workspaces: 1 };
        // What is left, and the word that must be nowhere in the database.
        for (what, left, word) in [
            (Chats, Stored { chats: 0, files: 1, bytes: 5, ..all }, "WALRUS-CHAT"),
            (Files, Stored { files: 0, bytes: 0, ..all }, "WALRUS-FILE"),
            (Drafts, Stored { drafts: 0, ..all }, "WALRUS-DRAFT"),
            (Notes, Stored { notes: 0, ideas: 0, ..all }, "WALRUS-NOTE"),
            (Everything, Stored::default(), "WALRUS"),
        ] {
            let dir = std::env::temp_dir().join(format!("anukri-clear-{}", uuid::Uuid::new_v4()));
            let db = full(&dir);
            let objects = dir.join("objects");
            assert_eq!(count(&db, &objects).unwrap(), all);
            assert_eq!(clear(&db, &objects, what).unwrap(), 0);
            assert_eq!(count(&db, &objects).unwrap(), left, "{what:?}");
            assert!(objects.join("not-ours.txt").exists());
            for file in ["t.db", "t.db-wal"] {
                let bytes = std::fs::read(dir.join(file)).unwrap_or_default();
                assert!(!bytes.windows(word.len()).any(|w| w == word.as_bytes()), "{what:?} left {word} in {file}");
            }
            {
                let conn = db.conn.lock().unwrap();
                let n = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
                assert_eq!(n("SELECT COUNT(*) FROM documents WHERE path IS NOT NULL"), (what != Everything) as i64);
                assert_eq!(n("SELECT COUNT(*) FROM settings WHERE key = 'user_name'"), (what != Everything) as i64);
                // It works like a new one, also with the next start.
                assert!(n("SELECT COUNT(*) FROM personas") > 0 && n("SELECT COUNT(*) FROM providers") > 0);
            }
            drop(db);
            Database::new(dir.join("t.db").to_str().unwrap()).unwrap();
            std::fs::remove_dir_all(&dir).unwrap();
        }
    }
}
