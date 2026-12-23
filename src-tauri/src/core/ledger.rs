//! Writing runs, steps and events to the database.
//!
//! Every function here takes the connection for the shortest possible time.
//! The whole app shares one `Mutex<Connection>`, and a run now hammers it from
//! a background task while the UI reads from it, so a lock held across a slow
//! operation would freeze the window. The one disk read here, of project
//! files, happens after the lock is released.

use crate::core::events::RunEvent;
use crate::db::Database;
use rusqlite::params;

pub type LedgerResult<T> = Result<T, String>;

/// Insert the run row and return its id.
pub fn create_run(
    db: &Database,
    run_id: &str,
    session_id: &str,
    model_id: &str,
    step_cap: usize,
) -> LedgerResult<()> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO runs (id, session_id, model_id, status, step_cap, steps_used, started_at)
         VALUES (?1, ?2, ?3, 'running', ?4, 0, ?5)",
        params![
            run_id,
            session_id,
            model_id,
            step_cap as i64,
            crate::core::now_rfc3339()
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn finish_run(
    db: &Database,
    run_id: &str,
    status: &str,
    steps_used: usize,
    error: Option<&str>,
) -> LedgerResult<()> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE runs SET status = ?1, steps_used = ?2, error = ?3, ended_at = ?4 WHERE id = ?5",
        params![
            status,
            steps_used as i64,
            error,
            crate::core::now_rfc3339(),
            run_id
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Insert a step as started and return its id.
pub fn start_step(
    db: &Database,
    run_id: &str,
    idx: usize,
    kind: &str,
    tool_name: Option<&str>,
) -> LedgerResult<String> {
    let id = uuid::Uuid::new_v4().to_string();
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO steps (id, run_id, idx, kind, tool_name, status, started_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 'running', ?6)",
        params![
            id,
            run_id,
            idx as i64,
            kind,
            tool_name,
            crate::core::now_rfc3339()
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(id)
}

#[allow(clippy::too_many_arguments)]
pub fn finish_step(
    db: &Database,
    step_id: &str,
    status: &str,
    detail: Option<&str>,
    prompt_tokens: Option<u64>,
    eval_tokens: Option<u64>,
    done_reason: Option<&str>,
) -> LedgerResult<()> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE steps SET status = ?1, detail = ?2, prompt_tokens = ?3, eval_tokens = ?4,
                          done_reason = ?5, ended_at = ?6
         WHERE id = ?7",
        params![
            status,
            detail,
            prompt_tokens.map(|v| v as i64),
            eval_tokens.map(|v| v as i64),
            done_reason,
            crate::core::now_rfc3339(),
            step_id
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Store one structural event. Token events are dropped here.
///
/// The sequence number is derived from what is already stored rather than from
/// a counter held in memory. An in-memory counter was wrong: the run's first
/// event is written by `start_run` and the rest by the spawned loop, so two
/// separate counters both started at one and the numbers collided.
pub fn record_event(db: &Database, event: &RunEvent) -> LedgerResult<()> {
    if !event.is_durable() {
        return Ok(());
    }
    let payload = serde_json::to_string(event).map_err(|e| e.to_string())?;
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO run_events (run_id, seq, kind, payload, created_at)
         VALUES (
            ?1,
            (SELECT COALESCE(MAX(seq), 0) + 1 FROM run_events WHERE run_id = ?1),
            ?2, ?3, ?4
         )",
        params![
            event.run_id(),
            event.kind(),
            payload,
            crate::core::now_rfc3339()
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// The numbered passages an answer could cite, as JSON. See `docs::Sources`.
pub fn set_message_sources(db: &Database, message_id: &str, json: &str) -> LedgerResult<()> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute("UPDATE messages SET sources = ?2 WHERE id = ?1", params![message_id, json])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// How many citations or quotations in a run's answer could not be found.
/// What the answers above a message were given, the newest answer first: only
/// the ones in its own thread, because another version of an answer can use the
/// same number for something else (T9.66).
pub fn sources_above(db: &Database, message_id: &str) -> Vec<Vec<crate::core::docs::Hit>> {
    let Ok(conn) = db.conn.lock() else { return vec![] };
    // Messages from before branches existed have no parent: the one before.
    let Ok(mut stmt) = conn.prepare(
        "WITH RECURSIVE up(id, up_id, sources, depth) AS (
             SELECT id, COALESCE(parent_id, (SELECT p.id FROM messages p WHERE p.session_id = m.session_id AND p.sort_order < m.sort_order ORDER BY p.sort_order DESC LIMIT 1)), sources, 0
             FROM messages m WHERE id = ?1
             UNION ALL
             SELECT m.id, COALESCE(m.parent_id, (SELECT p.id FROM messages p WHERE p.session_id = m.session_id AND p.sort_order < m.sort_order ORDER BY p.sort_order DESC LIMIT 1)), m.sources, up.depth + 1
             FROM messages m JOIN up ON m.id = up.up_id
         )
         SELECT sources FROM up WHERE sources IS NOT NULL ORDER BY depth",
    ) else {
        return vec![];
    };
    stmt.query_map(params![message_id], |r| r.get::<_, String>(0))
        .map(|rows| rows.flatten().filter_map(|j| serde_json::from_str(&j).ok()).collect())
        .unwrap_or_default()
}

pub fn set_unfound_sources(db: &Database, run_id: &str, count: usize) -> LedgerResult<()> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute("UPDATE runs SET unfound_sources = ?2 WHERE id = ?1", params![run_id, count as i64])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Append a message and return its id.
///
/// This duplicates the insert in `commands::messages::create_message` rather
/// than calling it, because that one is a Tauri command that takes `State` and
/// the loop has only a `&Database`.
/// Every argument here is one column of the row being written, so grouping
/// them into a struct would only move the same list somewhere else.
#[allow(clippy::too_many_arguments)]
pub fn append_message(
    db: &Database,
    session_id: &str,
    role: &str,
    content: &str,
    model_id: Option<&str>,
    parent_id: Option<&str>,
    tool_calls: Option<&str>,
    tool_call_id: Option<&str>,
    // `run_id`: the run that wrote this message. Both callers are the loop, so
    // it is never unknown: a message the loop wrote can always name its run.
    run_id: &str,
) -> LedgerResult<String> {
    let id = uuid::Uuid::new_v4().to_string();
    let now = crate::core::now_rfc3339();
    let conn = db.conn.lock().map_err(|e| e.to_string())?;

    let sort_order: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM messages WHERE session_id = ?1",
            params![session_id],
            |row| row.get(0),
        )
        .unwrap_or(0);

    conn.execute(
        "INSERT INTO messages (id, session_id, role, content, model_id, created_at, sort_order,
                               parent_id, attachments, tool_calls, tool_call_id, run_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9, ?10, ?11)",
        params![
            id,
            session_id,
            role,
            content,
            model_id,
            now,
            sort_order,
            parent_id,
            tool_calls,
            tool_call_id,
            run_id
        ],
    )
    .map_err(|e| e.to_string())?;

    if role == "assistant" && !content.is_empty() {
        let preview: String = content.chars().take(100).collect();
        conn.execute(
            "UPDATE sessions SET preview = ?1, updated_at = ?2 WHERE id = ?3",
            params![preview, now, session_id],
        )
        .map_err(|e| e.to_string())?;
    }

    Ok(id)
}

/// The workspace folder for the project a session belongs to, if any.
pub fn workspace_root_for_session(db: &Database, session_id: &str) -> Option<String> {
    let conn = db.conn.lock().ok()?;
    conn.query_row(
        "SELECT p.workspace_root
         FROM sessions s JOIN projects p ON p.id = s.project_id
         WHERE s.id = ?1",
        params![session_id],
        |row| row.get::<_, Option<String>>(0),
    )
    .ok()
    .flatten()
}

/// Which project a session belongs to. This is also the memory-block scope,
/// so a loose chat gets the global blocks and a project chat gets its own.
pub fn project_for_session(db: &Database, session_id: &str) -> Option<String> {
    let conn = db.conn.lock().ok()?;
    conn.query_row(
        "SELECT project_id FROM sessions WHERE id = ?1",
        params![session_id],
        |row| row.get::<_, Option<String>>(0),
    )
    .ok()
    .flatten()
    .filter(|p| !p.is_empty())
}

/// A chat that is not kept (T8.27). When it cannot be known, it is not one:
/// the lists leave these chats out by themselves.
pub fn is_incognito(db: &Database, session_id: &str) -> bool {
    let Ok(conn) = db.conn.lock() else { return false };
    conn.query_row("SELECT incognito FROM sessions WHERE id = ?1", params![session_id], |r| r.get(0)).unwrap_or(false)
}

/// The persona prompt for a session: its project's own, else the default one
/// chosen in Settings. The default was shown and could be picked, but nothing
/// ever read it, so it changed nothing (found with T9.40).
pub fn persona_for_session(db: &Database, session_id: &str) -> Option<String> {
    let conn = db.conn.lock().ok()?;
    conn.query_row(
        "SELECT pe.prompt
         FROM sessions s
         LEFT JOIN projects p ON p.id = s.project_id
         JOIN personas pe ON pe.id = COALESCE(
             NULLIF(p.persona_id, ''),
             (SELECT value FROM settings WHERE key = 'default_persona_id'),
             'default-assistant')
         WHERE s.id = ?1",
        params![session_id],
        |row| row.get::<_, String>(0),
    )
    .ok()
    .filter(|p| !p.trim().is_empty())
}

/// What the user told this project to do, plus its description.
pub fn instructions_for_session(db: &Database, session_id: &str) -> Option<String> {
    let conn = db.conn.lock().ok()?;
    let (name, description, instructions) = conn
        .query_row(
            "SELECT p.name, p.description, p.instructions
             FROM sessions s JOIN projects p ON p.id = s.project_id
             WHERE s.id = ?1",
            params![session_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                ))
            },
        )
        .ok()?;

    let mut parts = vec![name];
    for extra in [description, instructions].into_iter().flatten() {
        if !extra.trim().is_empty() {
            parts.push(extra.trim().to_string());
        }
    }
    // The name alone is not an instruction, so it is not worth a section.
    if parts.len() == 1 {
        return None;
    }
    Some(parts.join("\n"))
}

/// The project's knowledge-base files, as the user asked for each one.
///
/// Each file has an `include_mode`. `reference` files are never sent: the user
/// marked them "not injected into prompts automatically". `summary` files send
/// their summary instead of the text, falling back to the text until a summary
/// exists. Everything else sends the whole text.
///
/// The text of a file added since the object store arrived lives in
/// `objects_dir/<object_id>`, and its `content_text` column is empty. Only very
/// old files carry their text in the column. Both are read here. The files are
/// read after the lock is released, so no disk I/O happens under it.
///
/// Whole files only. The assembler decides whether they fit; cutting one here
/// would hide the fact that anything was cut.
pub fn project_files_for_session(
    db: &Database,
    session_id: &str,
    objects_dir: Option<&std::path::Path>,
) -> Vec<ProjectFileText> {
    type Row = (String, String, Option<String>, String, Option<String>, Option<String>, Option<String>);
    let rows: Vec<Row> = {
        let Ok(conn) = db.conn.lock() else {
            return vec![];
        };
        // "search" files are not sent whole: their matching passages come
        // through the documents section instead.
        let Ok(mut stmt) = conn.prepare(
            "SELECT f.name, f.include_mode, f.summary, f.content_text, f.object_id, d.status, d.text
             FROM sessions s
             JOIN project_files f ON f.project_id = s.project_id
             LEFT JOIN documents d ON d.object_id = f.object_id
             WHERE s.id = ?1 AND f.include_mode NOT IN ('reference', 'search')
             ORDER BY f.created_at ASC",
        ) else {
            return vec![];
        };
        stmt.query_map(params![session_id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?))
        })
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default()
    };

    rows.into_iter()
        .filter_map(|(name, mode, summary, content_text, object_id, doc_status, doc_text)| {
            let summary = summary.filter(|s| !s.trim().is_empty());
            let body = match summary {
                Some(s) if mode == "summary" => s,
                _ if !content_text.trim().is_empty() => content_text,
                // A file the document reader has seen: its extracted text, and
                // never the raw bytes, which for a PDF or Word file are binary.
                _ if doc_status.is_some() => {
                    let text = doc_text.filter(|_| doc_status.as_deref() == Some("ready"))?;
                    crate::core::docs::spoken(&name, text)
                }
                _ => read_object(objects_dir?, object_id.as_deref()?)?,
            };
            (!body.trim().is_empty()).then_some(ProjectFileText {
                n: 0,
                name,
                object_id: object_id.unwrap_or_default(),
                body,
            })
        })
        .collect()
}

/// A project file that goes into the prompt whole, or as its summary.
///
/// It carries `object_id` because a file in the prompt is a source like any
/// other: the model may cite it, and a citation has to lead back to a file
/// (T9.24). Before this it was only a name and a body, so nothing could
/// number it, and citing it was reported to the reader as an invented source.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectFileText {
    /// Its source number in the answer, [n]. 0 until it is numbered.
    pub n: usize,
    pub name: String,
    pub object_id: String,
    pub body: String,
}

/// Read a stored object's text. The id comes from the database, but it is
/// still only accepted as a bare file name, so a bad row cannot point outside
/// the object store.
fn read_object(dir: &std::path::Path, id: &str) -> Option<String> {
    let plain = std::path::Path::new(id).file_name().and_then(|n| n.to_str()) == Some(id);
    if !plain {
        return None;
    }
    std::fs::read_to_string(dir.join(id)).ok()
}

/// Cached summaries of the other chats in this project.
///
/// Only what is already stored. Summarising a stale chat means another model
/// call, which belongs where the user can see it happen, not inside a run
/// that is already waiting on the model.
pub fn sibling_summaries(db: &Database, session_id: &str) -> Vec<(String, String)> {
    let Ok(conn) = db.conn.lock() else {
        return vec![];
    };
    let Ok(mut stmt) = conn.prepare(
        "SELECT o.title, o.summary
         FROM sessions s
         JOIN sessions o ON o.project_id = s.project_id AND o.id <> s.id
         WHERE s.id = ?1 AND s.project_id IS NOT NULL
           AND o.summary IS NOT NULL AND TRIM(o.summary) <> ''
         ORDER BY o.updated_at DESC
         LIMIT 20",
    ) else {
        return vec![];
    };
    stmt.query_map(params![session_id], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })
    .map(|rows| rows.filter_map(|r| r.ok()).collect())
    .unwrap_or_default()
}

/// Read a setting, for the values the loop needs before it starts.
pub fn setting(db: &Database, key: &str) -> Option<String> {
    let conn = db.conn.lock().ok()?;
    conn.query_row(
        "SELECT value FROM settings WHERE key = ?1",
        params![key],
        |row| row.get::<_, String>(0),
    )
    .ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chat_gets_its_projects_persona_or_the_default_one() {
        let db = Database::new(":memory:").unwrap();
        db.conn
            .lock()
            .unwrap()
            .execute_batch(
                "INSERT INTO personas (id, name, prompt, created_at, updated_at) VALUES ('a', 'A', 'Be A.', '', ''), ('b', 'B', 'Be B.', '', '');
                 UPDATE settings SET value = 'a' WHERE key = 'default_persona_id';
                 INSERT INTO projects (id, name, persona_id, created_at, updated_at) VALUES ('p', 'P', 'b', '', ''), ('q', 'Q', NULL, '', '');
                 INSERT INTO sessions (id, project_id, created_at, updated_at) VALUES ('own', 'p', '', ''), ('none', 'q', '', ''), ('loose', NULL, '', '');",
            )
            .unwrap();
        assert_eq!(persona_for_session(&db, "own").as_deref(), Some("Be B."));
        assert_eq!(persona_for_session(&db, "none").as_deref(), Some("Be A."));
        assert_eq!(persona_for_session(&db, "loose").as_deref(), Some("Be A."));
    }

    #[test]
    fn sources_come_from_the_answers_above_and_not_from_another_version() {
        let db = Database::new(":memory:").unwrap();
        let of = |n: usize, text: &str| format!(r#"[{{"n":{n},"object_id":"o","file":"f","page":1,"heading":null,"text":"{text}"}}]"#);
        {
            let conn = db.conn.lock().unwrap();
            conn.execute("INSERT INTO sessions (id, created_at, updated_at) VALUES ('s', '', '')", []).unwrap();
            // u1 has no parent, as in old chats. a1x is another version of a1.
            for (i, (id, parent, sources)) in [
                ("u1", None, None),
                ("a1", Some("u1"), Some(of(1, "kept"))),
                ("a1x", Some("u1"), Some(of(1, "other version"))),
                ("u2", Some("a1"), None),
                ("a2", Some("u2"), Some(of(2, "newest"))),
                ("u3", Some("a2"), None),
            ]
            .into_iter()
            .enumerate()
            {
                conn.execute(
                    "INSERT INTO messages (id, session_id, role, content, created_at, sort_order, parent_id, sources) VALUES (?1, 's', 'user', '', '', ?2, ?3, ?4)",
                    params![id, i as i64, parent, sources],
                )
                .unwrap();
            }
        }
        let texts: Vec<String> = sources_above(&db, "u3").into_iter().flatten().map(|h| h.text).collect();
        assert_eq!(texts, ["newest", "kept"]);
    }

    #[test]
    fn files_go_in_the_way_the_user_chose() {
        // Files added through the app keep their text in the object store and
        // leave `content_text` empty. Reading only the column, as the first
        // Rust version did, sent no file text at all.
        let dir = std::env::temp_dir().join(format!("anukri-objects-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("obj-1"), "text from the object store").unwrap();
        std::fs::write(dir.join("obj-2"), "secret text").unwrap();
        std::fs::write(dir.join("obj-4"), "unsummarised").unwrap();

        let db = Database::new(":memory:").unwrap();
        db.conn
            .lock()
            .unwrap()
            .execute_batch(
                "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', '', '');
                 INSERT INTO sessions (id, project_id, created_at, updated_at) VALUES ('s', 'p', '', '');
                 INSERT INTO project_files (id, project_id, name, content_text, object_id, include_mode, summary, created_at) VALUES
                   ('1', 'p', 'inline.md', '',            'obj-1',       'inline',    NULL,        '1'),
                   ('2', 'p', 'ref.md',    '',            'obj-2',       'reference', NULL,        '2'),
                   ('3', 'p', 'sum.md',    '',            'obj-3',       'summary',   'short sum', '3'),
                   ('4', 'p', 'nosum.md',  '',            'obj-4',       'summary',   NULL,        '4'),
                   ('5', 'p', 'old.md',    'legacy text', NULL,          'inline',    NULL,        '5'),
                   ('6', 'p', 'evil.md',   '',            '../obj-1',    'inline',    NULL,        '6'),
                   ('7', 'p', 'gone.md',   '',            'missing',     'inline',    NULL,        '7');",
            )
            .unwrap();

        let files = project_files_for_session(&db, "s", Some(&dir));
        std::fs::remove_dir_all(&dir).ok();
        assert_eq!(
            files.iter().map(|f| (f.name.as_str(), f.body.as_str())).collect::<Vec<_>>(),
            vec![
                ("inline.md", "text from the object store"),
                ("sum.md", "short sum"),
                ("nosum.md", "unsummarised"),
                ("old.md", "legacy text"),
            ],
            "reference files stay out, summaries replace text, and an object id is a bare name only"
        );
        // Each one carries its object id, so a file in the prompt can be a
        // source and a citation of it can lead back to a file (T9.24).
        // `old.md` is the exception on purpose: it is a row from before the
        // object store, with its text in the column and no id to give. It is
        // still numbered and still citable; only "open the original" would
        // have nothing to open, and that is not built.
        assert_eq!(
            files.iter().map(|f| f.object_id.as_str()).collect::<Vec<_>>(),
            vec!["obj-1", "obj-3", "obj-4", ""],
        );
    }
}
