//! The name of a chat: what it is about, in a few words.
//!
//! A chat starts with the first words of its first message as its name, so it
//! can be found while the model is still busy. After an answer, the helper
//! model gives it a real one. It runs here and not on the chat page, so a chat
//! that was left before the answer came gets its name too. A few older chats
//! that still have their first name are done at the same time.

use crate::core::events::{self, RunEvent};
use crate::core::learn::visible_text;
use crate::core::jobs;
use crate::core::tools::ToolContext;
use crate::db::Database;
use rusqlite::params;
use serde_json::json;
use std::collections::HashSet;
use std::sync::Mutex;
use tauri::AppHandle;

const PROMPT: &str = "You name a chat, so that a person finds it again in a long list.\n\
Say what the chat is about, in three to six words. Name the subject: the thing, the place, the document, the problem.\n\
Do not copy the question, and do not start with words like \"How to\", \"Help with\" or \"Request for\".\n\
Use the language the person writes in. Only the first word and names get a capital letter. No quotation marks, no full \
stop.\n\
If the chat is only a greeting or a test, name it as that, such as \"Quick hello\".";

/// The longest a name may be. Longer than this is a sentence, not a name.
const MAX_CHARS: usize = 60;
/// Characters of each message the model reads.
const READ_CHARS: usize = 1_500;
/// How many older chats get their name after one answer.
const OLDER: usize = 3;

/// Chats that were tried since the app started, so that one the model cannot
/// name is not asked about after every answer.
static TRIED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn first_try(id: &str) -> bool {
    TRIED.lock().map(|mut t| t.get_or_insert_with(HashSet::new).insert(id.to_string())).unwrap_or(false)
}

/// Whether a chat still has the name it started with: the start of its first
/// message (`shortTitle` in `src/utils`), or the name for one with only files.
fn is_first_name(title: &str, question: &str) -> bool {
    let words = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
    let title = words(title);
    let start = title.strip_suffix("...").unwrap_or(&title);
    title == "Document chat" || (!start.is_empty() && words(question).starts_with(start))
}

/// The model's answer as a name, if it can be one.
fn clean(answer: &str) -> Option<String> {
    let line = answer.trim().lines().next()?.trim();
    let name = line.trim_matches(|c: char| "\"'`*#.".contains(c) || c.is_whitespace());
    (!name.is_empty() && name.chars().count() <= MAX_CHARS).then(|| name.to_string())
}

/// The chats to name: this one first, then the newest of the older ones.
fn waiting(db: &Database, session_id: &str) -> Vec<(String, String, String)> {
    let Ok(conn) = db.conn.lock() else { return vec![] };
    let Ok(mut stmt) = conn.prepare(
        "SELECT s.id, s.title,
                (SELECT content FROM messages WHERE session_id = s.id AND role = 'user' ORDER BY created_at LIMIT 1),
                (SELECT content FROM messages WHERE session_id = s.id AND role = 'assistant'
                   AND trim(content, char(10, 13, 32)) != ''
                   -- Only thoughts: what a model writes before it uses a tool.
                   AND trim(content, char(10, 13, 32)) NOT LIKE '%</think>'
                 ORDER BY created_at LIMIT 1)
         FROM sessions s
         WHERE s.incognito = 0
         ORDER BY s.id = ?1 DESC, s.updated_at DESC",
    ) else {
        return vec![];
    };
    let rows = stmt.query_map(params![session_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, Option<String>>(3)?))
    });
    rows.map(|rows| {
        rows.flatten()
            .filter_map(|(id, title, asked, answer)| {
                let asked = asked?;
                let answer = visible_text(&answer?).to_string();
                let ready = !answer.is_empty() && !answer.starts_with("Error: ") && is_first_name(&title, &asked);
                ready.then_some((id, title, format!("Person: {}\n\nAssistant: {}", cut(&asked), cut(&answer))))
            })
            .take(OLDER + 1)
            .collect()
    })
    .unwrap_or_default()
}

fn cut(text: &str) -> String {
    text.chars().take(READ_CHARS).collect()
}

/// Give the chat its name. Stops as soon as the person needs the model again.
pub async fn after_answer(app: &AppHandle, db: &Database, run_id: &str, ctx: &ToolContext, num_ctx: usize, busy: impl Fn() -> bool) {
    let schema = json!({ "type": "object", "properties": { "name": { "type": "string" } }, "required": ["name"] });
    for (id, old, text) in waiting(db, &ctx.session_id) {
        if busy() {
            return;
        }
        if !first_try(&id) {
            continue;
        }
        let name = match jobs::chat_json(&ctx.endpoint, &ctx.helper_model, num_ctx, PROMPT, &text, schema.clone()).await {
            Ok(v) => clean(v["name"].as_str().unwrap_or_default()),
            // The first name stays. A name is a nicety, not worth an alert.
            Err(e) => {
                eprintln!("[naming] no name: {}", e);
                // The server's fault, not the chat's: it gets another turn.
                if let Some(tried) = TRIED.lock().ok().as_mut().and_then(|t| t.as_mut()) {
                    tried.remove(&id);
                }
                return;
            }
        };
        let Some(name) = name else { continue };
        // `title = old`: a name the person typed in the meantime stays.
        let done = db.conn.lock().ok().and_then(|conn| {
            conn.execute("UPDATE sessions SET title = ?1 WHERE id = ?2 AND title = ?3", params![name, id, old]).ok()
        });
        if done == Some(1) {
            events::emit(app, &RunEvent::Named { run_id: run_id.into(), session_id: id, title: name });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_first_name_is_the_start_of_the_message() {
        let q = "Can we build a  mobile app,\nthat streams songs from the radio?";
        assert!(is_first_name("Can we build a mobile app, that streams...", q));
        assert!(is_first_name("Can we build a  mobile app, that ", q), "how it was cut before");
        assert!(is_first_name("Document chat", ""));
        assert!(!is_first_name("Radio app idea", q));
        assert!(!is_first_name("Hi (Branch)", "Hi"), "a branch was named on purpose");
        assert!(!is_first_name("...", q));
    }

    #[test]
    fn a_chat_waits_for_its_name_until_there_is_an_answer() {
        let db = Database::new(":memory:").unwrap();
        let say = |chat: &str, n: i64, role: &str, text: &str| {
            db.conn.lock().unwrap().execute(
                "INSERT INTO messages (id, session_id, role, content, created_at, sort_order) VALUES (?1, ?2, ?3, ?4, ?5, 0)",
                params![format!("{chat}{n}"), chat, role, text, format!("2026-01-01T00:00:0{n}Z")],
            ).unwrap();
        };
        for (id, title) in [("tool", "Write a plan"), ("early", "Write a plan"), ("own", "Pump plan"), ("failed", "Write a plan")] {
            db.conn.lock().unwrap().execute(
                "INSERT INTO sessions (id, title, created_at, updated_at) VALUES (?1, ?2, 'now', 'now')", params![id, title]).unwrap();
            say(id, 1, "user", "Write a plan");
            say(id, 2, "assistant", "<think>I need the tool.</think>\n");
        }
        say("tool", 3, "assistant", "<think>Done.</think>The plan is ready.");
        say("own", 3, "assistant", "The plan is ready.");
        say("failed", 3, "assistant", "Error: the model server is away.");
        let got = waiting(&db, "tool");
        assert_eq!(got.iter().map(|g| g.0.as_str()).collect::<Vec<_>>(), ["tool"]);
        assert!(got[0].2.ends_with("Assistant: The plan is ready."), "{}", got[0].2);
    }

    #[test]
    fn only_a_short_line_is_a_name() {
        assert_eq!(clean("\"Pump seal leak.\"\nBecause").as_deref(), Some("Pump seal leak"));
        assert_eq!(clean("  "), None);
        assert_eq!(clean(&"long ".repeat(20)), None);
    }
}
