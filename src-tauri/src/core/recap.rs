//! The start of a long chat, in short.
//!
//! When a chat no longer fits, `context::assemble` leaves out its oldest
//! messages, and the model used to forget them without a word (T8.6). Now they
//! are put in a short summary first. It is kept, so it is written once for a
//! stretch of the chat and not again at every question.
//!
//! Only what the person and Anukri said to each other goes in. What the tools
//! brought is in the work notes (`core/work.rs`): a summary saw only the start
//! of each page, and called what it had not seen "not found" (T11.32).

use crate::core::context;
use crate::core::jobs;
use crate::core::run::ChatMessage;
use crate::db::Database;
use rusqlite::params;
use std::hash::{DefaultHasher, Hash, Hasher};

#[derive(Debug, Clone, PartialEq)]
pub struct Recap {
    /// How many messages, from the start, it stands for. Steps with tools do
    /// not count: they give way to work notes by themselves.
    pub covers: usize,
    pub text: String,
}

/// How much of the room the newest messages keep. The rest is free again, so
/// the next few questions need no new summary.
const KEEP: f64 = 0.6;

/// The longest summary, in characters: about 900 tokens.
const MAX_CHARS: usize = 3000;

const PROMPT: &str = "You keep the running summary of a long chat, because its older messages no longer fit. The \
assistant will see only your summary in their place. Join the summary so far with the new messages.\n\
Keep: what the person wants and asked for, what was decided and why, facts, names, file names, numbers and dates \
exactly, and what is still open. Leave out greetings, repeats and long explanations.\n\
Write short lines that start with \"- \". At most 350 words. Reply with the summary only.";

fn is_said(m: &ChatMessage) -> bool {
    m.role != "tool" && !crate::core::room::calls_tools(m)
}

fn said(history: &[ChatMessage]) -> Vec<&ChatMessage> {
    history.iter().filter(|m| is_said(m)).collect()
}

/// Where the history goes on behind a summary of the first `covers` messages.
pub fn behind(history: &[ChatMessage], covers: usize) -> usize {
    history.iter().enumerate().filter(|(_, m)| is_said(m)).nth(covers).map_or(history.len(), |(i, _)| i)
}

fn hash(messages: &[&ChatMessage]) -> String {
    let mut h = DefaultHasher::new();
    for m in messages {
        (&m.role, &m.content).hash(&mut h);
    }
    format!("{:016x}", h.finish())
}

/// The longest saved summary that stands for the start of this very history.
pub fn load(db: &Database, session_id: &str, history: &[ChatMessage]) -> Option<Recap> {
    let history = said(history);
    let conn = db.conn.lock().ok()?;
    let mut stmt = conn
        .prepare("SELECT covers, hash, content FROM chat_recaps WHERE session_id = ?1 ORDER BY covers DESC")
        .ok()?;
    let rows: Vec<(usize, String, String)> = stmt
        .query_map(params![session_id], |r| Ok((r.get::<_, i64>(0)? as usize, r.get(1)?, r.get(2)?)))
        .ok()?
        .flatten()
        .collect();
    rows.into_iter()
        .find(|(n, h, _)| *n < history.len() && hash(&history[..*n]) == *h)
        .map(|(covers, _, text)| Recap { covers, text })
}

fn save(db: &Database, session_id: &str, history: &[&ChatMessage], r: &Recap) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT OR REPLACE INTO chat_recaps (session_id, covers, hash, content, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![session_id, r.covers as i64, hash(&history[..r.covers]), r.text, crate::core::now_rfc3339()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Summarize what no longer fits in `room` tokens, on top of `before`.
#[allow(clippy::too_many_arguments)]
pub async fn extend(
    db: &Database,
    session_id: &str,
    endpoint: &str,
    model: &str,
    num_ctx: usize,
    chars_per_token: f64,
    room: usize,
    history: &[ChatMessage],
    before: Option<Recap>,
) -> Result<Recap, String> {
    let from = context::first_that_fits(history, (room as f64 * KEEP) as usize, chars_per_token);
    let (covers, history) = (said(&history[..from]).len(), said(history));
    let mut so_far = before.unwrap_or(Recap { covers: 0, text: String::new() });
    if covers <= so_far.covers {
        return Err("There is nothing more to summarize.".into());
    }
    // Half of the window for the messages; the rest is for the rules, the
    // summary so far and the answer.
    let part = (num_ctx as f64 * 0.5 * chars_per_token) as usize;
    for text in parts(&history[so_far.covers..covers], part) {
        let user = format!(
            "Summary so far:\n{}\n\nNew messages:\n{}",
            if so_far.text.is_empty() { "(none)" } else { &so_far.text },
            text
        );
        let out = jobs::chat_once_in(endpoint, model, num_ctx, PROMPT, &user).await?;
        so_far.text = short(&out);
        if so_far.text.is_empty() {
            return Err("The model gave back an empty summary.".into());
        }
    }
    so_far.covers = covers;
    save(db, session_id, &history, &so_far)?;
    Ok(so_far)
}

/// The messages as text, in pieces of at most `size` characters.
fn parts(messages: &[&ChatMessage], size: usize) -> Vec<String> {
    let mut out = vec![String::new()];
    for m in messages {
        let said = crate::core::learn::visible_text(&m.content);
        if said.is_empty() {
            continue;
        }
        let who = if m.role == "user" { "Person" } else { "Assistant" };
        // One long message, such as a pasted file, must not be all there is.
        let most = size / 3;
        let line = format!("{}: {}\n\n", who, said.chars().take(most).collect::<String>());
        let last = out.last_mut().expect("never empty");
        if !last.is_empty() && last.chars().count() + line.chars().count() > size {
            out.push(line);
        } else {
            last.push_str(&line);
        }
    }
    out
}

/// Whole lines, up to the longest a summary may be.
fn short(text: &str) -> String {
    let mut out = String::new();
    for line in text.lines().map(str::trim_end).filter(|l| !l.trim().is_empty()) {
        if out.chars().count() + line.chars().count() > MAX_CHARS {
            break;
        }
        out.push_str(line);
        out.push('\n');
    }
    out.trim_end().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn msg(role: &str, content: &str) -> ChatMessage {
        ChatMessage::new(role, content)
    }

    #[test]
    fn a_summary_is_found_again_only_for_the_same_messages() {
        let d = Database::new(":memory:").unwrap();
        d.conn
            .lock()
            .unwrap()
            .execute("INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('s', 'x', '', '')", [])
            .unwrap();
        let chat = [msg("user", "one"), msg("assistant", "two"), msg("user", "three"), msg("assistant", "four")];
        for covers in [1, 2] {
            save(&d, "s", &said(&chat), &Recap { covers, text: format!("up to {covers}") }).unwrap();
        }
        assert_eq!(load(&d, "s", &chat).unwrap().covers, 2, "the longest one");
        assert_eq!(load(&d, "s", &chat[..2]).unwrap().covers, 1, "it never stands for the whole chat");

        let mut edited = chat.clone();
        edited[1].content = "changed".into();
        assert_eq!(load(&d, "s", &edited).unwrap().covers, 1, "an edited message is not the one it read");
        edited[0].content = "changed too".into();
        assert!(load(&d, "s", &edited).is_none());
    }

    #[test]
    fn steps_with_tools_do_not_count() {
        let call = ChatMessage { tool_calls: Some(serde_json::json!([{}])), ..msg("assistant", "") };
        let chat = [msg("user", "one"), call, msg("tool", "page"), msg("assistant", "two"), msg("user", "three")];
        assert_eq!(parts(&said(&chat), 300), ["Person: one\n\nAssistant: two\n\nPerson: three\n\n"]);
        assert_eq!((behind(&chat, 1), behind(&chat, 2), behind(&chat, 9)), (3, 4, 5));
    }

    #[test]
    fn a_long_chat_is_read_in_parts_and_loses_no_message() {
        let chat: Vec<_> = (0..20).map(|i| msg("user", &format!("message {i} {}", "x".repeat(50)))).collect();
        let got = parts(&said(&chat), 300);
        assert!(got.len() > 1 && got.iter().all(|p| p.chars().count() <= 300), "{got:?}");
        assert!((0..20).all(|i| got.iter().any(|p| p.contains(&format!("message {i} ")))));
    }

    #[tokio::test]
    async fn a_chat_that_fits_is_not_summarized() {
        let d = Database::new(":memory:").unwrap();
        // Nobody listens there, so asking the model would be another error.
        let e = extend(&d, "s", "http://127.0.0.1:9", "m", 8192, 4.0, 4000, &[msg("user", "one"), msg("assistant", "two")], None).await;
        assert_eq!(e.err().unwrap(), "There is nothing more to summarize.");
    }

    #[test]
    fn a_summary_is_cut_at_a_line() {
        let long = format!("- keep\n- {}", "x".repeat(MAX_CHARS));
        assert_eq!(short(&long), "- keep");
        assert_eq!(short("- a\n\n- b\n"), "- a\n- b");
    }
}
