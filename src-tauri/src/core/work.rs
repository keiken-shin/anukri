//! Work notes: what a chat found out, and what it has read (T11.32).
//!
//! The pages of a long document do not all fit in front of the model, and a
//! summary that is written new each time loses findings. So each finding is a
//! row of its own, which only the person can change or delete, and the app
//! itself keeps the list of the pages that were read.
//!
//! `core/room.rs` decides when pages give way to notes. This is the store, and
//! the text the model reads.

use crate::core::cite;
use crate::db::Database;
use rusqlite::{params, Connection};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use tauri::State;

/// The longest one note may be. It is a finding, not a copy of the page.
const MAX_NOTE: usize = 1000;
/// Documents that are named although nothing of them was read yet.
const UNREAD_SHOWN: usize = 5;

#[derive(Debug, Clone, Serialize)]
pub struct WorkNote {
    pub id: String,
    pub run_id: Option<String>,
    pub text: String,
    pub made_by: String,
    pub after_message: Option<String>,
    pub created_at: String,
}

/// One document, file or web page, with the numbers of its pages that were read.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Read {
    pub name: String,
    pub unit: String,
    pub numbers: Vec<usize>,
    pub total: usize,
    #[serde(skip)]
    pub runs: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct Work {
    pub notes: Vec<WorkNote>,
    pub reads: Vec<Read>,
}

fn text(e: impl ToString) -> String {
    e.to_string()
}

// ── the store ─────────────────────────────────────────────────────────────────

/// The runs whose notes count for an answer below `parent`: those above it in
/// its own thread, and the run itself. Another version of an answer above is
/// not among them.
pub fn thread_runs(db: &Database, parent: Option<&str>, run_id: &str) -> HashSet<String> {
    let mut out = HashSet::from([run_id.to_string()]);
    let (Ok(conn), Some(parent)) = (db.conn.lock(), parent) else { return out };
    let sql = format!("{} SELECT DISTINCT m.run_id FROM up JOIN messages m ON m.id = up.id WHERE m.run_id IS NOT NULL", crate::core::ledger::THREAD_ABOVE);
    if let Ok(mut stmt) = conn.prepare(&sql) {
        if let Ok(rows) = stmt.query_map(params![parent], |r| r.get::<_, String>(0)) {
            out.extend(rows.flatten());
        }
    }
    out
}

fn rows(conn: &Connection, session_id: &str) -> rusqlite::Result<Vec<WorkNote>> {
    conn.prepare(
        "SELECT id, run_id, text, made_by, after_message, created_at
         FROM work_notes WHERE session_id = ?1 ORDER BY rowid",
    )?
    .query_map(params![session_id], |r| {
        Ok(WorkNote {
            id: r.get(0)?,
            run_id: r.get(1)?,
            text: r.get(2)?,
            made_by: r.get(3)?,
            after_message: r.get(4)?,
            created_at: r.get(5)?,
        })
    })?
    .collect()
}

/// The notes that count for these runs, oldest first.
pub fn notes(db: &Database, session_id: &str, runs: &HashSet<String>) -> Vec<WorkNote> {
    let Ok(conn) = db.conn.lock() else { return vec![] };
    let mut all = rows(&conn, session_id).unwrap_or_default();
    all.retain(|n| n.run_id.as_ref().is_none_or(|r| runs.contains(r)));
    all
}

/// Add findings. Nothing that is there already is touched.
pub fn add(db: &Database, session_id: &str, run_id: Option<&str>, after_message: Option<&str>, texts: &[String]) -> Result<usize, String> {
    let now = crate::core::now_rfc3339();
    let mut conn = db.conn.lock().map_err(text)?;
    let tx = conn.transaction().map_err(text)?;
    for t in texts {
        tx.execute(
            "INSERT INTO work_notes (id, session_id, run_id, text, after_message, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![uuid::Uuid::new_v4().to_string(), session_id, run_id, t, after_message, now],
        )
        .map_err(text)?;
    }
    tx.commit().map_err(text)?;
    Ok(texts.len())
}

/// These steps are in the notes now, so they are not sent to a model again.
pub fn mark_noted(db: &Database, message_ids: &[String]) -> Result<(), String> {
    let mut conn = db.conn.lock().map_err(text)?;
    let tx = conn.transaction().map_err(text)?;
    for id in message_ids {
        tx.execute("UPDATE messages SET noted = 1 WHERE id = ?1", params![id]).map_err(text)?;
    }
    tx.commit().map_err(text)
}

pub fn noted(db: &Database, session_id: &str) -> HashSet<String> {
    let Ok(conn) = db.conn.lock() else { return HashSet::new() };
    let Ok(mut stmt) = conn.prepare("SELECT id FROM messages WHERE session_id = ?1 AND noted = 1") else { return HashSet::new() };
    stmt.query_map(params![session_id], |r| r.get(0)).map(|r| r.flatten().collect()).unwrap_or_default()
}

/// Which run wrote each message of a chat.
pub fn run_of_message(db: &Database, session_id: &str) -> BTreeMap<String, String> {
    let Ok(conn) = db.conn.lock() else { return BTreeMap::new() };
    let Ok(mut stmt) = conn.prepare("SELECT id, run_id FROM messages WHERE session_id = ?1 AND run_id IS NOT NULL") else { return BTreeMap::new() };
    stmt.query_map(params![session_id], |r| Ok((r.get(0)?, r.get(1)?))).map(|r| r.flatten().collect()).unwrap_or_default()
}

/// Write down what a call has read. Only what really came back counts.
pub fn add_read(db: &Database, session_id: &str, run_id: &str, tool: &str, args: &Value, result: &Value) {
    if result.get("error").is_some() {
        return;
    }
    let number = |key: &str| result[key].as_u64().unwrap_or(0) as usize;
    let (name, unit, numbers, total) = match tool {
        "read_document" if number("first") > 0 => {
            let unit = if result["of"].as_str().is_some_and(|o| o.ends_with("parts")) { "part" } else { "page" };
            (result["file"].as_str(), unit, number("first")..=number("last"), number("total"))
        }
        "read_file" => (args["path"].as_str(), "file", 1..=1, 1),
        "read_link" => (result["url"].as_str().or(args["url"].as_str()), "link", 1..=1, 1),
        _ => return,
    };
    let (Some(name), Ok(conn)) = (name, db.conn.lock()) else { return };
    for n in numbers {
        let done = conn.execute(
            "INSERT OR IGNORE INTO work_reads (session_id, run_id, name, unit, number, total) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![session_id, run_id, name, unit, n as i64, total as i64],
        );
        if let Err(e) = done {
            eprintln!("[work] the reading list was not written: {}", e);
        }
    }
}

fn all_reads(conn: &Connection, session_id: &str, runs: Option<&HashSet<String>>) -> rusqlite::Result<Vec<Read>> {
    let mut stmt = conn.prepare("SELECT name, unit, number, total, run_id FROM work_reads WHERE session_id = ?1 ORDER BY rowid")?;
    let rows = stmt.query_map(params![session_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)? as usize, r.get::<_, i64>(3)? as usize, r.get::<_, String>(4)?))
    })?;
    let mut out: Vec<Read> = Vec::new();
    for (name, unit, number, total, run) in rows.flatten() {
        if runs.is_some_and(|r| !r.contains(&run)) {
            continue;
        }
        let at = out.iter().position(|r| r.name == name).unwrap_or_else(|| {
            out.push(Read { name, unit, numbers: vec![], total, runs: vec![] });
            out.len() - 1
        });
        let r = &mut out[at];
        if let Err(at) = r.numbers.binary_search(&number) {
            r.numbers.insert(at, number);
        }
        if !r.runs.contains(&run) {
            r.runs.push(run);
        }
    }
    Ok(out)
}

pub fn reads(db: &Database, session_id: &str, runs: &HashSet<String>) -> Vec<Read> {
    db.conn.lock().ok().and_then(|c| all_reads(&c, session_id, Some(runs)).ok()).unwrap_or_default()
}

/// A run that was open when Anukri stopped is not running any more (T11.35).
pub fn close_open_runs(db: &Database) -> Result<usize, String> {
    let conn = db.conn.lock().map_err(text)?;
    let now = crate::core::now_rfc3339();
    conn.execute(
        "UPDATE steps SET status = 'cancelled', ended_at = ?1 WHERE status = 'running' AND run_id IN (SELECT id FROM runs WHERE status = 'running')",
        params![now],
    )
    .map_err(text)?;
    conn.execute(
        "UPDATE runs SET status = 'closed', ended_at = ?1,
                steps_used = (SELECT COUNT(*) FROM steps WHERE steps.run_id = runs.id)
         WHERE status = 'running'",
        params![now],
    )
    .map_err(text)
}

/// A copy of a chat gets the notes and the reading list of the answers in it.
pub fn copy(conn: &Connection, from: &str, to: &str) -> Result<(), String> {
    let above = "run_id IN (SELECT run_id FROM messages WHERE session_id = ?2)";
    conn.execute(
        &format!(
            "INSERT INTO work_notes (id, session_id, run_id, text, made_by, created_at, updated_at)
             SELECT lower(hex(randomblob(16))), ?2, run_id, text, made_by, created_at, updated_at FROM work_notes WHERE session_id = ?1 AND {above} ORDER BY rowid"
        ),
        params![from, to],
    )
    .map_err(text)?;
    conn.execute(
        &format!(
            "INSERT OR IGNORE INTO work_reads (session_id, run_id, name, unit, number, total)
             SELECT ?2, run_id, name, unit, number, total FROM work_reads WHERE session_id = ?1 AND {above} ORDER BY rowid"
        ),
        params![from, to],
    )
    .map_err(text)?;
    Ok(())
}

// ── the text ──────────────────────────────────────────────────────────────────

/// What a model wrote, as notes: one a line. A source number that it was never
/// given goes away, and so does a line that says nothing.
pub fn parse(reply: &str, given: &HashSet<usize>) -> Vec<String> {
    reply
        .lines()
        .map(|l| l.trim().trim_start_matches(['-', '*', '\u{2022}']).trim())
        // A small model puts the word for "nothing" behind what it did find.
        .map(|l| l.replace(" (none)", ""))
        .filter(|l| !l.starts_with('#') && !l.starts_with("```"))
        .map(|mut l| {
            for n in cite::numbers(&l).into_iter().filter(|n| !given.contains(n)) {
                l = l.replace(&format!(" [{n}]"), "").replace(&format!("[{n}]"), "");
            }
            l.chars().take(MAX_NOTE).collect::<String>().trim().to_string()
        })
        .filter(|l| {
            let mut words = l.clone();
            for n in cite::numbers(l) {
                words = words.replace(&format!("[{n}]"), "");
            }
            words.chars().filter(|c| c.is_alphanumeric()).count() >= 3 && !matches!(words.trim().trim_end_matches('.').to_lowercase().as_str(), "none" | "(none)" | "nothing")
        })
        .collect()
}

/// "1-3, 7" for 1, 2, 3 and 7.
pub fn ranges(numbers: &[usize]) -> String {
    let mut out: Vec<(usize, usize)> = Vec::new();
    for &n in numbers {
        match out.last_mut() {
            Some((_, to)) if *to + 1 == n => *to = n,
            _ => out.push((n, n)),
        }
    }
    out.iter().map(|(a, b)| if a == b { a.to_string() } else { format!("{a}-{b}") }).collect::<Vec<_>>().join(", ")
}

/// The reading list in one line, with the documents nobody has opened yet.
pub fn reading_list(reads: &[Read], documents: &[String]) -> String {
    const SHOWN: usize = 30;
    let mut out: Vec<String> = reads
        .iter()
        .rev()
        .take(SHOWN)
        .rev()
        .map(|r| match r.unit.as_str() {
            "page" | "part" if r.numbers.len() == r.total => format!("\"{}\": all {} {}s.", r.name, r.total, r.unit),
            "page" | "part" => {
                let rest: Vec<usize> = (1..=r.total).filter(|n| !r.numbers.contains(n)).collect();
                format!("\"{}\": {}s {} of {}, not yet {}.", r.name, r.unit, ranges(&r.numbers), r.total, ranges(&rest))
            }
            _ => format!("\"{}\".", r.name),
        })
        .collect();
    if reads.len() > SHOWN {
        out.insert(0, format!("({} earlier ones.)", reads.len() - SHOWN));
    }
    if documents.len() <= UNREAD_SHOWN {
        out.extend(documents.iter().filter(|d| !reads.iter().any(|r| r.name == **d)).map(|d| format!("\"{d}\": nothing yet.")));
    }
    out.join(" ")
}

/// How much each of these texts has words that the others do not have.
fn rareness(texts: &[&str], asked: &str) -> Vec<f64> {
    // Words, and names such as R-01. A number alone is on one page only and says nothing.
    let words = |t: &str| t.split(|c: char| !c.is_alphanumeric() && c != '-').filter(|w| w.chars().any(char::is_alphabetic)).map(str::to_lowercase).collect::<HashSet<String>>();
    let of_text: Vec<HashSet<String>> = texts.iter().map(|t| words(t)).collect();
    let mut often: HashMap<&str, usize> = HashMap::new();
    of_text.iter().flatten().for_each(|w| *often.entry(w).or_default() += 1);
    let asked = words(asked);
    let rare = |w: &String| (texts.len() as f64 / often[w.as_str()] as f64).ln() * if asked.contains(w) { 2.0 } else { 1.0 };
    let score = |words: &HashSet<String>| {
        let mut all: Vec<f64> = words.iter().map(rare).collect();
        all.sort_by(|a, b| b.total_cmp(a));
        all.iter().take(3).sum()
    };
    of_text.iter().map(score).collect()
}

/// The sentences of a page that are least like the others there, in their order.
pub fn unlike(page: &str, how_many: usize, asked: &str) -> Vec<String> {
    let page = page.split_whitespace().collect::<Vec<_>>().join(" ");
    let all = cite::sentences(&page);
    let mut order: Vec<(usize, f64)> = rareness(&all, asked).into_iter().enumerate().collect();
    order.sort_by(|a, b| b.1.total_cmp(&a.1));
    order.truncate(how_many);
    order.sort_by_key(|(i, _)| *i);
    order.into_iter().map(|(i, _)| all[i].trim().chars().take(MAX_NOTE).collect()).collect()
}

/// The notes that fit in `most` characters, in their order. When not all fit,
/// those give way that say what many others say too: a small model notes "Tighten
/// the bolts to table 3" from every page, and one line on page 75 is the answer.
/// What the person wrote stays, and words of the question count more.
fn chosen<'a>(notes: &'a [WorkNote], most: usize, asked: &str) -> Vec<&'a WorkNote> {
    let size = |n: &WorkNote| n.text.chars().count() + 3;
    if notes.iter().map(size).sum::<usize>() <= most {
        return notes.iter().collect();
    }
    let rare = rareness(&notes.iter().map(|n| n.text.as_str()).collect::<Vec<_>>(), asked);
    let mut order: Vec<(usize, f64)> = rare.into_iter().enumerate().map(|(i, r)| (i, if notes[i].made_by == "you" { f64::MAX } else { r })).collect();
    order.sort_by(|a, b| b.1.total_cmp(&a.1).then(b.0.cmp(&a.0)));
    let mut left = most;
    let mut kept: Vec<usize> = order.into_iter().map(|(i, _)| i).take_while(|&i| left.checked_sub(size(&notes[i])).map(|l| left = l).is_some()).collect();
    kept.sort_unstable();
    kept.into_iter().map(|i| &notes[i]).collect()
}

fn lines(notes: &[&WorkNote]) -> Vec<String> {
    notes.iter().flat_map(|n| n.text.lines()).map(|l| format!("- {}", l.trim())).collect()
}

/// The section of the prompt. It says how many notes it leaves out.
pub fn render(notes: &[WorkNote], reading: &str, most: usize, asked: &str) -> Option<String> {
    if notes.is_empty() {
        return None;
    }
    let shown = chosen(notes, most, asked);
    let out = notes.len() - shown.len();
    let mut s = String::from(
        "# Work notes of this chat\nYou wrote these from pages and results that are no longer in front of you. Build on them, and keep their numbers like [3] when you use one.\n",
    );
    if !reading.is_empty() {
        s.push_str(&format!("Read already: {reading}\n"));
    }
    if out > 0 {
        s.push_str(&format!("({out} more notes are not shown here, mostly those that say the same kind of thing as many others. The tool read_work_notes shows all of them. Open them before you write about them, and never guess what they say.)\n"));
    }
    s.push_str(&lines(&shown).join("\n"));
    s.push_str(
        "\nDo not read these pages again, unless you need their exact words. If the question needs all of a document, go on until all of it is read. \
         Say that something is missing only when everything that could have it was read or searched. \
         Say that you read all of a document only when the list above says so, and else say what you read and what you searched.",
    );
    Some(s)
}

// ── for the screen ────────────────────────────────────────────────────────────

pub fn work_of(db: &Database, session_id: &str) -> Result<Work, String> {
    let conn = db.conn.lock().map_err(text)?;
    Ok(Work { notes: rows(&conn, session_id).map_err(text)?, reads: all_reads(&conn, session_id, None).map_err(text)? })
}

#[tauri::command]
pub async fn get_work(session_id: String, db: State<'_, Database>) -> Result<Work, String> {
    work_of(&db, &session_id)
}

pub fn change(db: &Database, id: &str, to: &str) -> Result<(), String> {
    let to = to.trim();
    if to.is_empty() {
        return Err("A note cannot be empty. Delete it instead.".into());
    }
    if to.chars().count() > MAX_NOTE {
        return Err(format!("A note can have {MAX_NOTE} characters at most."));
    }
    let conn = db.conn.lock().map_err(text)?;
    conn.execute(
        "UPDATE work_notes SET text = ?2, made_by = 'you', updated_at = ?3 WHERE id = ?1",
        params![id, to, crate::core::now_rfc3339()],
    )
    .map_err(text)?;
    Ok(())
}

pub fn delete(db: &Database, id: &str) -> Result<(), String> {
    let conn = db.conn.lock().map_err(text)?;
    conn.execute("DELETE FROM work_notes WHERE id = ?1", params![id]).map_err(text)?;
    Ok(())
}

#[tauri::command]
pub async fn set_work_note(id: String, text: String, db: State<'_, Database>) -> Result<(), String> {
    change(&db, &id, &text)
}

#[tauri::command]
pub async fn delete_work_note(id: String, db: State<'_, Database>) -> Result<(), String> {
    delete(&db, &id)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use serde_json::json;

    /// A chat with a question and two answers to it, by the runs `a` and `b`,
    /// and a question below the first one.
    pub fn db() -> Database {
        let db = Database::new(":memory:").unwrap();
        db.conn
            .lock()
            .unwrap()
            .execute_batch(
                "INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('s', 'One', '', ''), ('t', 'Two', '', '');
                 INSERT INTO runs (id, session_id, model_id, status, step_cap, started_at) VALUES
                   ('a', 's', 'm', 'done', 9, ''), ('b', 's', 'm', 'running', 9, '');
                 INSERT INTO messages (id, session_id, role, content, created_at, sort_order, parent_id, run_id) VALUES
                   ('q', 's', 'user', 'Read it', '', 0, NULL, NULL),
                   ('a1', 's', 'assistant', 'A', '', 1, 'q', 'a'),
                   ('b1', 's', 'assistant', 'B', '', 2, 'q', 'b'),
                   ('q2', 's', 'user', 'continue', '', 3, 'a1', NULL);",
            )
            .unwrap();
        db
    }

    fn put(db: &Database, run: &str, texts: &[&str]) {
        add(db, "s", Some(run), None, &texts.iter().map(|t| t.to_string()).collect::<Vec<_>>()).unwrap();
    }

    fn texts(notes: &[WorkNote]) -> Vec<&str> {
        notes.iter().map(|n| n.text.as_str()).collect()
    }

    fn runs(list: &[&str]) -> HashSet<String> {
        list.iter().map(|r| r.to_string()).collect()
    }

    #[test]
    fn a_note_keeps_only_the_numbers_it_was_given() {
        let given = HashSet::from([3, 4]);
        let got = parse("Notes:\n- R-01 is needed, p. 7 [3][9]\n* [4]\n\n- None.\n```\n\u{2022} It weighs 5 kg [4].", &given);
        assert_eq!(got, ["Notes:", "R-01 is needed, p. 7 [3]", "It weighs 5 kg [4]."]);
        assert_eq!(parse(&format!("- {}", "x".repeat(2000)), &given)[0].len(), MAX_NOTE);
        assert!(parse("", &given).is_empty() && parse("- (none)\n- [3] [4]", &given).is_empty());
    }

    #[test]
    fn pages_become_ranges() {
        assert_eq!(ranges(&[1, 2, 3, 7, 9, 10]), "1-3, 7, 9-10");
        let db = db();
        let page = |first: u64, last: u64| json!({ "file": "M.pdf", "of": "128 pages", "first": first, "last": last, "total": 128 });
        add_read(&db, "s", "a", "read_document", &json!({}), &page(1, 4));
        add_read(&db, "s", "a", "read_document", &json!({}), &page(3, 6));
        add_read(&db, "s", "a", "read_document", &json!({}), &json!({ "error": "no" }));
        add_read(&db, "s", "a", "read_file", &json!({ "path": "a.txt" }), &json!({ "text": "x" }));
        add_read(&db, "s", "a", "search_documents", &json!({}), &json!({ "passages": [] }));
        let got = reads(&db, "s", &runs(&["a"]));
        assert_eq!(reading_list(&got, &["M.pdf".into(), "New.pdf".into()]), "\"M.pdf\": pages 1-6 of 128, not yet 7-128. \"a.txt\". \"New.pdf\": nothing yet.");
        assert!(reads(&db, "s", &runs(&["b"])).is_empty());
    }

    #[test]
    fn another_answer_does_not_see_the_notes_of_its_twin() {
        let db = db();
        put(&db, "a", &["from a"]);
        put(&db, "b", &["from b"]);
        assert_eq!(thread_runs(&db, Some("q2"), "c"), runs(&["a", "c"]), "below the first answer");
        assert_eq!(thread_runs(&db, Some("q"), "c"), runs(&["c"]), "a third answer to the same question");
        let seen = notes(&db, "s", &thread_runs(&db, Some("q2"), "c"));
        assert_eq!(texts(&seen), ["from a"]);
    }

    #[test]
    fn a_fork_has_its_own_notes() {
        let db = db();
        put(&db, "a", &["one", "two"]);
        put(&db, "b", &["other"]);
        db.conn.lock().unwrap().execute("INSERT INTO messages (id, session_id, role, content, created_at, sort_order, run_id) VALUES ('f1', 't', 'assistant', 'A', '', 1, 'a')", []).unwrap();
        copy(&db.conn.lock().unwrap(), "s", "t").unwrap();
        let there = notes(&db, "t", &runs(&["a", "b"]));
        assert_eq!(texts(&there), ["one", "two"], "only of the answers that were copied");
        delete(&db, &there[0].id).unwrap();
        assert_eq!(work_of(&db, "s").unwrap().notes.len(), 3, "the first chat keeps its own");
        assert_eq!(texts(&notes(&db, "t", &runs(&["a"]))), ["two"]);
    }

    #[test]
    fn a_deleted_chat_takes_its_notes_along() {
        let db = db();
        put(&db, "a", &["one"]);
        add_read(&db, "s", "a", "read_file", &json!({ "path": "a" }), &json!({}));
        let conn = db.conn.lock().unwrap();
        conn.execute("DELETE FROM sessions WHERE id = 's'", []).unwrap();
        for table in ["work_notes", "work_reads"] {
            assert_eq!(conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get::<_, i64>(0)).unwrap(), 0);
        }
    }

    #[test]
    fn the_odd_sentence_of_a_page_is_found() {
        let same = |n: usize| format!("{n}.1 Tighten the bolts of the {} to table {n}. ", ["pump", "plate", "valve"][n % 3]);
        let page = (1..9).map(same).collect::<String>() + "This part is the safety\nsummary. " + &(9..20).map(same).collect::<String>();
        assert_eq!(unlike(&page, 1, "Which rules are not met?"), ["This part is the safety summary."]);
        assert!(unlike("", 2, "").iter().all(String::is_empty));
    }

    #[test]
    fn the_notes_that_say_what_many_say_give_way() {
        let db = db();
        let same: Vec<String> = (1..=40).map(|n| format!("M.pdf, p. {n}: Clause {n}.4: tighten the bolts of the {} to table {n} [{n}]", ["pump", "plate", "valve"][n % 3])).collect();
        put(&db, "a", &same.iter().map(String::as_str).collect::<Vec<_>>());
        put(&db, "a", &["M.pdf, p. 75: R-18 asks for a chapter on cleaning agents [75]"]);
        put(&db, "a", &same.iter().map(String::as_str).collect::<Vec<_>>());
        let all = notes(&db, "s", &runs(&["a"]));
        change(&db, &all[3].id, "mine").unwrap();
        assert!(change(&db, &all[3].id, "  ").is_err());
        let all = notes(&db, "s", &runs(&["a"]));
        assert_eq!(all[3].made_by, "you");
        let full = render(&all, "", 100_000, "").unwrap();
        assert!(full.matches("\n- ").count() == 81 && !full.contains("not shown"));
        let tight = render(&all, "", 300, "Which rules are not met?").unwrap();
        assert!(tight.contains("R-18") && tight.contains("- mine\n"), "{tight}");
        assert!(tight.contains(&format!("({} more notes are not shown here", 81 - tight.matches("\n- ").count())), "{tight}");
        assert!(render(&[], "\"M.pdf\": page 1 of 3.", 1000, "").is_none());
    }

    #[test]
    fn an_open_run_is_closed_at_the_start() {
        let db = db();
        assert_eq!(close_open_runs(&db).unwrap(), 1);
        assert_eq!(close_open_runs(&db).unwrap(), 0);
        let status = |id: &str| db.conn.lock().unwrap().query_row("SELECT status FROM runs WHERE id = ?1", [id], |r| r.get::<_, String>(0)).unwrap();
        assert_eq!((status("a").as_str(), status("b").as_str()), ("done", "closed"));
    }

    #[test]
    fn a_noted_step_is_known_again() {
        let db = db();
        mark_noted(&db, &["a1".into()]).unwrap();
        assert_eq!(noted(&db, "s"), HashSet::from(["a1".to_string()]));
        assert_eq!(run_of_message(&db, "s")["b1"], "b");
    }
}
