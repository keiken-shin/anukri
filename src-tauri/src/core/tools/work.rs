//! `read_work_notes`: the notes that are not in the prompt (T11.36).
//!
//! Those of another chat in the same workspace, and all of this chat when
//! there are too many. The prompt has one line for each such chat, and
//! this opens it, the way an index leads to its pages.

use super::{arg_str, arg_usize, ToolContext};
use crate::core::docs::Hit;
use crate::core::{cite, work};
use crate::db::Database;
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::HashMap;

pub const NAME: &str = "read_work_notes";
pub const NAMES: &[&str] = &[NAME];

/// Characters per call, like a read of a document.
const MOST: usize = 10_000;

pub fn definition() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": NAME,
            "description": "Read the work notes that are not in front of you: those of an earlier chat in this workspace, \
                            by its title, or all of this chat. They say what was found and which pages were read, \
                            so nothing has to be read twice.",
            "parameters": {
                "type": "object",
                "properties": {
                    "chat": { "type": "string", "description": "The title of the earlier chat. Leave it out for this chat." },
                    "from": { "type": "integer", "description": "Start at this note. The first is 1." }
                }
            }
        }
    })
}

/// Another chat of the same workspace that has work notes.
pub struct Sibling {
    pub id: String,
    pub title: String,
    pub summary: Option<String>,
    question: String,
    count: usize,
}

/// The newest first. A chat without a workspace has none, and an incognito
/// chat neither has nor is one.
pub fn siblings(db: &Database, session_id: &str) -> Vec<Sibling> {
    let Ok(conn) = db.conn.lock() else { return vec![] };
    let Ok(mut stmt) = conn.prepare(
        "SELECT o.id, o.title, NULLIF(TRIM(o.summary), ''),
                COALESCE((SELECT m.content FROM messages m WHERE m.session_id = o.id AND m.role = 'user' ORDER BY m.sort_order LIMIT 1), ''),
                (SELECT COUNT(*) FROM work_notes w WHERE w.session_id = o.id) AS n
         FROM sessions s JOIN sessions o ON o.project_id = s.project_id AND o.id <> s.id
         WHERE s.id = ?1 AND s.incognito = 0 AND o.incognito = 0 AND n > 0
         ORDER BY o.updated_at DESC LIMIT 20",
    ) else {
        return vec![];
    };
    stmt.query_map(params![session_id], |r| {
        Ok(Sibling { id: r.get(0)?, title: r.get(1)?, summary: r.get(2)?, question: r.get(3)?, count: r.get::<_, i64>(4)? as usize })
    })
    .map(|r| r.flatten().collect())
    .unwrap_or_default()
}

/// One line for each such chat: what it was about, and how far it came.
pub fn index(db: &Database, session_id: &str) -> Vec<(String, String)> {
    siblings(db, session_id)
        .into_iter()
        .map(|s| {
            let read = work::work_of(db, &s.id).map(|w| work::reading_list(&w.reads, &[])).unwrap_or_default();
            let asked: String = s.question.split("\n\n--- Attachment:").next().unwrap_or_default().split_whitespace().collect::<Vec<_>>().join(" ").chars().take(200).collect();
            let about = s.summary.unwrap_or_else(|| format!("It was asked: \"{asked}\""));
            let read = if read.is_empty() { String::new() } else { format!(" It has read {read}") };
            (s.title, format!("{about}{read} It has {} work notes, which {NAME} opens.", s.count))
        })
        .collect()
}

/// Every source a chat was given, by its number there.
fn sources_of(db: &Database, session_id: &str) -> HashMap<usize, Hit> {
    let Ok(conn) = db.conn.lock() else { return HashMap::new() };
    let Ok(mut stmt) = conn.prepare("SELECT sources FROM messages WHERE session_id = ?1 AND sources IS NOT NULL ORDER BY sort_order") else { return HashMap::new() };
    let rows = stmt.query_map(params![session_id], |r| r.get::<_, String>(0)).map(|r| r.flatten().collect::<Vec<_>>()).unwrap_or_default();
    rows.iter().flat_map(|j| serde_json::from_str::<Vec<Hit>>(j).unwrap_or_default()).map(|h| (h.n, h)).collect()
}

/// A note of another chat, with the numbers its sources have here.
fn with_our_numbers(text: &str, theirs: &HashMap<usize, Hit>, ctx: &ToolContext) -> String {
    let mut out = text.to_string();
    // Through a sign that no note has, so that a new number is not taken for
    // an old one.
    for n in cite::numbers(text) {
        let new = theirs.get(&n).map_or(String::new(), |h| format!("[\u{1}{}]", ctx.sources.add(h.clone())));
        out = out.replace(&format!("[{n}]"), &new);
    }
    out.replace('\u{1}', "")
}

pub fn run(args: &Value, ctx: &ToolContext, db: &Database) -> Value {
    let wanted = arg_str(args, "chat").map(str::trim).filter(|c| !c.is_empty());
    let (title, notes, reads, theirs) = match wanted {
        None => {
            let notes = work::notes(db, &ctx.session_id, &ctx.work_runs);
            ("this chat".to_string(), notes, work::reads(db, &ctx.session_id, &ctx.work_runs), None)
        }
        Some(name) => {
            let all = siblings(db, &ctx.session_id);
            let like = name.to_lowercase();
            let found = all.iter().find(|s| s.title.to_lowercase() == like).or_else(|| all.iter().find(|s| s.title.to_lowercase().contains(&like)));
            let Some(s) = found else {
                let titles: Vec<String> = all.iter().map(|s| format!("\"{}\"", s.title)).collect();
                return json!({ "error": format!("No chat of this workspace with work notes is called \"{name}\". There are: {}.", if titles.is_empty() { "none".into() } else { titles.join(", ") }) });
            };
            match work::work_of(db, &s.id) {
                Ok(w) => (s.title.clone(), w.notes, w.reads, Some(sources_of(db, &s.id))),
                Err(e) => return json!({ "error": e }),
            }
        }
    };
    let from = arg_usize(args, "from").unwrap_or(1).max(1);
    if notes.is_empty() {
        return json!({ "error": format!("There are no work notes in {title} yet.") });
    }
    if from > notes.len() {
        return json!({ "error": format!("There are only {} notes.", notes.len()) });
    }
    let (mut out, mut size) = (Vec::new(), 0);
    for (i, n) in notes.iter().enumerate().skip(from - 1) {
        size += n.text.chars().count() + 8;
        if size > MOST && !out.is_empty() {
            break;
        }
        let text = theirs.as_ref().map_or_else(|| n.text.clone(), |t| with_our_numbers(&n.text, t, ctx));
        out.push(format!("{}. {}", i + 1, text));
    }
    let next = from + out.len();
    let mut v = json!({ "chat": title, "read": work::reading_list(&reads, &[]), "notes": out.join("\n"), "total": notes.len() });
    if next <= notes.len() {
        v["more"] = json!(format!("Call again with from = {next} for the rest."));
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Two chats in one workspace and one in another. The first has notes.
    fn setup() -> (Database, ToolContext) {
        let db = Database::new(":memory:").unwrap();
        let hit = |n: usize| json!({ "n": n, "object_id": "o", "file": "M.pdf", "page": n, "heading": null, "text": format!("page {n}") });
        db.conn
            .lock()
            .unwrap()
            .execute_batch(&format!(
                "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', '', ''), ('x', 'X', '', '');
                 INSERT INTO sessions (id, title, project_id, created_at, updated_at) VALUES ('old', 'The manual', 'p', '', ''), ('new', 'Now', 'p', '', ''), ('far', 'Far', 'x', '', '');
                 INSERT INTO messages (id, session_id, role, content, created_at, sort_order, sources) VALUES
                   ('1', 'old', 'user', 'What does it say?', '', 0, NULL), ('2', 'old', 'assistant', 'A', '', 1, '[{},{}]');",
                hit(1),
                hit(2)
            ))
            .unwrap();
        work::add(&db, "old", None, None, &["It weighs 5 kg [2]".into(), "It is red [1][9]".into()]).unwrap();
        let ctx = ToolContext { session_id: "new".into(), ..Default::default() };
        (db, ctx)
    }

    #[test]
    fn notes_of_another_chat_get_numbers_of_this_one() {
        let (db, ctx) = setup();
        ctx.sources.add(Hit { n: 0, object_id: "z".into(), file: "Z".into(), page: 1, heading: None, text: "z".into() });
        let out = run(&json!({ "chat": "the MANUAL" }), &ctx, &db);
        assert_eq!(out["notes"], "1. It weighs 5 kg [2]\n2. It is red [3]", "{out}");
        assert_eq!(ctx.sources.all().iter().map(|h| (h.n, h.page)).collect::<Vec<_>>(), [(1, 1), (2, 2), (3, 1)]);
        assert!(index(&db, "new")[0].1.starts_with("It was asked: \"What does it say?\" It has 2 work notes"));
    }

    #[test]
    fn a_chat_of_another_workspace_is_not_found() {
        let (db, _) = setup();
        let far = ToolContext { session_id: "far".into(), ..Default::default() };
        assert!(run(&json!({ "chat": "The manual" }), &far, &db)["error"].as_str().unwrap().contains("There are: none"));
        assert!(index(&db, "far").is_empty());
        db.conn.lock().unwrap().execute("UPDATE sessions SET incognito = 1 WHERE id = 'new'", []).unwrap();
        assert!(index(&db, "new").is_empty(), "an incognito chat");
    }

    #[test]
    fn long_notes_come_in_parts() {
        let (db, mut ctx) = setup();
        assert!(run(&json!({}), &ctx, &db)["error"].is_string());
        ctx.work_runs = std::collections::HashSet::from(["r".to_string()]);
        work::add(&db, "new", Some("r"), None, &(0..40).map(|i| format!("note {i} {}", "x".repeat(400))).collect::<Vec<_>>()).unwrap();
        let first = run(&json!({}), &ctx, &db);
        assert_eq!(first["more"], "Call again with from = 25 for the rest.");
        let rest = run(&json!({ "from": "25" }), &ctx, &db);
        assert!(rest["notes"].as_str().unwrap().starts_with("25. note 24") && rest.get("more").is_none());
    }
}
