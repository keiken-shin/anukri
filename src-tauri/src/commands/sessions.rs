use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::State;
use crate::db::Database;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Session {
    pub id: String,
    pub title: String,
    pub tag: Option<String>,
    pub model_id: Option<String>,
    pub provider_id: Option<String>,
    pub is_pinned: bool,
    pub preview: Option<String>,
    pub project_id: Option<String>,
    pub summary: Option<String>,
    pub summary_updated_at: Option<String>,
    /// The optional tools switched on for this chat, as a JSON list of names.
    pub tools: Option<String>,
    /// Put away: out of the side bar and the lists (T8.10).
    pub archived: bool,
    /// Not kept: in no list, and deleted when it ends (T8.27).
    pub incognito: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CreateSessionInput {
    pub title: Option<String>,
    pub model_id: Option<String>,
    pub provider_id: Option<String>,
    pub project_id: Option<String>,
    #[serde(default)]
    pub incognito: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct UpdateSessionInput {
    pub title: Option<String>,
    pub tag: Option<String>,
    pub model_id: Option<String>,
    pub is_pinned: Option<bool>,
    pub preview: Option<String>,
    /// The workspace to move the chat to. Empty takes it out of its workspace.
    pub project_id: Option<String>,
    pub tools: Option<String>,
    pub archived: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ForkSessionInput {
    pub session_id: String,
    pub message_ids: Vec<String>,
}

// Shared column list + row mapper so every SELECT stays in sync with the struct.
const SESSION_COLS: &str = "id, title, tag, model_id, provider_id, is_pinned, preview, project_id, summary, summary_updated_at, tools, created_at, updated_at, archived, incognito";

fn map_session(row: &rusqlite::Row) -> rusqlite::Result<Session> {
    Ok(Session {
        id: row.get(0)?,
        title: row.get(1)?,
        tag: row.get(2)?,
        model_id: row.get(3)?,
        provider_id: row.get(4)?,
        is_pinned: row.get::<_, i32>(5)? != 0,
        preview: row.get(6)?,
        project_id: row.get(7)?,
        summary: row.get(8)?,
        summary_updated_at: row.get(9)?,
        tools: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
        archived: row.get::<_, i32>(13)? != 0,
        incognito: row.get::<_, i32>(14)? != 0,
    })
}

#[tauri::command]
pub async fn get_sessions(db: State<'_, Database>) -> Result<Vec<Session>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let sql = format!(
        "SELECT {SESSION_COLS} FROM sessions WHERE incognito = 0 ORDER BY is_pinned DESC, updated_at DESC"
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let sessions = stmt.query_map([], map_session).map_err(|e| e.to_string())?;
    sessions.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_project_sessions(project_id: String, db: State<'_, Database>) -> Result<Vec<Session>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let sql = format!(
        "SELECT {SESSION_COLS} FROM sessions WHERE project_id = ?1 ORDER BY is_pinned DESC, updated_at DESC"
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let sessions = stmt.query_map(params![project_id], map_session).map_err(|e| e.to_string())?;
    sessions.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_session(id: String, db: State<'_, Database>) -> Result<Option<Session>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let sql = format!("SELECT {SESSION_COLS} FROM sessions WHERE id = ?1");
    let result = conn.query_row(&sql, params![id], map_session);
    match result {
        Ok(s) => Ok(Some(s)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub async fn create_session(input: CreateSessionInput, db: State<'_, Database>) -> Result<Session, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let id = uuid::Uuid::new_v4().to_string();
    let now = crate::core::now_rfc3339();
    let title = input.title.unwrap_or_else(|| "Untitled".to_string());

    // A workspace learns from its chats, so an incognito chat is in none.
    let project_id = input.project_id.filter(|_| !input.incognito);

    conn.execute(
        "INSERT INTO sessions (id, title, model_id, provider_id, project_id, is_pinned, created_at, updated_at, incognito)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8)",
        params![id, title, input.model_id, input.provider_id, project_id, now, now, input.incognito as i32],
    ).map_err(|e| e.to_string())?;

    Ok(Session {
        id,
        title,
        tag: None,
        model_id: input.model_id,
        provider_id: input.provider_id,
        is_pinned: false,
        preview: None,
        project_id,
        summary: None,
        summary_updated_at: None,
        tools: None,
        archived: false,
        incognito: input.incognito,
        created_at: now.clone(),
        updated_at: now,
    })
}

#[tauri::command]
pub async fn update_session(id: String, input: UpdateSessionInput, db: State<'_, Database>) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = crate::core::now_rfc3339();

    // A new name, a pin, a move or the archive is not a new message, so the
    // chat keeps its place in the list: renaming an old one put it in "Today".
    if let Some(title) = input.title {
        conn.execute("UPDATE sessions SET title = ?1 WHERE id = ?2", params![title, id]).map_err(|e| e.to_string())?;
    }
    if let Some(tag) = input.tag {
        conn.execute("UPDATE sessions SET tag = ?1, updated_at = ?2 WHERE id = ?3",
            params![tag, now, id]).map_err(|e| e.to_string())?;
    }
    if let Some(model_id) = input.model_id {
        conn.execute("UPDATE sessions SET model_id = ?1, updated_at = ?2 WHERE id = ?3",
            params![model_id, now, id]).map_err(|e| e.to_string())?;
    }
    if let Some(is_pinned) = input.is_pinned {
        conn.execute("UPDATE sessions SET is_pinned = ?1 WHERE id = ?2", params![is_pinned as i32, id]).map_err(|e| e.to_string())?;
    }
    if let Some(archived) = input.archived {
        conn.execute("UPDATE sessions SET archived = ?1 WHERE id = ?2", params![archived as i32, id]).map_err(|e| e.to_string())?;
    }
    if let Some(preview) = input.preview {
        conn.execute("UPDATE sessions SET preview = ?1, updated_at = ?2 WHERE id = ?3",
            params![preview, now, id]).map_err(|e| e.to_string())?;
    }
    if let Some(project_id) = input.project_id {
        move_session(&conn, &id, &project_id)?;
    }
    if let Some(tools) = input.tools {
        // Not a change to the chat itself, so it keeps its place in the list.
        conn.execute("UPDATE sessions SET tools = ?1 WHERE id = ?2",
            params![tools, id]).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Put a chat in a workspace, or in none (""), with the drafts it made.
fn move_session(conn: &rusqlite::Connection, id: &str, project_id: &str) -> Result<(), String> {
    let to = Some(project_id).filter(|p| !p.is_empty());
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute("UPDATE sessions SET project_id = ?1 WHERE id = ?2", params![to, id]).map_err(|e| e.to_string())?;
    tx.execute("UPDATE drafts SET project_id = ?1 WHERE origin_session_id = ?2", params![to, id]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

// Persist a session's cached summary. summary_updated_at stamps the cache so
// callers can detect staleness vs the session's own updated_at.
#[tauri::command]
pub async fn set_session_summary(id: String, summary: String, db: State<'_, Database>) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = crate::core::now_rfc3339();
    conn.execute(
        "UPDATE sessions SET summary = ?1, summary_updated_at = ?2 WHERE id = ?3",
        params![summary, now, id],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn delete_session(id: String, app: tauri::AppHandle, db: State<'_, Database>) -> Result<(), String> {
    let objects = crate::commands::objects::get_objects_dir(&app)?;
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    crate::core::run::cancel_in_chat(&app, &conn, &id);
    erase(&conn, &objects, &id)
}

/// Delete a chat, what was read from its files, and the files themselves.
fn erase(conn: &rusqlite::Connection, objects: &Path, id: &str) -> Result<(), String> {
    let text = |e: rusqlite::Error| e.to_string();
    let mut files: Vec<String> = {
        let mut stmt = conn.prepare("SELECT object_id FROM documents WHERE owner = ?1").map_err(text)?;
        let rows = stmt.query_map(params![id], |r| r.get(0)).map_err(text)?;
        rows.collect::<Result<_, _>>().map_err(text)?
    };
    {
        let mut stmt = conn
            .prepare("SELECT attachments FROM messages WHERE session_id = ?1 AND attachments IS NOT NULL")
            .map_err(text)?;
        let rows = stmt.query_map(params![id], |r| r.get::<_, String>(0)).map_err(text)?;
        for json in rows.flatten() {
            let all: Vec<serde_json::Value> = serde_json::from_str(&json).unwrap_or_default();
            files.extend(all.iter().filter_map(|a| a["objectId"].as_str().map(String::from)));
        }
    }
    let tx = conn.unchecked_transaction().map_err(text)?;
    // Documents attached in the chat are owned by its id, not tied by a
    // foreign key, so they go first.
    tx.execute("DELETE FROM documents WHERE owner = ?1", params![id]).map_err(text)?;
    // A memory of the old Verdant app holds on to its chat.
    tx.execute("UPDATE memories SET source_session = NULL WHERE source_session = ?1", params![id]).map_err(text)?;
    tx.execute("DELETE FROM sessions WHERE id = ?1", params![id]).map_err(text)?;
    tx.commit().map_err(text)?;

    files.sort();
    files.dedup();
    for file in files {
        // A fork shows the same files, and a workspace can have them too.
        let used: bool = conn
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM messages WHERE attachments LIKE '%' || ?1 || '%')
                     OR EXISTS (SELECT 1 FROM project_files WHERE object_id = ?1)
                     OR EXISTS (SELECT 1 FROM documents WHERE object_id = ?1)",
                params![file],
                |r| r.get(0),
            )
            .map_err(text)?;
        if let (false, Ok(name)) = (used, crate::commands::objects::safe_id(&file)) {
            let _ = std::fs::remove_file(objects.join(name));
        }
    }
    Ok(())
}

/// Delete every incognito chat. Its words must not stay in the log of the
/// database either, so the log is emptied too.
pub fn erase_incognito(db: &Database, objects: &Path) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let ids: Vec<String> = {
        let mut stmt = conn.prepare("SELECT id FROM sessions WHERE incognito = 1").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| r.get(0)).map_err(|e| e.to_string())?;
        rows.collect::<Result<_, _>>().map_err(|e| e.to_string())?
    };
    if ids.is_empty() {
        return Ok(());
    }
    for id in &ids {
        erase(&conn, objects, id)?;
    }
    conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(())).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn end_incognito(app: tauri::AppHandle, db: State<'_, Database>) -> Result<(), String> {
    erase_incognito(&db, &crate::commands::objects::get_objects_dir(&app)?)
}

#[tauri::command]
pub async fn search_sessions(query: String, db: State<'_, Database>) -> Result<Vec<Session>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let pattern = format!("%{}%", query);
    let sql = format!(
        "SELECT {SESSION_COLS} FROM sessions WHERE incognito = 0 AND (title LIKE ?1 OR preview LIKE ?1
         OR EXISTS (SELECT 1 FROM messages m WHERE m.session_id = sessions.id
                    AND m.role IN ('user', 'assistant') AND m.content LIKE ?1))
         ORDER BY title LIKE ?1 DESC, updated_at DESC LIMIT 20"
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let sessions = stmt.query_map(params![pattern], map_session).map_err(|e| e.to_string())?;
    sessions.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn fork_session(input: ForkSessionInput, db: State<'_, Database>) -> Result<Session, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    
    // 1. Get original session
    let sql = format!("SELECT {SESSION_COLS} FROM sessions WHERE id = ?1");
    let orig_session: Session = conn.query_row(&sql, params![input.session_id], map_session)
        .map_err(|e| format!("Failed to find original session: {}", e))?;
    if orig_session.incognito {
        return Err("An incognito chat is not kept, so it has no copies.".into());
    }

    // 2. Create new session
    let new_session_id = uuid::Uuid::new_v4().to_string();
    let now = crate::core::now_rfc3339();
    let new_title = format!("{} (fork)", orig_session.title);

    conn.execute(
        "INSERT INTO sessions (id, title, tag, model_id, provider_id, project_id, is_pinned, preview, created_at, updated_at, tools)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, ?9, ?10)",
        params![
            new_session_id, new_title, orig_session.tag, orig_session.model_id, orig_session.provider_id, 
            orig_session.project_id, orig_session.preview, now, now, orig_session.tools
        ],
    ).map_err(|e| e.to_string())?;

    // 3. Clone messages
    // The frontend guarantees message_ids is in topological order (root to leaf).
    // We map old_id -> new_id to rewrite parent_ids.
    let mut id_map = std::collections::HashMap::new();

    // attachments, tool_calls and tool_call_id are carried across too. Without
    // them, forking a chat that used tools silently dropped every tool call and
    // every attachment, and the branch ended in an empty assistant message.
    // `sources` and `run_id` are carried too. Every column a message has must
    // be listed here: a column left out is dropped from the fork in silence,
    // which is how tool calls and attachments were lost before, and how the
    // citations under a forked answer would disappear.
    let mut select_stmt = conn.prepare(
        "SELECT role, content, model_id, created_at, sort_order, parent_id,
                attachments, tool_calls, tool_call_id, sources, run_id, noted
         FROM messages WHERE id = ?1"
    ).map_err(|e| e.to_string())?;

    let mut insert_stmt = conn.prepare(
        "INSERT INTO messages (id, session_id, role, content, model_id, created_at, sort_order,
                               parent_id, attachments, tool_calls, tool_call_id, sources, run_id, noted)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)"
    ).map_err(|e| e.to_string())?;

    for old_id in input.message_ids {
        let mut rows = select_stmt.query(params![old_id]).map_err(|e| e.to_string())?;
        if let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let new_msg_id = uuid::Uuid::new_v4().to_string();
            let role: String = row.get(0).unwrap();
            let content: String = row.get(1).unwrap();
            let model_id: Option<String> = row.get(2).unwrap();
            let created_at: String = row.get(3).unwrap();
            let sort_order: i64 = row.get(4).unwrap();
            let old_parent_id: Option<String> = row.get(5).unwrap();
            let attachments: Option<String> = row.get(6).unwrap();
            let tool_calls: Option<String> = row.get(7).unwrap();
            let tool_call_id: Option<String> = row.get(8).unwrap();
            let sources: Option<String> = row.get(9).unwrap();
            let run_id: Option<String> = row.get(10).unwrap();
            let noted: bool = row.get(11).unwrap();

            let new_parent_id = old_parent_id.and_then(|p| id_map.get(&p).cloned());

            insert_stmt.execute(params![
                new_msg_id, new_session_id, role, content, model_id, created_at, sort_order,
                new_parent_id, attachments, tool_calls, tool_call_id, sources, run_id, noted
            ]).map_err(|e| e.to_string())?;

            id_map.insert(old_id, new_msg_id);
        }
    }

    // 4. The fork uses the same drafts. Their cards in the copied answers
    // must still open, and the model in the fork must see them.
    crate::core::drafts::copy_links(&conn, &input.session_id, &new_session_id)?;
    // And what it found out: the steps that say so are not sent again.
    crate::core::work::copy(&conn, &input.session_id, &new_session_id)?;

    Ok(Session {
        id: new_session_id,
        title: new_title,
        tag: orig_session.tag,
        model_id: orig_session.model_id,
        provider_id: orig_session.provider_id,
        is_pinned: false,
        preview: orig_session.preview,
        project_id: orig_session.project_id,
        summary: None,
        summary_updated_at: None,
        tools: orig_session.tools,
        archived: false,
        incognito: false,
        created_at: now.clone(),
        updated_at: now,
    })
}

/// Every column of `messages`, as `fork_session` above copies them.
///
/// `id` and `session_id` are new in the fork, so they are not copied. Every
/// other column must be. Twice now a column was added and the fork kept quiet
/// about dropping it, so the test below holds this list against the real table
/// instead of trusting a reader to notice.
#[cfg(test)]
const FORKED_COLUMNS: &[&str] = &[
    "role",
    "content",
    "model_id",
    "created_at",
    "sort_order",
    "parent_id",
    "attachments",
    "tool_calls",
    "tool_call_id",
    "sources",
    "run_id",
    "noted",
];

#[cfg(test)]
mod tests {
    use super::{erase, erase_incognito, move_session, FORKED_COLUMNS};
    use crate::db::Database;

    #[test]
    fn fork_copies_every_column_a_message_has() {
        let db = Database::new(":memory:").unwrap();
        let conn = db.conn.lock().unwrap();
        let mut stmt = conn.prepare("PRAGMA table_info(messages)").unwrap();
        let columns: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(1))
            .unwrap()
            .map(Result::unwrap)
            .collect();

        for column in &columns {
            if column == "id" || column == "session_id" {
                continue;
            }
            assert!(
                FORKED_COLUMNS.contains(&column.as_str()),
                "`messages` has a column `{column}` that fork_session does not copy. \
                 Add it to the SELECT, the INSERT and FORKED_COLUMNS, or a forked \
                 chat loses it without saying so."
            );
        }

        // And the other way, so a column dropped from the table does not leave
        // a name here that the SQL still asks for.
        for name in FORKED_COLUMNS {
            assert!(
                columns.iter().any(|c| c == name),
                "fork_session copies `{name}`, which `messages` no longer has."
            );
        }
    }

    #[test]
    fn a_moved_chat_takes_its_drafts_along() {
        let db = Database::new(":memory:").unwrap();
        let conn = db.conn.lock().unwrap();
        conn.execute_batch(
            "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', '', '');
             INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('s', 'x', '', 'old'), ('t', 'y', '', '');
             INSERT INTO drafts (id, origin_session_id, kind, title, created_at, updated_at)
             VALUES ('d', 's', 'document', 'D', '', ''), ('e', 't', 'document', 'E', '', '');",
        )
        .unwrap();
        let of = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, Option<String>>(0)).unwrap();
        move_session(&conn, "s", "p").unwrap();
        assert_eq!(of("SELECT project_id FROM sessions WHERE id = 's'").as_deref(), Some("p"));
        assert_eq!(of("SELECT project_id FROM drafts WHERE id = 'd'").as_deref(), Some("p"));
        assert_eq!(of("SELECT project_id FROM drafts WHERE id = 'e'"), None);
        assert_eq!(of("SELECT updated_at FROM sessions WHERE id = 's'").as_deref(), Some("old"));
        move_session(&conn, "s", "").unwrap();
        assert_eq!(of("SELECT project_id FROM sessions WHERE id = 's'"), None);
        assert!(move_session(&conn, "s", "gone").is_err(), "a workspace that is not there");
    }

    #[test]
    fn a_deleted_chat_takes_its_files_and_its_words_along() {
        let dir = std::env::temp_dir().join(format!("anukri-erase-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.db");
        let db = Database::new(path.to_str().unwrap()).unwrap();
        let [secret, shared, picture] = [(); 3].map(|_| uuid::Uuid::new_v4().to_string());
        for f in [&secret, &shared, &picture] {
            std::fs::write(dir.join(f), "x").unwrap();
        }
        {
            let conn = db.conn.lock().unwrap();
            conn.execute_batch(&format!(
                "INSERT INTO sessions (id, title, created_at, updated_at, incognito) VALUES ('i', 'x', '', '', 1), ('n', 'y', '', '', 0), ('o', 'z', '', '', 0);
                 INSERT INTO documents (object_id, owner, name, status, created_at, updated_at) VALUES ('{secret}', 'i', 'a.pdf', 'ready', '', '');
                 INSERT INTO messages (id, session_id, role, content, created_at, sort_order, attachments) VALUES
                   ('1', 'i', 'user', 'zebracorn', '', 0, '[{{\"objectId\":\"{secret}\"}},{{\"objectId\":\"{shared}\"}},{{\"objectId\":\"../t.db\"}}]'),
                   ('2', 'n', 'user', 'kept', '', 0, '[{{\"objectId\":\"{shared}\"}}]'),
                   ('3', 'o', 'user', 'gone', '', 0, '[{{\"objectId\":\"{picture}\"}}]');"
            ))
            .unwrap();
        }
        let words = || {
            ["t.db", "t.db-wal"].iter().any(|f| {
                std::fs::read(dir.join(f)).unwrap_or_default().windows(9).any(|w| w == b"zebracorn")
            })
        };
        assert!(words(), "the test must be able to find them");
        erase_incognito(&db, &dir).unwrap();
        assert!(!words(), "the words are still in the file");
        assert!(!dir.join(&secret).exists() && dir.join(&shared).exists() && path.exists());
        let conn = db.conn.lock().unwrap();
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM sessions", [], |r| r.get::<_, i64>(0)).unwrap(), 2);
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM documents", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
        erase(&conn, &dir, "o").unwrap();
        assert!(!dir.join(&picture).exists(), "a normal chat takes its pictures along too");
        drop(conn);
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }
}
