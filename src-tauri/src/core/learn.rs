//! What the app keeps from a chat by itself, after an answer.
//!
//! Two small jobs for the helper model, one after the other: a note or two for
//! memory (T8.1), and the graph (T8.3, `graph.rs`). They run when the answer is
//! already on the screen, and give way as soon as another run starts, because
//! both need the same model server. What was not read is read next time:
//! `graph_extractions` holds how far each chat has been read.
//!
//! A note is only as good as its checks. The model may say that something is
//! worth keeping; `keep` decides, by rules, whether it goes in. What went in is
//! shown under the answer, and one click takes it out again.

use crate::core::events::{self, RunEvent};
use crate::core::tools::{memory, ToolContext};
use crate::core::{blocks, graph, jobs, ledger, naming, run};
use crate::db::Database;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use tauri::{AppHandle, Manager, State};

const PERSON: &str = blocks::GLOBAL_LABEL;
const WORK: &str = "task_state";

/// Characters of chat read at once. With the rules and the lists beside it,
/// this fits the window of a small job.
const READ_CHARS: usize = 12_000;
/// The most of one message that is read. A pasted log is not a conversation.
const MESSAGE_CHARS: usize = 4_000;
/// The most notes one answer may leave behind.
const MAX_NOTES: usize = 3;

/// One line the app added to a note.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Note {
    pub block: String,
    pub text: String,
    /// The line it took the place of, if any, so it can be put back.
    #[serde(default)]
    pub old: String,
}

/// A message as the person sees it: without the hidden reasoning.
pub fn visible_text(content: &str) -> &str {
    content.rsplit("</think>").next().unwrap_or_default().trim()
}

struct Said {
    theirs: bool,
    text: String,
    at: String,
}

/// What was said since this chat was last read.
fn unread(db: &Database, session_id: &str) -> Vec<Said> {
    let Ok(conn) = db.conn.lock() else { return vec![] };
    let Ok(mut stmt) = conn.prepare(
        "SELECT role, content, created_at FROM messages
         WHERE session_id = ?1 AND role IN ('user', 'assistant')
           AND created_at > COALESCE((SELECT MAX(extracted_at) FROM graph_extractions
                                      WHERE session_id = ?1 AND status = 'completed'), '')
         ORDER BY created_at",
    ) else {
        return vec![];
    };
    stmt.query_map(params![session_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
    })
    .map(|rows| {
        rows.flatten()
            .map(|(role, content, at)| Said {
                theirs: role == "user",
                text: match visible_text(&content) {
                    t if role == "assistant" && t.starts_with("Error: ") => String::new(),
                    t => t.chars().take(MESSAGE_CHARS).collect(),
                },
                at,
            })
            .collect()
    })
    .unwrap_or_default()
}

/// Cut what was said into pieces the small window holds.
fn pieces(said: Vec<Said>) -> Vec<Vec<Said>> {
    let mut out: Vec<Vec<Said>> = vec![vec![]];
    let mut size = 0;
    for s in said {
        let n = s.text.chars().count();
        if size > 0 && size + n > READ_CHARS {
            out.push(vec![]);
            size = 0;
        }
        size += n;
        out.last_mut().expect("never empty").push(s);
    }
    out.retain(|p| p.iter().any(|s| !s.text.is_empty()));
    out
}

fn as_text(said: &[Said]) -> String {
    said.iter()
        .filter(|s| !s.text.is_empty())
        .map(|s| format!("{}: {}", if s.theirs { "Person" } else { "Assistant" }, s.text))
        .collect::<Vec<_>>()
        .join("\n\n")
}

fn only(said: &[Said], theirs: bool) -> String {
    said.iter().filter(|s| s.theirs == theirs).map(|s| s.text.as_str()).collect::<Vec<_>>().join("\n")
}

fn mark_read(db: &Database, session_id: &str, model: &str, upto: &str, ideas: usize, links: usize) {
    if let Ok(conn) = db.conn.lock() {
        let _ = conn.execute(
            "INSERT INTO graph_extractions (id, session_id, model_id, status, extracted_at, node_count, edge_count)
             VALUES (?1, ?2, ?3, 'completed', ?4, ?5, ?6)",
            params![uuid::Uuid::new_v4().to_string(), session_id, model, upto, ideas as i64, links as i64],
        );
    }
}

// ── memory ────────────────────────────────────────────────────────────────────

const NOTES_PROMPT: &str = "You decide what an assistant should remember from a chat. Most chats hold nothing worth \
keeping: then return no notes.\n\
There are two kinds of note:\n\
- person: a lasting fact the person said about themselves: their name, work, tools, equipment, or how they like to be \
answered.\n\
- work: a decision that was made in this piece of work, its state, or its next step.\n\
Never note: the question itself, general knowledge, what a document or a web page says, a guess, something true only \
today, health, money, passwords or keys.\n\
Write each note as one short line that is clear on its own, in the person's own words where possible. Do not repeat a \
note that is already there. If a new fact makes an old note wrong, copy that old line exactly in \"replaces\"; else \
leave \"replaces\" empty.";

const ASKED_PROMPT: &str = "\n\nThe person pressed \"Remember this\" on the message below. So there is something to keep: \
write the one or two notes that hold the point of it.";

fn notes_schema(kinds: &[&str]) -> Value {
    json!({
        "type": "object",
        "properties": { "notes": { "type": "array", "maxItems": MAX_NOTES, "items": {
            "type": "object",
            "properties": {
                "kind": { "type": "string", "enum": kinds },
                "text": { "type": "string" },
                "replaces": { "type": "string" }
            },
            "required": ["kind", "text", "replaces"]
        }}},
        "required": ["notes"]
    })
}

/// Ask the model for notes, check them, and write the ones that pass.
async fn take_notes(db: &Database, ctx: &ToolContext, num_ctx: usize, text: &str, theirs: &str, asked: bool) -> Result<Vec<Note>, String> {
    let there = blocks::load(db, &ctx.scope)?;
    let content = |label: &str| there.iter().find(|b| b.label == label).map(|b| b.content.clone()).unwrap_or_default();
    // Outside a workspace there is no one piece of work, so a note about "the
    // work" would mix every loose chat together. Unless the person asked.
    let kinds: &[&str] = if ctx.scope.is_empty() && !asked { &["person"] } else { &["person", "work"] };
    let user = format!(
        "Notes about the person:\n{}\n\nNotes about the work:\n{}\n\nThe chat:\n{}",
        content(PERSON),
        content(WORK),
        text
    );
    let system = if asked { format!("{NOTES_PROMPT}{ASKED_PROMPT}") } else { NOTES_PROMPT.to_string() };
    let answer = jobs::chat_json(&ctx.endpoint, &ctx.helper_model, num_ctx, &system, &user, notes_schema(kinds)).await?;
    still_there(db, &ctx.session_id)?;

    let mut kept = Vec::new();
    for n in answer["notes"].as_array().into_iter().flatten().take(MAX_NOTES) {
        let block = if n["kind"] == "work" { WORK } else { PERSON };
        // Read again each time: the note before may have changed it.
        let now = blocks::get(db, &ctx.scope, block)?.content;
        let source = if asked || block == WORK { text } else { theirs };
        let Some(note) = keep(block, n["text"].as_str().unwrap_or_default(), n["replaces"].as_str().unwrap_or_default(), &now, source)
        else {
            continue;
        };
        // Through the model's own tool, which makes room in a full note.
        let done = if note.old.is_empty() {
            memory::run(memory::APPEND, &json!({ "block": block, "text": note.text }), ctx, db).await
        } else {
            memory::run(memory::REPLACE, &json!({ "block": block, "old": note.old, "new": note.text }), ctx, db).await
        };
        match done["error"].as_str() {
            Some(e) => eprintln!("[learn] a note was not saved: {}", e),
            None => kept.push(note),
        }
    }
    Ok(kept)
}

/// Whether a note goes in, and as what.
///
/// - It is one line of a sensible length, and holds no secret.
/// - Most of its words are in the text it came from. A fact about the person
///   must come from the person, so what a document or the model said about
///   them does not count.
/// - It says something that is not there yet.
fn keep(block: &str, text: &str, replaces: &str, now: &str, source: &str) -> Option<Note> {
    let text = plain_start(text.trim().trim_start_matches("- ").trim());
    let text = text.as_str();
    let n = text.chars().count();
    if !(8..=240).contains(&n) || text.contains('\n') || holds_secret(text) {
        return None;
    }
    let words = graph::stems(text);
    let source = graph::stems(source);
    let grounded = words.iter().filter(|w| source.contains(*w)).count();
    if words.is_empty() || grounded * 2 < words.len() {
        return None;
    }
    let old = now.lines().map(str::trim).find(|l| !l.is_empty() && *l == replaces.trim().trim_start_matches("- ")).unwrap_or_default();
    let old = if now.matches(old).count() == 1 { old } else { "" };
    let known = now.lines().filter(|l| l.trim() != old || old.is_empty()).any(|l| says_the_same(&words, &graph::stems(l)));
    if known || text == old {
        return None;
    }
    Some(Note { block: block.into(), text: text.into(), old: old.into() })
}

/// "The person prefers short answers" as "Prefers short answers": the note is
/// under "About you", so the first words say nothing.
fn plain_start(text: &str) -> String {
    let rest = ["The person ", "The user ", "Person ", "User "].iter().find_map(|p| text.strip_prefix(p)).unwrap_or(text);
    let mut chars = rest.chars();
    chars.next().map(|c| c.to_uppercase().chain(chars).collect()).unwrap_or_default()
}

/// Nearly all the words of the new line are in the old one.
fn says_the_same(new: &HashSet<String>, old: &HashSet<String>) -> bool {
    new.iter().filter(|w| old.contains(*w)).count() * 5 >= new.len() * 4
}

/// A note goes into every chat, so a password must never get into one.
fn holds_secret(text: &str) -> bool {
    let lower = text.to_lowercase();
    let named = ["password", "passphrase", "passcode", "api key", "apikey", "secret key", "private key", "access token", "pin code", "otp"]
        .iter()
        .any(|w| lower.contains(w));
    // A long run of mixed letters and digits is a key, whatever it is called.
    let looks = text.split_whitespace().any(|w| {
        w.len() >= 20
            && w.chars().all(|c| c.is_ascii_alphanumeric() || "-_+/=.".contains(c))
            && w.chars().filter(|c| c.is_ascii_digit()).count() >= 3
            && w.chars().any(|c| c.is_ascii_alphabetic())
            && !w.contains("//")
    });
    named || looks
}

// ── after an answer ───────────────────────────────────────────────────────────

/// Whether the person is waiting for the model server.
fn busy(app: &AppHandle) -> bool {
    !app.state::<run::RunRegistry>().active().is_empty()
}

fn switched_on(db: &Database) -> bool {
    ledger::setting(db, "auto_remember").as_deref() != Some("false")
}

/// The chat can be deleted while the model reads it, and then nothing of it
/// may be kept.
fn still_there(db: &Database, session_id: &str) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let there = conn.prepare("SELECT 1 FROM sessions WHERE id = ?1").and_then(|mut s| s.exists(params![session_id]));
    if there.map_err(|e| e.to_string())? { Ok(()) } else { Err("The chat was deleted.".into()) }
}

/// Read one piece of a chat into the graph.
async fn read_piece(db: &Database, ctx: &ToolContext, num_ctx: usize, said: &[Said]) -> Result<(usize, usize), String> {
    let (known, own) = graph::labels(db, &ctx.scope, &ctx.session_id);
    let (asked, answered) = (only(said, true), only(said, false));
    let found = graph::find(&asked, &answered, &known);
    if found.0.is_empty() {
        return Ok((0, 0));
    }
    // Only the names this text could mean: the whole list is long, and most of
    // it is about something else.
    let text = as_text(said);
    let words = graph::stems(&text);
    let near: Vec<String> = known.into_iter().filter(|k| graph::stems(k).iter().any(|w| words.contains(w))).take(40).collect();
    let r = graph::review(&ctx.endpoint, &ctx.helper_model, num_ctx, &text, &near, &own, &found).await?;
    still_there(db, &ctx.session_id)?;
    graph::write(db, &ctx.scope, &ctx.session_id, &r, &found.0)
}

/// Learn from what was just said. Called once the run is over.
pub async fn after_answer(app: &AppHandle, run_id: &str, ctx: &ToolContext, num_ctx: usize) {
    let db = app.state::<Database>();
    let db: &Database = &db;
    if ledger::is_incognito(db, &ctx.session_id) {
        return;
    }
    naming::after_answer(app, db, run_id, ctx, num_ctx, || busy(app)).await;
    if !switched_on(db) || busy(app) {
        return;
    }
    let mut notes = Vec::new();
    let (mut ideas, mut links) = (0, 0);
    for piece in pieces(unread(db, &ctx.session_id)) {
        if busy(app) {
            break;
        }
        let text = as_text(&piece);
        match take_notes(db, ctx, num_ctx, &text, &only(&piece, true), false).await {
            Ok(n) => notes.extend(n),
            // Not told to the person: nothing they asked for has failed, and
            // the same text is read again after the next answer.
            Err(e) => {
                eprintln!("[learn] no notes: {}", e);
                break;
            }
        }
        if !busy(app) {
            match read_piece(db, ctx, num_ctx, &piece).await {
                Ok((i, l)) => {
                    ideas += i;
                    links += l;
                }
                Err(e) => {
                    eprintln!("[learn] the graph was not updated: {}", e);
                    break;
                }
            }
        } else {
            break;
        }
        if let Some(last) = piece.last() {
            mark_read(db, &ctx.session_id, &ctx.helper_model, &last.at, ideas, links);
        }
    }
    if !notes.is_empty() {
        let mut all = notes_of(db, run_id);
        all.extend(notes.iter().cloned());
        save_notes(db, run_id, &all);
    }
    if !notes.is_empty() || ideas + links > 0 {
        events::emit(
            app,
            &RunEvent::Learned { run_id: run_id.into(), session_id: ctx.session_id.clone(), notes, ideas, links },
        );
    }
}

fn notes_of(db: &Database, run_id: &str) -> Vec<Note> {
    let Ok(conn) = db.conn.lock() else { return vec![] };
    conn.query_row("SELECT learned FROM runs WHERE id = ?1", params![run_id], |r| r.get::<_, Option<String>>(0))
        .ok()
        .flatten()
        .and_then(|j| serde_json::from_str(&j).ok())
        .unwrap_or_default()
}

/// The model wrote in memory during its answer. That is an automatic save like
/// any other, so it is shown under the answer and can be taken back.
pub fn noted(db: &Database, run_id: &str, tool: &str, args: &Value) {
    let text = match tool {
        memory::APPEND => &args["text"],
        memory::REPLACE => &args["new"],
        _ => return,
    };
    let text = text.as_str().unwrap_or_default().trim();
    if text.is_empty() {
        return;
    }
    let mut notes = notes_of(db, run_id);
    notes.push(Note {
        block: args["block"].as_str().unwrap_or_default().into(),
        text: text.into(),
        old: args["old"].as_str().unwrap_or_default().into(),
    });
    save_notes(db, run_id, &notes);
}

fn save_notes(db: &Database, run_id: &str, notes: &[Note]) {
    let json = (!notes.is_empty()).then(|| serde_json::to_string(notes).unwrap_or_default());
    if let Ok(conn) = db.conn.lock() {
        let _ = conn.execute("UPDATE runs SET learned = ?2 WHERE id = ?1", params![run_id, json]);
    }
}

// ── commands ──────────────────────────────────────────────────────────────────

/// Take back one note the app saved by itself. Returns the ones that are left.
#[tauri::command]
pub async fn forget_note(run_id: String, index: usize, db: State<'_, Database>) -> Result<Vec<Note>, String> {
    let session_id: String = {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row("SELECT session_id FROM runs WHERE id = ?1", params![run_id], |r| r.get(0)).map_err(|e| e.to_string())?
    };
    let mut notes = notes_of(&db, &run_id);
    if index >= notes.len() {
        return Err("That note was taken back already.".into());
    }
    let note = notes.remove(index);
    let scope = ledger::project_for_session(&db, &session_id).unwrap_or_default();
    // A line that is no longer there was changed or taken out by hand, which
    // is what was asked for. Anything else is a real failure.
    if blocks::get(&db, &scope, &note.block)?.content.contains(&note.text) {
        blocks::replace(&db, &scope, &note.block, &note.text, &note.old)?;
    }
    save_notes(&db, &run_id, &notes);
    Ok(notes)
}

/// Where a note came from, for the list of notes.
#[derive(Debug, Serialize)]
pub struct Origin {
    pub text: String,
    pub session_id: String,
    pub title: String,
    pub at: String,
}

/// The notes the app took by itself, and the chat each one is from. A chat
/// that was deleted took its runs with it, so its notes have no origin.
#[tauri::command]
pub async fn note_origins(db: State<'_, Database>) -> Result<Vec<Origin>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT r.learned, r.session_id, s.title, COALESCE(r.ended_at, r.started_at)
             FROM runs r JOIN sessions s ON s.id = r.session_id
             WHERE r.learned IS NOT NULL ORDER BY r.started_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)))
        .map_err(|e| e.to_string())?;
    Ok(rows
        .flatten()
        .flat_map(|(json, session_id, title, at)| {
            let notes: Vec<Note> = serde_json::from_str(&json).unwrap_or_default();
            notes.into_iter().map(move |n| Origin { text: n.text, session_id: session_id.clone(), title: title.clone(), at: at.clone() })
        })
        .collect())
}

/// "Remember this" on one message.
#[tauri::command]
pub async fn remember_message(
    message_id: String,
    endpoint: String,
    model_id: String,
    db: State<'_, Database>,
) -> Result<Vec<Note>, String> {
    let (session_id, content): (String, String) = {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row("SELECT session_id, content FROM messages WHERE id = ?1", params![message_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|_| "That message is no longer there.".to_string())?
    };
    let (ctx, num_ctx) = context_for(&db, &session_id, &endpoint, &model_id).await;
    let text: String = visible_text(&content).chars().take(READ_CHARS).collect();
    let notes = take_notes(&db, &ctx, num_ctx, &text, &text, true).await?;
    // Nothing new, and a line that came from this message is there: noted already.
    if !notes.is_empty() || noted_from(&db, &ctx, &text)? {
        return Ok(notes);
    }
    // The person asked, so the model does not get to say no: the start of the
    // message goes in as it is.
    let now = blocks::get(&db, &ctx.scope, WORK)?.content;
    let Some(note) = keep(WORK, &opening(&text), "", &now, &text) else {
        return Err("It is too short, or it has a password or key in it. You can write a note yourself on the Notes page.".into());
    };
    let done = memory::run(memory::APPEND, &json!({ "block": WORK, "text": note.text }), &ctx, &db).await;
    match done["error"].as_str() {
        Some(e) => Err(e.to_string()),
        None => Ok(vec![note]),
    }
}

/// Whether a note is there that this message could have given: most of its
/// words are in the message, which is what `keep` asks of a new one.
fn noted_from(db: &Database, ctx: &ToolContext, text: &str) -> Result<bool, String> {
    let source = graph::stems(text);
    let there = blocks::load(db, &ctx.scope)?;
    Ok(there.iter().filter(|b| b.label == PERSON || b.label == WORK).flat_map(|b| b.content.lines()).any(|l| from_text(l, &source)))
}

fn from_text(line: &str, source: &HashSet<String>) -> bool {
    let words = graph::stems(line);
    words.len() >= 3 && words.iter().filter(|w| source.contains(*w)).count() * 2 >= words.len()
}

/// The start of a message on one line, without its Markdown marks.
fn opening(text: &str) -> String {
    let flat = text.replace(['*', '#', '`', '>'], "").split_whitespace().collect::<Vec<_>>().join(" ");
    let flat = flat.trim_start_matches("- ");
    if flat.chars().count() <= 200 {
        return flat.to_string();
    }
    let cut: String = flat.chars().take(200).collect();
    format!("{}...", cut.rsplit_once(' ').map_or(cut.as_str(), |(a, _)| a).trim_end_matches(['.', ',', ';', ':']))
}

/// The tool context and the window for a job that no run started.
async fn context_for(db: &Database, session_id: &str, endpoint: &str, model_id: &str) -> (ToolContext, usize) {
    let mut ctx = ToolContext::default().in_scope(ledger::project_for_session(db, session_id));
    ctx.session_id = session_id.into();
    ctx.endpoint = endpoint.into();
    ctx.helper_model = run::helper_model(db, endpoint, model_id).await;
    let num_ctx = window(db, &ctx.helper_model, model_id);
    (ctx, num_ctx)
}

/// The window for a small job. The chat's own model keeps the chat's window,
/// or Ollama would load it again for this and once more for the next answer.
pub fn window(db: &Database, helper: &str, chat_model: &str) -> usize {
    if helper == chat_model {
        run::num_ctx_setting(db)
    } else {
        jobs::SMALL_CTX
    }
}

/// Chats with something in them that the graph has not read, newest first. Not the ones put away.
#[tauri::command]
pub async fn unread_chats(db: State<'_, Database>) -> Result<Vec<String>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT s.id FROM sessions s
             WHERE s.archived = 0 AND s.incognito = 0 AND EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id AND m.role = 'assistant'
                             AND m.created_at > COALESCE((SELECT MAX(extracted_at) FROM graph_extractions g
                                                          WHERE g.session_id = s.id AND g.status = 'completed'), ''))
             ORDER BY s.updated_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |r| r.get(0)).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Read one chat into the graph now. `again` reads it from the start, for a
/// chat that was read badly. Memory is left alone: what was true in an old
/// chat may not be true today.
#[tauri::command]
pub async fn read_chat(
    app: AppHandle,
    session_id: String,
    endpoint: String,
    model_id: String,
    again: bool,
) -> Result<(usize, usize), String> {
    let db = app.state::<Database>();
    let db: &Database = &db;
    if again {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM graph_extractions WHERE session_id = ?1", params![session_id]).map_err(|e| e.to_string())?;
    }
    let (ctx, num_ctx) = context_for(db, &session_id, &endpoint, &model_id).await;
    let (mut ideas, mut links) = (0, 0);
    for piece in pieces(unread(db, &session_id)) {
        if busy(&app) {
            return Err("An answer is being written. Try again when it is done.".into());
        }
        let (i, l) = read_piece(db, &ctx, num_ctx, &piece).await?;
        ideas += i;
        links += l;
        if let Some(last) = piece.last() {
            mark_read(db, &session_id, &ctx.helper_model, &last.at, i, l);
        }
    }
    Ok((ideas, links))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kept(text: &str, replaces: &str, now: &str, source: &str) -> Option<(String, String)> {
        keep(PERSON, text, replaces, now, source).map(|n| (n.text, n.old))
    }

    #[test]
    fn a_fact_the_person_said_is_kept() {
        assert_eq!(kept("Works in Oslo as a pilot.", "", "", "hi, I work in Oslo, I'm a pilot").unwrap().0, "Works in Oslo as a pilot.");
    }

    #[test]
    fn what_they_never_said_is_not() {
        assert!(kept("Is an experienced Rust developer.", "", "", "how do I install rust?").is_none());
        assert!(kept("ok", "", "", "ok").is_none(), "too short to mean anything");
    }

    #[test]
    fn the_same_fact_is_not_kept_twice() {
        let now = "Prefers short answers.\nWorks in Oslo.";
        assert!(kept("The person prefers short answers", "", now, "I prefer short answers, person").is_none());
        assert!(kept("Works in Delhi now.", "", now, "I work in Delhi now").is_some());
    }

    #[test]
    fn a_new_fact_takes_the_place_of_the_old_one() {
        let now = "Uses 16 GB of RAM.\nWorks in Oslo.";
        let got = kept("Uses 32 GB of RAM.", "- Uses 16 GB of RAM.", now, "I use 32 GB of RAM now").unwrap();
        assert_eq!(got.1, "Uses 16 GB of RAM.");
        // An old line the model did not copy exactly is not guessed at.
        assert_eq!(kept("Works in Delhi now.", "works in oslo", now, "I work in Delhi now").unwrap().1, "");
    }

    #[test]
    fn a_secret_never_becomes_a_note() {
        for text in ["The password is hunter2.", "API key for the server: abc", "Uses sk-ant-api03-9f8e7d6c5b4a3f2e1d0c"] {
            assert!(kept(text, "", "", text).is_none(), "{text}");
        }
        assert!(kept("Works on the internationalization2 module.", "", "", "I work on the internationalization2 module").is_some());
    }

    #[test]
    fn a_note_the_model_wrote_itself_can_be_taken_back_too() {
        let d = Database::new(":memory:").unwrap();
        d.conn
            .lock()
            .unwrap()
            .execute_batch(
                "INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('s', 'x', '', '');
                 INSERT INTO runs (id, session_id, model_id, status, step_cap, steps_used, started_at) VALUES ('r', 's', 'm', 'running', 9, 0, '');",
            )
            .unwrap();
        noted(&d, "r", memory::APPEND, &json!({ "block": PERSON, "text": "Works in Oslo." }));
        noted(&d, "r", memory::REPLACE, &json!({ "block": PERSON, "old": "a", "new": "b c" }));
        noted(&d, "r", memory::REPLACE, &json!({ "block": PERSON, "old": "a", "new": "" }));
        noted(&d, "r", "read_file", &json!({ "path": "x" }));
        let got = notes_of(&d, "r");
        assert_eq!(got.iter().map(|n| (n.text.as_str(), n.old.as_str())).collect::<Vec<_>>(), [("Works in Oslo.", ""), ("b c", "a")]);
    }

    #[test]
    fn what_the_person_asked_to_keep_fits_in_a_note() {
        let long = format!("## Plan\n\n- **Use** `DuckDB` {}", "for telemetry ".repeat(40));
        let line = opening(&long);
        assert!(line.starts_with("Plan - Use DuckDB for telemetry") && line.ends_with("..."), "{line}");
        assert!(keep(WORK, &line, "", "", &long).is_some());
        assert!(keep(WORK, &line, "", &line, &long).is_none(), "not twice");
    }

    #[test]
    fn a_message_is_not_noted_twice() {
        let answer = graph::stems("Yes, that's a strength. DuckDB is columnar and zone-mapped. Two tips: filter with time ranges in the WHERE clause so zones get pruned. Create an index only if you do lots of point lookups on one key.");
        assert!(from_text("DuckDB telemetry queries: filter with time ranges in WHERE for zone pruning; add index only for frequent point lookups on one key.", &answer));
        assert!(!from_text("Project code word: Marigold-17. Budget: 4200 euro.", &answer));
        assert!(!from_text("Hydraulic engineer in Oslo; prefers very short answers.", &answer));
        assert!(!opening(&"One. Two. ".repeat(40)).ends_with("...."));
    }

    #[test]
    fn hidden_reasoning_is_not_read() {
        assert_eq!(visible_text("<think>\nsecretly\n</think>\n\nHello."), "Hello.");
        assert_eq!(visible_text("Hello."), "Hello.");
    }

    #[test]
    fn a_chat_is_read_once_and_then_only_what_is_new() {
        let d = Database::new(":memory:").unwrap();
        let add = |id: &str, role: &str, at: &str| {
            d.conn
                .lock()
                .unwrap()
                .execute(
                    "INSERT INTO messages (id, session_id, role, content, created_at, sort_order) VALUES (?1, 's', ?2, ?1, ?3, 0)",
                    params![id, role, at],
                )
                .unwrap();
        };
        d.conn
            .lock()
            .unwrap()
            .execute("INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('s', 'x', '', '')", [])
            .unwrap();
        add("one", "user", "2026-01-01");
        add("two", "assistant", "2026-01-02");
        add("result", "tool", "2026-01-02");
        let said = unread(&d, "s");
        assert_eq!(said.iter().map(|s| s.text.as_str()).collect::<Vec<_>>(), ["one", "two"]);
        mark_read(&d, "s", "m", &said.last().unwrap().at, 0, 0);
        assert!(unread(&d, "s").is_empty());
        add("three", "user", "2026-01-03");
        assert_eq!(unread(&d, "s").len(), 1);
    }

    /// Against the real model: `cargo test --lib live_learning -- --ignored --nocapture`.
    /// A small model will not say the same thing twice, so this checks only
    /// what must hold, and prints the rest for a person to judge.
    #[tokio::test]
    #[ignore = "needs Ollama"]
    async fn live_learning() {
        let model = std::env::var("ANUKRI_TEST_MODEL").unwrap_or("ornith:9b".into());
        let chats = [
            ("small talk", "hi, what time is it?", "I cannot see a clock, so I do not know the time."),
            ("a question", "How do I install Rust on Windows?", "Download **rustup-init.exe** from rust-lang.org and run it. You also need the Visual Studio C++ Build Tools."),
            ("about me", "I'm a hydraulic system engineer in Oslo and I use Windows 11. Please always answer in short sentences.", "Understood. I will keep my sentences short."),
            ("work", "For Sunledger we decided to store the sensor logs in DuckDB instead of CSV. Grafana will read from it. Next I have to write the import script.", "Good choice. **DuckDB** is fast for scans. The import script can read the CSV files once and write a table per sensor. Grafana needs the DuckDB data source plugin."),
        ];
        for (name, asked, answered) in chats {
            let db = Database::new(":memory:").unwrap();
            let mut ctx = ToolContext::default().in_scope(Some("w".into()));
            ctx.session_id = "s".into();
            ctx.endpoint = crate::core::provider::ollama::HOME.into();
            ctx.helper_model = model.clone();
            let said = [
                Said { theirs: true, text: asked.into(), at: "1".into() },
                Said { theirs: false, text: answered.into(), at: "2".into() },
            ];
            let from = std::time::Instant::now();
            let notes = take_notes(&db, &ctx, jobs::SMALL_CTX, &as_text(&said), asked, false).await.unwrap();
            println!("\n== {name} ({:.1?})", from.elapsed());
            for n in &notes {
                println!("  note [{}] {}", n.block, n.text);
            }
            let found = graph::find(asked, answered, &[]);
            println!("  rules: {:?}", found.0.iter().map(|f| f.label.as_str()).collect::<Vec<_>>());
            if !found.0.is_empty() {
                let r = graph::review(&ctx.endpoint, &model, jobs::SMALL_CTX, &as_text(&said), &[], &[], &found).await.unwrap();
                println!("  graph: {:?}\n  links: {:?}", r.nodes, r.links);
                if name == "work" {
                    assert!(r.nodes.iter().any(|(l, _)| l.contains("DuckDB")) && !r.links.is_empty());
                }
            }
            match name {
                "small talk" | "a question" => assert!(notes.is_empty(), "{notes:?}"),
                "about me" => assert!(notes.iter().any(|n| n.block == PERSON), "{notes:?}"),
                _ => {}
            }
        }
    }

    #[test]
    fn a_long_chat_is_read_in_pieces() {
        let said = (0..10).map(|i| Said { theirs: true, text: "x".repeat(3000), at: i.to_string() }).collect();
        let got = pieces(said);
        assert_eq!(got.len(), 3);
        assert_eq!(got.iter().map(Vec::len).sum::<usize>(), 10, "no message is lost");
    }
}
