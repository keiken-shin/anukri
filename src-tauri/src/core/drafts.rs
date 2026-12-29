//! Drafts: the longer things the model makes for the person, kept with every
//! version. One store for every kind (T7.10).
//!
//! What differs per kind lives in `KINDS` here and in `src/components/drafts/kinds.ts`,
//! and nowhere else.
//!
//! A version, once written, is never changed or deleted by the model. Going
//! back to an old version writes a new one. A draft outlives the chat that
//! made it; only the person deletes one.

use crate::db::Database;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

/// Every kind of draft. Adding one means adding it here and in `kinds.ts`.
pub const KINDS: &[&str] = &["document", "code", super::diagram::KIND];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Draft {
    pub id: String,
    pub origin_session_id: Option<String>,
    /// The title of the chat that made it, while that chat still exists.
    pub origin_title: Option<String>,
    pub project_id: Option<String>,
    pub kind: String,
    pub title: String,
    pub language: Option<String>,
    pub latest: i64,
    pub latest_change: String,
    /// The start of the newest version, for its picture in the list. A
    /// diagram comes whole: half of one cannot be drawn.
    pub excerpt: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Version {
    pub id: String,
    pub draft_id: String,
    pub n: i64,
    pub content: String,
    pub change: String,
    pub made_by: String,
    pub session_id: Option<String>,
    pub message_id: Option<String>,
    pub sources: Option<String>,
    pub created_at: String,
}

impl Version {
    /// What its source numbers stand for.
    pub fn passages(&self) -> Vec<super::docs::Hit> {
        self.sources.as_deref().and_then(|j| serde_json::from_str(j).ok()).unwrap_or_default()
    }
}

/// A version about to be written.
pub struct NewVersion<'a> {
    pub content: &'a str,
    pub change: &'a str,
    /// `model` or `you`.
    pub made_by: &'a str,
    pub session_id: Option<&'a str>,
    pub message_id: Option<&'a str>,
    pub sources: Option<&'a str>,
}

const DRAFT_SELECT: &str = "SELECT d.id, d.origin_session_id, s.title, d.project_id, d.kind, d.title, d.language,
        v.n, v.change, CASE d.kind WHEN 'diagram' THEN v.content ELSE substr(v.content, 1, 2000) END, d.created_at, d.updated_at
     FROM drafts d
     JOIN draft_versions v ON v.draft_id = d.id
        AND v.n = (SELECT MAX(n) FROM draft_versions WHERE draft_id = d.id)
     LEFT JOIN sessions s ON s.id = d.origin_session_id";

fn map_draft(r: &rusqlite::Row) -> rusqlite::Result<Draft> {
    Ok(Draft {
        id: r.get(0)?,
        origin_session_id: r.get(1)?,
        origin_title: r.get(2)?,
        project_id: r.get(3)?,
        kind: r.get(4)?,
        title: r.get(5)?,
        language: r.get(6)?,
        latest: r.get(7)?,
        latest_change: r.get(8)?,
        excerpt: r.get(9)?,
        created_at: r.get(10)?,
        updated_at: r.get(11)?,
    })
}

const VERSION_COLS: &str = "id, draft_id, n, content, change, made_by, session_id, message_id, sources, created_at";

fn map_version(r: &rusqlite::Row) -> rusqlite::Result<Version> {
    Ok(Version {
        id: r.get(0)?,
        draft_id: r.get(1)?,
        n: r.get(2)?,
        content: r.get(3)?,
        change: r.get(4)?,
        made_by: r.get(5)?,
        session_id: r.get(6)?,
        message_id: r.get(7)?,
        sources: r.get(8)?,
        created_at: r.get(9)?,
    })
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn get_in(conn: &Connection, draft_id: &str) -> Result<Draft, String> {
    conn.query_row(&format!("{DRAFT_SELECT} WHERE d.id = ?1"), params![draft_id], map_draft)
        .optional()
        .map_err(err)?
        .ok_or_else(|| "That draft does not exist. It may have been deleted.".to_string())
}

/// The text of one version, for the frame that shows it as a page.
pub fn page(db: &Database, draft_id: &str, n: i64) -> Option<String> {
    let conn = db.conn.lock().ok()?;
    conn.query_row("SELECT content FROM draft_versions WHERE draft_id = ?1 AND n = ?2", params![draft_id, n], |r| r.get(0)).ok()
}

/// Write the next version. `n` is read and inserted under the one lock the
/// caller holds, so two writes can never take the same number.
fn insert_version(conn: &Connection, draft_id: &str, v: &NewVersion) -> Result<Version, String> {
    let n: i64 = conn
        .query_row("SELECT COALESCE(MAX(n), 0) + 1 FROM draft_versions WHERE draft_id = ?1", params![draft_id], |r| r.get(0))
        .map_err(err)?;
    let id = uuid::Uuid::new_v4().to_string();
    let now = crate::core::now_utc_seconds();
    conn.execute(
        &format!("INSERT INTO draft_versions ({VERSION_COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"),
        params![id, draft_id, n, v.content, v.change, v.made_by, v.session_id, v.message_id, v.sources, now],
    )
    .map_err(err)?;
    conn.execute("UPDATE drafts SET updated_at = ?2 WHERE id = ?1", params![draft_id, now]).map_err(err)?;
    conn.query_row(&format!("SELECT {VERSION_COLS} FROM draft_versions WHERE id = ?1"), params![id], map_version)
        .map_err(err)
}

/// A new draft at version 1, remembered as made by this chat (and its
/// project), and linked to it.
pub fn create(
    db: &Database,
    session_id: &str,
    kind: &str,
    title: &str,
    language: Option<&str>,
    v: NewVersion,
) -> Result<(Draft, Version), String> {
    let conn = db.conn.lock().map_err(err)?;
    let project_id: Option<String> = conn
        .query_row("SELECT project_id FROM sessions WHERE id = ?1", params![session_id], |r| r.get(0))
        .optional()
        .map_err(err)?
        .flatten();
    let made = insert(&conn, Some(session_id), project_id.as_deref(), kind, title, language, &v)?;
    conn.execute(
        "INSERT OR IGNORE INTO draft_links (session_id, draft_id, created_at) VALUES (?1, ?2, ?3)",
        params![session_id, made.0.id, crate::core::now_utc_seconds()],
    )
    .map_err(err)?;
    Ok(made)
}

/// A new document in a workspace that no chat made.
pub fn create_in(db: &Database, project_id: &str, title: &str, v: NewVersion) -> Result<Draft, String> {
    let conn = db.conn.lock().map_err(err)?;
    Ok(insert(&conn, None, Some(project_id), "document", title, None, &v)?.0)
}

fn insert(
    conn: &Connection,
    session_id: Option<&str>,
    project_id: Option<&str>,
    kind: &str,
    title: &str,
    language: Option<&str>,
    v: &NewVersion,
) -> Result<(Draft, Version), String> {
    if !KINDS.contains(&kind) {
        return Err(format!("kind must be one of: {}.", KINDS.join(", ")));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let now = crate::core::now_utc_seconds();
    conn.execute(
        "INSERT INTO drafts (id, origin_session_id, project_id, kind, title, language, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
        params![id, session_id, project_id, kind, title, language, now],
    )
    .map_err(err)?;
    let version = insert_version(conn, &id, v)?;
    Ok((get_in(conn, &id)?, version))
}

pub fn add_version(db: &Database, draft_id: &str, v: NewVersion) -> Result<Version, String> {
    let conn = db.conn.lock().map_err(err)?;
    get_in(&conn, draft_id)?;
    insert_version(&conn, draft_id, &v)
}

pub fn latest(db: &Database, draft_id: &str) -> Result<Version, String> {
    let conn = db.conn.lock().map_err(err)?;
    conn.query_row(
        &format!("SELECT {VERSION_COLS} FROM draft_versions WHERE draft_id = ?1 ORDER BY n DESC LIMIT 1"),
        params![draft_id],
        map_version,
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "That draft does not exist. It may have been deleted.".to_string())
}

/// Every version of a draft, newest first.
pub fn versions(db: &Database, draft_id: &str) -> Result<Vec<Version>, String> {
    let conn = db.conn.lock().map_err(err)?;
    let mut stmt = conn
        .prepare(&format!("SELECT {VERSION_COLS} FROM draft_versions WHERE draft_id = ?1 ORDER BY n DESC"))
        .map_err(err)?;
    let rows = stmt.query_map(params![draft_id], map_version).map_err(err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(err)
}

pub fn get(db: &Database, draft_id: &str) -> Result<Draft, String> {
    let conn = db.conn.lock().map_err(err)?;
    get_in(&conn, draft_id)
}

/// Every draft, newest change first, filtered for the library. `text` is
/// looked for in the title and in the latest version.
pub fn list(db: &Database, project_id: Option<&str>, kind: Option<&str>, text: Option<&str>) -> Result<Vec<Draft>, String> {
    let conn = db.conn.lock().map_err(err)?;
    let like = text.map(str::trim).filter(|q| !q.is_empty()).map(|q| format!("%{}%", q.replace('%', "\\%").replace('_', "\\_")));
    let mut stmt = conn
        .prepare(&format!(
            "{DRAFT_SELECT}
             WHERE (?1 IS NULL OR d.project_id = ?1)
               AND (?2 IS NULL OR d.kind = ?2)
               AND (?3 IS NULL OR d.title LIKE ?3 ESCAPE '\\' OR v.content LIKE ?3 ESCAPE '\\')
             ORDER BY d.updated_at DESC, d.rowid DESC"
        ))
        .map_err(err)?;
    let rows = stmt.query_map(params![project_id, kind, like], map_draft).map_err(err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(err)
}

/// The drafts linked to one chat, newest change first.
pub fn linked(db: &Database, session_id: &str) -> Result<Vec<Draft>, String> {
    let conn = db.conn.lock().map_err(err)?;
    let mut stmt = conn
        .prepare(&format!(
            "{DRAFT_SELECT}
             JOIN draft_links l ON l.draft_id = d.id AND l.session_id = ?1
             ORDER BY d.updated_at DESC, d.rowid DESC"
        ))
        .map_err(err)?;
    let rows = stmt.query_map(params![session_id], map_draft).map_err(err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(err)
}

pub fn is_linked(db: &Database, session_id: &str, draft_id: &str) -> Result<bool, String> {
    let conn = db.conn.lock().map_err(err)?;
    conn.query_row(
        "SELECT 1 FROM draft_links WHERE session_id = ?1 AND draft_id = ?2",
        params![session_id, draft_id],
        |_| Ok(()),
    )
    .optional()
    .map(|o| o.is_some())
    .map_err(err)
}

pub fn link(db: &Database, session_id: &str, draft_id: &str) -> Result<(), String> {
    let conn = db.conn.lock().map_err(err)?;
    get_in(&conn, draft_id)?;
    conn.execute(
        "INSERT OR IGNORE INTO draft_links (session_id, draft_id, created_at) VALUES (?1, ?2, ?3)",
        params![session_id, draft_id, crate::core::now_utc_seconds()],
    )
    .map_err(err)?;
    Ok(())
}

/// Give chat `to` every draft chat `from` uses. For a forked chat: the fork
/// works on the same drafts rather than copies, and each version records
/// which chat wrote it. Takes the connection because the fork already holds
/// the lock.
pub fn copy_links(conn: &Connection, from: &str, to: &str) -> Result<(), String> {
    conn.execute(
        "INSERT OR IGNORE INTO draft_links (session_id, draft_id, created_at)
         SELECT ?2, draft_id, ?3 FROM draft_links WHERE session_id = ?1",
        params![from, to, crate::core::now_utc_seconds()],
    )
    .map_err(err)?;
    Ok(())
}

/// Go back to version `n`: a new version with its content, by the person.
pub fn revert(db: &Database, draft_id: &str, n: i64, session_id: Option<&str>) -> Result<Version, String> {
    let conn = db.conn.lock().map_err(err)?;
    // Its source numbers come back with it.
    let (content, sources): (String, Option<String>) = conn
        .query_row("SELECT content, sources FROM draft_versions WHERE draft_id = ?1 AND n = ?2", params![draft_id, n], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
        .map_err(err)?
        .ok_or_else(|| format!("This draft has no version {}.", n))?;
    let change = format!("Went back to version {}", n);
    insert_version(
        &conn,
        draft_id,
        &NewVersion { content: &content, change: &change, made_by: "you", session_id, message_id: None, sources: sources.as_deref() },
    )
}

/// Save what the person typed into a draft (T7.11). The same text again makes
/// no version: a save that changed nothing is not a change.
pub fn save_by_hand(db: &Database, draft_id: &str, content: &str, session_id: Option<&str>) -> Result<Version, String> {
    let before = latest(db, draft_id)?;
    if before.content == content {
        return Ok(before);
    }
    if content.trim().is_empty() {
        return Err("A draft cannot be empty. Delete it on the Drafts page instead.".into());
    }
    add_version(
        db,
        draft_id,
        NewVersion {
            content,
            change: "Edited by hand",
            made_by: "you",
            session_id,
            message_id: None,
            // The numbers in the text still mean the same passages.
            sources: before.sources.as_deref(),
        },
    )
}

/// Delete a draft and every version of it. Only the person does this.
pub fn delete(db: &Database, draft_id: &str) -> Result<(), String> {
    let conn = db.conn.lock().map_err(err)?;
    conn.execute("DELETE FROM drafts WHERE id = ?1", params![draft_id]).map_err(err)?;
    Ok(())
}

/// A chat's drafts and the latest version of the one open beside it.
pub type ChatDrafts = (Vec<Draft>, Option<Version>);

/// What the model is shown: the drafts linked to this chat, and the whole
/// text of the open one, so it can change it with exact text.
///
/// `room_chars` is the room the assembler has left. When the open draft's
/// text does not fit, the list still goes in and says so plainly: a model
/// that cannot see the text must not guess at it with `edit_draft`.
pub fn render(linked: &[Draft], open: Option<&Version>, room_chars: usize) -> Option<String> {
    if linked.is_empty() {
        return None;
    }
    let mut out = String::from(
        "# Drafts in this chat\nChange one with edit_draft (exact text) or write_draft with its id. \
         Make a new one with write_draft and no id.\n",
    );
    for d in linked {
        let lang = d.language.as_deref().map(|l| format!("{}, ", l)).unwrap_or_default();
        out.push_str(&format!(
            "- {}: {} ({}, {}version {}, last change: {})\n",
            d.id, d.title, d.kind, lang, d.latest, d.latest_change
        ));
    }
    if let Some(v) = open {
        let title = linked.iter().find(|d| d.id == v.draft_id).map(|d| d.title.as_str()).unwrap_or("the draft");
        // Said outright: the chat above may describe an older version, and
        // without this the model believes the chat over the text.
        let who = if v.made_by == "you" { "The person" } else { "You" };
        let section = format!(
            "\n## Open draft: {}, version {}\nThis is its text now. {} made the last change ({}), \
             so it can differ from what the chat above says.\n\n{}",
            title, v.n, who, v.change, v.content
        );
        if out.chars().count() + section.chars().count() <= room_chars {
            out.push_str(&section);
        } else {
            out.push_str(&format!(
                "\nThe text of {} is too long to include here. Use write_draft to replace it whole.\n",
                title
            ));
        }
    }
    Some(out)
}

/// A line for the end of the person's latest message when they made the
/// open draft's last change. The text in the system prompt alone was not
/// enough: the model believed the chat above it, which described an older
/// version. Shown only in the prompt, never saved.
///
/// `mine` is the text as the model last wrote it. With it the note says which
/// lines changed, so the model can say so and keep to them (T7.12).
pub fn person_note(title: &str, open: &Version, mine: Option<&str>) -> Option<String> {
    (open.made_by == "you").then(|| {
        let lines = mine.map(|m| changed_lines(m, &open.content)).filter(|l| !l.is_empty());
        let what = lines.map(|l| format!(" The lines they took out (-) and put in (+):\n{}\n", l)).unwrap_or_default();
        format!(
            "\n\n(From the app, not the person: since you last wrote it, the person changed the draft {}: {}. \
             It is now version {}.{} Its text under \"Open draft\" is the current one; trust it over the chat above. \
             Keep their changes. If they matter for your answer, say in a few words what you saw them change.)",
            title, open.change, open.n, what
        )
    })
}

/// The text as the model last wrote it, or as it began if the person did.
pub fn last_by_model(db: &Database, draft_id: &str) -> Option<String> {
    let conn = db.conn.lock().ok()?;
    conn.query_row(
        "SELECT content FROM draft_versions WHERE draft_id = ?1 ORDER BY made_by = 'model' DESC, \
         CASE made_by WHEN 'model' THEN -n ELSE n END LIMIT 1",
        params![draft_id],
        |r| r.get(0),
    )
    .ok()
}

/// The most of a change the model is shown. The whole new text is in the
/// prompt anyway.
const CHANGE_CHARS: usize = 1_500;

/// What differs between two texts, line by line: "- old" and "+ new".
fn changed_lines(old: &str, new: &str) -> String {
    let (a, b): (Vec<&str>, Vec<&str>) = (old.lines().collect(), new.lines().collect());
    let start = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let end = a[start..].iter().rev().zip(b[start..].iter().rev()).take_while(|(x, y)| x == y).count();
    let (a, b) = (&a[start..a.len() - end], &b[start..b.len() - end]);
    // The longest run of lines both have, counted from the end.
    // ponytail: n * m cells; two texts that differ over more than this are
    // shown as one block, which the limit below cuts anyway.
    let small = a.len() * b.len() <= 1_000_000;
    let mut same = vec![vec![0u32; b.len() + 1]; if small { a.len() + 1 } else { 0 }];
    if small {
        for i in (0..a.len()).rev() {
            for j in (0..b.len()).rev() {
                same[i][j] = if a[i] == b[j] { same[i + 1][j + 1] + 1 } else { same[i + 1][j].max(same[i][j + 1]) };
            }
        }
    }
    let (mut i, mut j, mut out) = (0, 0, Vec::new());
    while i < a.len() || j < b.len() {
        if small && i < a.len() && j < b.len() && a[i] == b[j] {
            i += 1;
            j += 1;
        } else if i < a.len() && (!small || j == b.len() || same[i + 1][j] >= same[i][j + 1]) {
            out.push(("- ", a[i]));
            i += 1;
        } else {
            out.push(("+ ", b[j]));
            j += 1;
        }
    }
    let text = out.iter().filter(|(_, l)| !l.trim().is_empty()).map(|(s, l)| format!("{s}{l}")).collect::<Vec<_>>().join("\n");
    match text.char_indices().nth(CHANGE_CHARS) {
        Some((at, _)) => format!("{}\n(and more)", &text[..at]),
        None => text,
    }
}

/// The answer without the ids of these drafts (T11.20). The model needs them for
/// its tools, and a small one also writes them down: "saved as a draft
/// (c6bf346c-...)". They say nothing to a person.
pub fn without_ids(answer: &str, drafts: &[Draft]) -> String {
    let mut out = answer.to_string();
    for d in drafts {
        while let Some(at) = out.find(&d.id) {
            let marks = |c: char| matches!(c, '`' | '"' | '*' | '\'');
            let mut before = out[..at].trim_end_matches(marks).to_string();
            let mut after = out[at + d.id.len()..].trim_start_matches(marks).to_string();
            // "(draft_id: ...", "with the id ...": the words for it go too.
            loop {
                let cut = before.trim_end_matches([' ', ':', '=', '`', '*']);
                let lower = cut.to_ascii_lowercase();
                let Some(word) = ["draft_id", "draft id", "with id", "with the id", "the id", "id"]
                    .iter()
                    .find(|w| lower.ends_with(**w) && !lower[..lower.len() - w.len()].ends_with(|c: char| c.is_alphanumeric()))
                else {
                    break;
                };
                before.truncate(cut.len() - word.len());
            }
            if before.trim_end().ends_with('(') && after.starts_with(')') {
                before.truncate(before.trim_end().len() - 1);
                after.remove(0);
            }
            // A label in bold leaves its stars.
            let line = before.rfind('\n').map_or(0, |n| n + 1);
            if before[line..].chars().all(|c| c == '*' || c == ' ') {
                before.truncate(line);
            }
            if after.starts_with(['.', ',', ')', ';', '\n']) || after.is_empty() || after.starts_with(' ') {
                before.truncate(before.trim_end_matches(' ').len());
            }
            out = before + &after;
        }
    }
    out
}

// ── commands ─────────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn list_drafts(
    project_id: Option<String>,
    kind: Option<String>,
    query: Option<String>,
    db: State<'_, Database>,
) -> Result<Vec<Draft>, String> {
    list(&db, project_id.as_deref(), kind.as_deref(), query.as_deref())
}

#[tauri::command]
pub async fn get_draft(id: String, db: State<'_, Database>) -> Result<Draft, String> {
    get(&db, &id)
}

#[tauri::command]
pub async fn get_draft_versions(draft_id: String, db: State<'_, Database>) -> Result<Vec<Version>, String> {
    versions(&db, &draft_id)
}

#[tauri::command]
pub async fn get_session_drafts(session_id: String, db: State<'_, Database>) -> Result<Vec<Draft>, String> {
    linked(&db, &session_id)
}

#[tauri::command]
pub async fn link_draft(session_id: String, draft_id: String, db: State<'_, Database>) -> Result<(), String> {
    link(&db, &session_id, &draft_id)
}

#[tauri::command]
pub async fn revert_draft(
    draft_id: String,
    n: i64,
    session_id: Option<String>,
    db: State<'_, Database>,
) -> Result<Version, String> {
    revert(&db, &draft_id, n, session_id.as_deref())
}

#[tauri::command]
pub async fn save_draft(
    draft_id: String,
    content: String,
    session_id: Option<String>,
    db: State<'_, Database>,
) -> Result<Version, String> {
    save_by_hand(&db, &draft_id, &content, session_id.as_deref())
}

#[tauri::command]
pub async fn delete_draft(id: String, db: State<'_, Database>) -> Result<(), String> {
    delete(&db, &id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Database {
        let db = Database::new(":memory:").unwrap();
        {
            let conn = db.conn.lock().unwrap();
            for s in ["s", "s2", "other"] {
                conn.execute(
                    "INSERT INTO sessions (id, title, created_at, updated_at) VALUES (?1, 'Chat ' || ?1, 'now', 'now')",
                    [s],
                )
                .unwrap();
            }
        }
        db
    }

    fn v<'a>(content: &'a str, change: &'a str) -> NewVersion<'a> {
        NewVersion { content, change, made_by: "model", session_id: Some("s"), message_id: None, sources: None }
    }

    #[test]
    fn a_new_draft_is_version_one_linked_to_its_chat() {
        let db = db();
        let (d, ver) = create(&db, "s", "document", "Plan", None, v("# Plan", "First draft")).unwrap();
        assert_eq!(ver.n, 1);
        assert_eq!(d.latest, 1);
        assert_eq!(d.latest_change, "First draft");
        assert_eq!(d.origin_session_id.as_deref(), Some("s"));
        assert_eq!(d.origin_title.as_deref(), Some("Chat s"));
        assert!(is_linked(&db, "s", &d.id).unwrap());
        assert!(!is_linked(&db, "s2", &d.id).unwrap());
    }

    #[test]
    fn versions_count_up_without_gaps() {
        let db = db();
        let (d, _) = create(&db, "s", "document", "Plan", None, v("1", "a")).unwrap();
        for c in ["2", "3", "4"] {
            add_version(&db, &d.id, v(c, "next")).unwrap();
        }
        let ns: Vec<i64> = versions(&db, &d.id).unwrap().iter().map(|x| x.n).collect();
        assert_eq!(ns, vec![4, 3, 2, 1]);
        assert_eq!(latest(&db, &d.id).unwrap().content, "4");
        assert_eq!(get(&db, &d.id).unwrap().latest, 4);
    }

    #[test]
    fn an_unknown_kind_is_refused() {
        let err = create(&db(), "s", "table", "T", None, v("x", "a")).unwrap_err();
        assert!(err.contains("document, code"), "{}", err);
    }

    #[test]
    fn going_back_makes_a_new_version() {
        let db = db();
        let (d, _) = create(&db, "s", "document", "Plan", None, v("a", "one")).unwrap();
        add_version(&db, &d.id, v("b", "two")).unwrap();
        let back = revert(&db, &d.id, 1, Some("s")).unwrap();
        assert_eq!(back.n, 3);
        assert_eq!(back.content, "a");
        assert_eq!(back.made_by, "you");
        assert_eq!(back.change, "Went back to version 1");
        assert_eq!(versions(&db, &d.id).unwrap().len(), 3);
        assert!(revert(&db, &d.id, 9, None).is_err());
        // Its marks lead somewhere only with the sources of that version.
        add_version(&db, &d.id, NewVersion { sources: Some("[1]"), ..v("c", "three") }).unwrap();
        assert_eq!(revert(&db, &d.id, 4, None).unwrap().sources.as_deref(), Some("[1]"));
    }

    #[test]
    fn a_hand_edit_is_a_version_by_the_person_and_can_be_searched() {
        let db = db();
        let mut first = v("old text", "one");
        first.sources = Some("[]");
        let (d, _) = create(&db, "s", "document", "Plan", None, first).unwrap();
        let ver = save_by_hand(&db, &d.id, "a relief valve", Some("s")).unwrap();
        assert_eq!((ver.n, ver.made_by.as_str(), ver.sources.as_deref()), (2, "you", Some("[]")));
        assert_eq!(save_by_hand(&db, &d.id, "a relief valve", None).unwrap().n, 2, "no change, no version");
        assert!(save_by_hand(&db, &d.id, "  ", None).is_err());
        assert_eq!(list(&db, None, None, Some("relief")).unwrap().len(), 1);
        assert!(list(&db, None, None, Some("old text")).unwrap().is_empty(), "only the latest version is searched");
    }

    #[test]
    fn deleting_the_chat_keeps_the_draft() {
        let db = db();
        let (d, _) = create(&db, "s", "document", "Plan", None, v("a", "one")).unwrap();
        db.conn.lock().unwrap().execute("DELETE FROM sessions WHERE id = 's'", []).unwrap();
        let kept = get(&db, &d.id).unwrap();
        assert_eq!(kept.origin_session_id, None);
        assert_eq!(kept.origin_title, None);
        assert_eq!(versions(&db, &d.id).unwrap().len(), 1);
        assert_eq!(versions(&db, &d.id).unwrap()[0].session_id, None);
        assert!(linked(&db, "s").unwrap().is_empty());
        assert_eq!(list(&db, None, None, None).unwrap().len(), 1);
    }

    #[test]
    fn deleting_a_draft_removes_its_versions_and_links() {
        let db = db();
        let (d, _) = create(&db, "s", "document", "Plan", None, v("a", "one")).unwrap();
        delete(&db, &d.id).unwrap();
        assert!(get(&db, &d.id).is_err());
        let conn = db.conn.lock().unwrap();
        let n: i64 = conn.query_row("SELECT count(*) FROM draft_versions WHERE draft_id = ?1", [&d.id], |r| r.get(0)).unwrap();
        let l: i64 = conn.query_row("SELECT count(*) FROM draft_links WHERE draft_id = ?1", [&d.id], |r| r.get(0)).unwrap();
        assert_eq!((n, l), (0, 0));
    }

    #[test]
    fn list_filters_by_kind_and_title() {
        let db = db();
        create(&db, "s", "document", "Pump restart", None, v("a", "one")).unwrap();
        create(&db, "s", "code", "Balls", Some("html"), v("<p>", "one")).unwrap();
        let titles = |l: Vec<Draft>| l.into_iter().map(|d| d.title).collect::<Vec<_>>();
        assert_eq!(titles(list(&db, None, Some("code"), None).unwrap()), vec!["Balls"]);
        assert_eq!(titles(list(&db, None, None, Some("pump")).unwrap()), vec!["Pump restart"]);
        assert_eq!(list(&db, None, None, None).unwrap().len(), 2);
    }

    #[test]
    fn render_lists_drafts_and_shows_the_open_one() {
        let db = db();
        let (a, _) = create(&db, "s", "document", "Plan", None, v("# Plan\nStep one", "one")).unwrap();
        let (b, _) = create(&db, "s", "code", "Balls", Some("html"), v("<p>", "one")).unwrap();
        let open = latest(&db, &a.id).unwrap();
        let text = render(&linked(&db, "s").unwrap(), Some(&open), 10_000).unwrap();
        assert!(text.starts_with("# Drafts in this chat"), "{}", text);
        assert!(text.contains(&format!("- {}: Plan (document, version 1, last change: one)", a.id)), "{}", text);
        assert!(text.contains(&format!("- {}: Balls (code, html, version 1, last change: one)", b.id)), "{}", text);
        assert!(text.contains("## Open draft: Plan, version 1"), "{}", text);
        assert!(text.contains("\n# Plan\nStep one"), "{}", text);
    }

    #[test]
    fn render_says_the_text_shown_is_the_current_one() {
        // Measured: after the person went back to version 1, the model read
        // "changed to 20 minutes" in the chat and answered 20, though the text
        // it was shown said 10-15. Nothing told it the text was newer.
        let db = db();
        let (a, _) = create(&db, "s", "document", "Plan", None, v("10-15 minutes", "one")).unwrap();
        add_version(&db, &a.id, v("20 minutes", "two")).unwrap();
        revert(&db, &a.id, 1, Some("s")).unwrap();
        let open = latest(&db, &a.id).unwrap();
        let text = render(&linked(&db, "s").unwrap(), Some(&open), 10_000).unwrap();
        assert!(text.contains("version 3, last change: Went back to version 1)"), "{}", text);
        assert!(text.contains("This is its text now. The person made the last change"), "{}", text);
    }

    #[test]
    fn render_leaves_out_text_that_does_not_fit() {
        let db = db();
        let (a, _) = create(&db, "s", "document", "Plan", None, v(&"x".repeat(5_000), "one")).unwrap();
        let open = latest(&db, &a.id).unwrap();
        let text = render(&linked(&db, "s").unwrap(), Some(&open), 1_000).unwrap();
        assert!(text.contains(&a.id), "the list is still there: {}", text);
        assert!(text.contains("The text of Plan is too long to include here."), "{}", text);
        assert!(!text.contains("xxxxx"), "{}", text);
    }

    #[test]
    fn render_is_none_without_drafts() {
        assert!(render(&[], None, 10_000).is_none());
    }

    #[test]
    fn a_fork_uses_the_same_drafts() {
        let db = db();
        let (d, _) = create(&db, "s", "document", "Plan", None, v("a", "one")).unwrap();
        copy_links(&db.conn.lock().unwrap(), "s", "s2").unwrap();
        let ids: Vec<String> = linked(&db, "s2").unwrap().into_iter().map(|x| x.id).collect();
        assert_eq!(ids, vec![d.id.clone()]);
        assert_eq!(versions(&db, &d.id).unwrap().len(), 1, "linked, not copied");
        assert_eq!(list(&db, None, None, None).unwrap().len(), 1);
    }

    #[test]
    fn only_the_lines_that_differ_are_told() {
        let old = "# Plan\nFlush for 10 minutes.\nCheck the seal.\nWrite it down.";
        let new = "# Plan\nFlush for 20 minutes.\nCheck the seal.\nWrite it down.\nCall Mira.";
        assert_eq!(changed_lines(old, new), "- Flush for 10 minutes.\n+ Flush for 20 minutes.\n+ Call Mira.");
        assert_eq!(changed_lines(old, old), "");
        assert_eq!(changed_lines("a\nb", ""), "- a\n- b");
        assert!(changed_lines("", &"word\n".repeat(900)).ends_with("(and more)"));
    }

    #[test]
    fn link_is_idempotent() {
        let db = db();
        let (d, _) = create(&db, "s", "document", "Plan", None, v("a", "one")).unwrap();
        link(&db, "s2", &d.id).unwrap();
        link(&db, "s2", &d.id).unwrap();
        assert_eq!(linked(&db, "s2").unwrap().len(), 1);
    }

    #[test]
    fn an_answer_does_not_show_the_id_of_a_draft() {
        let (db, id) = (db(), "c6bf346c-4155-4312-8153-575a67b015aa");
        let (mut d, _) = create(&db, "s", "document", "Plan", None, v("x", "one")).unwrap();
        d.id = id.into();
        let now = |t: &str| without_ids(&t.replace('#', id), std::slice::from_ref(&d));
        for (said, shown) in [
            ("The plan is saved as a draft (#).", "The plan is saved as a draft."),
            ("Saved as a draft (draft_id: `#`), beside the chat.", "Saved as a draft, beside the chat."),
            ("I made the draft with id #.", "I made the draft."),
            ("**Draft ID:** #\nSee it there.", "\nSee it there."),
            ("I changed `#` for you, and # too.", "I changed for you, and too."),
            ("Nothing to hide.", "Nothing to hide."),
        ] {
            assert_eq!(now(said), shown, "{said}");
        }
    }
}
