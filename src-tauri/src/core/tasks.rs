//! The task list the harness owns.
//!
//! Phase 5, T5.2. Principle P4 says the harness plans and the model does one
//! small step, and that the plan lives in SQLite rather than in the model's
//! head. This is that store.
//!
//! The model writes the whole list at once, instead of adding and ticking off
//! one task at a time. A weak model loses track of an index between steps, and
//! a list it rewrites in full can never drift out of step with what it thinks
//! the plan is. The cost is a few dozen tokens per write, which is nothing
//! against a 32768-token window.
//!
//! A task is never deleted by the model. `dropped` is a status, so a plan that
//! was abandoned still says it was. Only the person can delete one.

use crate::db::Database;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::State;

/// The statuses a task may hold, in the order a task passes through them.
pub const STATUSES: &[&str] = &["todo", "doing", "done", "dropped"];

/// How many tasks one chat may hold.
///
/// The list goes into every prompt, so it cannot be allowed to grow without
/// limit. Twenty is more than any one chat has needed, and a model that asks
/// for more is told plainly rather than having its list silently cut.
pub const MAX_TASKS: usize = 20;

/// The longest one task may be, in characters.
pub const MAX_TASK_CHARS: usize = 200;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Task {
    pub id: String,
    pub session_id: String,
    pub idx: i64,
    pub text: String,
    pub status: String,
    pub created_at: String,
    pub updated_at: String,
}

/// Every task of one chat, in the order a person reads them.
pub fn list(db: &Database, session_id: &str) -> Result<Vec<Task>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, session_id, idx, text, status, created_at, updated_at
             FROM tasks WHERE session_id = ?1 ORDER BY idx ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![session_id], |row| {
            Ok(Task {
                id: row.get(0)?,
                session_id: row.get(1)?,
                idx: row.get(2)?,
                text: row.get(3)?,
                status: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let out = rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
    Ok(out)
}

/// One task as the model sends it.
#[derive(Debug, Clone, Deserialize)]
pub struct TaskInput {
    pub text: String,
    #[serde(default)]
    pub status: Option<String>,
}

/// Replace a chat's whole list.
///
/// A task that is still there under the same text keeps its id and the time it
/// was created, so the list does not look brand new every time the model
/// rewrites it.
pub fn replace(db: &Database, session_id: &str, tasks: &[TaskInput]) -> Result<Vec<Task>, String> {
    if tasks.len() > MAX_TASKS {
        return Err(format!(
            "That is {} tasks. A list may hold at most {}. Send a shorter plan.",
            tasks.len(),
            MAX_TASKS
        ));
    }
    for t in tasks {
        if t.text.trim().is_empty() {
            return Err("A task cannot be empty.".into());
        }
        if t.text.chars().count() > MAX_TASK_CHARS {
            return Err(format!(
                "\"{}...\" is longer than {} characters. A task is one short line.",
                t.text.chars().take(30).collect::<String>(),
                MAX_TASK_CHARS
            ));
        }
        if let Some(s) = &t.status {
            if !STATUSES.contains(&s.as_str()) {
                return Err(format!(
                    "\"{}\" is not a status. Use one of: {}.",
                    s,
                    STATUSES.join(", ")
                ));
            }
        }
    }

    let now = crate::core::now_rfc3339();
    let mut conn = db.conn.lock().map_err(|e| e.to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    // What is there now, so a task that survives keeps its id and birth time.
    let old: Vec<(String, String, String)> = {
        let mut stmt = tx
            .prepare("SELECT id, text, created_at FROM tasks WHERE session_id = ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![session_id], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };

    tx.execute("DELETE FROM tasks WHERE session_id = ?1", params![session_id])
        .map_err(|e| e.to_string())?;

    let mut used: Vec<usize> = Vec::new();
    for (i, t) in tasks.iter().enumerate() {
        let text = t.text.trim();
        let same = old
            .iter()
            .enumerate()
            .find(|(j, (_, old_text, _))| old_text == text && !used.contains(j));
        let (id, created_at) = match same {
            Some((j, (id, _, created))) => {
                used.push(j);
                (id.clone(), created.clone())
            }
            None => (uuid::Uuid::new_v4().to_string(), now.clone()),
        };
        tx.execute(
            "INSERT INTO tasks (id, session_id, idx, text, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                id,
                session_id,
                i as i64,
                text,
                t.status.as_deref().unwrap_or("todo"),
                created_at,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.commit().map_err(|e| e.to_string())?;
    // The lock must go before `list` asks for it again, or this waits on
    // itself for ever. `drop` says that; letting it fall out of scope at the
    // end of the function does not.
    drop(conn);
    list(db, session_id)
}

/// The list as the model reads it in the prompt, or nothing when it is empty.
pub fn render(tasks: &[Task]) -> Option<String> {
    if tasks.is_empty() {
        return None;
    }
    let mut out = String::from(
        "Your task list for this chat. Keep it current with `set_tasks`: send the \
         whole list back with the statuses changed. Do one task at a time.\n",
    );
    for t in tasks {
        let mark = match t.status.as_str() {
            "done" => "x",
            "doing" => ">",
            "dropped" => "-",
            _ => " ",
        };
        out.push_str(&format!("[{}] {}\n", mark, t.text));
    }
    Some(out)
}

// ── commands ─────────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn get_tasks(session_id: String, db: State<'_, Database>) -> Result<Vec<Task>, String> {
    list(&db, &session_id)
}

/// The person's own edit of the list. Same path as the model's, so there is
/// one way a list changes and one set of rules about what a valid list is.
#[tauri::command]
pub async fn set_tasks(
    session_id: String,
    tasks: Vec<TaskInput>,
    db: State<'_, Database>,
) -> Result<Vec<Task>, String> {
    replace(&db, &session_id, &tasks)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Database {
        let db = Database::new(":memory:").unwrap();
        {
            let conn = db.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('s', 't', 'now', 'now')",
                [],
            )
            .unwrap();
        }
        db
    }

    fn input(text: &str, status: Option<&str>) -> TaskInput {
        TaskInput {
            text: text.into(),
            status: status.map(String::from),
        }
    }

    #[test]
    fn a_list_is_written_and_read_back_in_order() {
        let db = db();
        let out = replace(
            &db,
            "s",
            &[input("Read the file", None), input("Fix the bug", None)],
        )
        .unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].text, "Read the file");
        assert_eq!(out[1].idx, 1);
        assert!(out.iter().all(|t| t.status == "todo"));
    }

    #[test]
    fn a_task_that_survives_a_rewrite_keeps_its_id() {
        let db = db();
        let first = replace(&db, "s", &[input("Read the file", None)]).unwrap();
        let second = replace(
            &db,
            "s",
            &[input("Read the file", Some("done")), input("Fix the bug", None)],
        )
        .unwrap();
        assert_eq!(first[0].id, second[0].id, "same task, same id");
        assert_eq!(second[0].status, "done");
        assert_ne!(second[1].id, first[0].id);
    }

    #[test]
    fn the_same_text_twice_makes_two_tasks() {
        let db = db();
        replace(&db, "s", &[input("Check it", None)]).unwrap();
        let out = replace(&db, "s", &[input("Check it", None), input("Check it", None)]).unwrap();
        assert_eq!(out.len(), 2);
        assert_ne!(out[0].id, out[1].id);
    }

    #[test]
    fn an_empty_list_clears_the_chat() {
        let db = db();
        replace(&db, "s", &[input("Something", None)]).unwrap();
        assert!(replace(&db, "s", &[]).unwrap().is_empty());
        assert!(list(&db, "s").unwrap().is_empty());
    }

    #[test]
    fn a_bad_list_is_refused_and_changes_nothing() {
        let db = db();
        replace(&db, "s", &[input("Keep me", None)]).unwrap();

        assert!(replace(&db, "s", &[input("", None)]).is_err());
        assert!(replace(&db, "s", &[input("x", Some("finished"))]).is_err());
        assert!(replace(&db, "s", &[input(&"x".repeat(MAX_TASK_CHARS + 1), None)]).is_err());
        let too_many: Vec<TaskInput> = (0..MAX_TASKS + 1).map(|i| input(&i.to_string(), None)).collect();
        assert!(replace(&db, "s", &too_many).is_err());

        let still = list(&db, "s").unwrap();
        assert_eq!(still.len(), 1, "a refused write leaves the old list alone");
        assert_eq!(still[0].text, "Keep me");
    }

    #[test]
    fn an_empty_list_renders_nothing() {
        assert!(render(&[]).is_none());
    }

    #[test]
    fn the_rendered_list_shows_what_is_done() {
        let db = db();
        let tasks = replace(
            &db,
            "s",
            &[
                input("First", Some("done")),
                input("Second", Some("doing")),
                input("Third", None),
                input("Fourth", Some("dropped")),
            ],
        )
        .unwrap();
        let text = render(&tasks).unwrap();
        assert!(text.contains("[x] First"), "{text}");
        assert!(text.contains("[>] Second"), "{text}");
        assert!(text.contains("[ ] Third"), "{text}");
        assert!(text.contains("[-] Fourth"), "{text}");
    }
}
