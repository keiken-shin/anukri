//! Memory blocks.
//!
//! Decision D3. A block is a small, fixed slot of text that is always in the
//! prompt and that the agent edits in place.
//!
//! This exists because the app's `memories` table does not work. It is an
//! ever-growing list, and the 2026-09-17 audit found the thing that matters:
//! nothing ever read it into a prompt. A memory the model never sees is not a
//! memory. Making that list reach the prompt would have been worse, not
//! better, because an unbounded list eventually fills a 32768-token window on
//! its own.
//!
//! So a block is bounded by construction:
//!
//! - there are exactly three of them, with known labels;
//! - each has a hard character cap;
//! - writing past the cap is never silently truncated.
//!
//! When an append does not fit, the memory tool compacts the block with the
//! model and tries again (`compact`). The old text is kept in
//! `memory_block_history` first, and the result must pass mechanical checks,
//! so a bad compaction is refused, and a good one can still be undone.
//! `user_facts` lives in the global scope, unless the workspace is isolated;
//! see `GLOBAL_LABEL`.

use crate::db::Database;
use rusqlite::params;
use serde::{Deserialize, Serialize};

/// The global scope. Blocks here apply to every chat.
pub const GLOBAL: &str = "";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BlockSpec {
    pub label: &'static str,
    pub cap: usize,
    pub purpose: &'static str,
}

/// The three blocks, their caps, and what each is for.
///
/// The caps add up to 6000 characters, about 1860 tokens at the measured
/// ratio, which is roughly 6% of a 32768-token window. That is the whole
/// point: memory has a known, small, permanent price.
pub const BLOCKS: &[BlockSpec] = &[
    BlockSpec {
        label: "persona",
        cap: 1500,
        purpose: "Who you are and how you should behave in this project.",
    },
    BlockSpec {
        label: "user_facts",
        cap: 2500,
        purpose: "Durable facts about the person you are working with, and their setup.",
    },
    BlockSpec {
        label: "task_state",
        cap: 2000,
        purpose: "Where the current piece of work stands, so it survives into the next chat.",
    },
];

/// The old block for how the model should behave. A project has its own
/// Instructions and Persona for that (T9.40), so the model is no longer
/// offered it. Text already in one still goes into the prompt, and can be
/// edited or emptied, so nobody's notes are lost.
pub const RETIRED_LABEL: &str = "persona";

/// The block that is about the person, not the work. It follows them into
/// every chat, in a workspace or not (decided 2026-12-10, T2.16), except into
/// an isolated workspace, which has its own (T8.2). The other blocks always
/// stay in their own scope.
pub const GLOBAL_LABEL: &str = "user_facts";

/// Whether a workspace keeps to itself. A loose chat never does.
pub fn is_isolated(db: &Database, scope: &str) -> bool {
    let Ok(conn) = db.conn.lock() else { return true };
    conn.query_row("SELECT isolated FROM projects WHERE id = ?1", params![scope], |r| r.get::<_, i64>(0))
        .is_ok_and(|n| n != 0)
}

/// Where a block actually lives, given the scope a chat is in.
fn home(db: &Database, scope: &str, label: &str) -> String {
    if label == GLOBAL_LABEL && !is_isolated(db, scope) {
        GLOBAL.to_string()
    } else {
        scope.to_string()
    }
}

#[cfg(test)]
pub fn spec(label: &str) -> Option<&'static BlockSpec> {
    BLOCKS.iter().find(|b| b.label == label)
}

/// The blocks the model may write to.
pub fn offered() -> impl Iterator<Item = &'static BlockSpec> {
    BLOCKS.iter().filter(|b| b.label != RETIRED_LABEL)
}

pub fn labels() -> Vec<&'static str> {
    offered().map(|b| b.label).collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Block {
    pub id: String,
    pub scope: String,
    pub label: String,
    pub content: String,
    pub char_cap: i64,
    pub updated_at: String,
}

impl Block {
    pub fn used(&self) -> usize {
        self.content.chars().count()
    }
    pub fn room(&self) -> usize {
        (self.char_cap as usize).saturating_sub(self.used())
    }
}

/// Read every block for a scope, creating any that are missing.
///
/// Blocks are created empty rather than required to exist, so a brand new
/// project behaves the same as an old one.
pub fn load(db: &Database, scope: &str) -> Result<Vec<Block>, String> {
    ensure(db, scope)?;
    ensure(db, GLOBAL)?;
    let facts = home(db, scope, GLOBAL_LABEL);
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, scope, label, content, char_cap, updated_at
             FROM memory_blocks
             WHERE (scope = ?1 AND label <> ?2) OR (scope = ?3 AND label = ?2)",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![scope, GLOBAL_LABEL, facts], |row| {
            Ok(Block {
                id: row.get(0)?,
                scope: row.get(1)?,
                label: row.get(2)?,
                content: row.get(3)?,
                char_cap: row.get(4)?,
                updated_at: row.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let mut blocks = rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;

    // Always in the declared order, so the prompt is stable between runs.
    blocks.sort_by_key(|b| BLOCKS.iter().position(|s| s.label == b.label).unwrap_or(99));
    Ok(blocks)
}

fn ensure(db: &Database, scope: &str) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = crate::core::now_rfc3339();
    for s in BLOCKS {
        conn.execute(
            "INSERT OR IGNORE INTO memory_blocks (id, scope, label, content, char_cap, updated_at)
             VALUES (?1, ?2, ?3, '', ?4, ?5)",
            params![
                uuid::Uuid::new_v4().to_string(),
                scope,
                s.label,
                s.cap as i64,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn get(db: &Database, scope: &str, label: &str) -> Result<Block, String> {
    load(db, scope)?
        .into_iter()
        .find(|b| b.label == label)
        .ok_or_else(|| format!("There is no memory block called \"{}\".", label))
}

fn write(db: &Database, scope: &str, label: &str, content: &str) -> Result<(), String> {
    let home = home(db, scope, label);
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE memory_blocks SET content = ?1, updated_at = ?2 WHERE scope = ?3 AND label = ?4",
        params![content, crate::core::now_rfc3339(), home, label],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Add a line to a block.
///
/// If it would not fit, this refuses and says how much room there is. The
/// memory tool then compacts the block and tries once more; this function
/// itself never calls the model, so it stays synchronous and testable.
pub fn append(db: &Database, scope: &str, label: &str, text: &str) -> Result<Block, String> {
    let block = get(db, scope, label)?;
    let addition = text.trim();
    if addition.is_empty() {
        return Err("There is nothing to add.".into());
    }

    let separator = if block.content.trim().is_empty() { "" } else { "\n" };
    let needed = addition.chars().count() + separator.len();

    if needed > block.room() {
        return Err(format!(
            "That does not fit in \"{}\". It needs {} characters and only {} are free of {}. \
             Use memory_replace to shorten or remove something first.",
            label,
            needed,
            block.room(),
            block.char_cap
        ));
    }

    let updated = format!("{}{}{}", block.content, separator, addition);
    write(db, scope, label, &updated)?;
    get(db, scope, label)
}

/// Replace an exact piece of text inside a block.
///
/// `old` must appear exactly once. Zero matches means the agent is working
/// from a stale copy; several means the edit is ambiguous. Both are reported
/// rather than guessed at, which is the same rule the tool checks follow.
/// Passing an empty `new` deletes the text.
pub fn replace(
    db: &Database,
    scope: &str,
    label: &str,
    old: &str,
    new: &str,
) -> Result<Block, String> {
    let block = get(db, scope, label)?;
    if old.is_empty() {
        return Err("\"old\" cannot be empty. Use memory_append to add new text.".into());
    }

    let count = block.content.matches(old).count();
    if count == 0 {
        return Err(format!(
            "\"{}\" does not contain that text, so nothing was changed. Read the block first.",
            label
        ));
    }
    if count > 1 {
        return Err(format!(
            "That text appears {} times in \"{}\", so the edit is ambiguous. Include more \
             surrounding text to make it unique.",
            count, label
        ));
    }

    save_history(db, scope, label, &block.content, "replaced")?;
    let updated = block.content.replacen(old, new, 1);
    let trimmed: String = updated
        .lines()
        .filter(|l| !l.trim().is_empty())
        .collect::<Vec<_>>()
        .join("\n");

    if trimmed.chars().count() > block.char_cap as usize {
        return Err(format!(
            "That edit would make \"{}\" {} characters, over its limit of {}.",
            label,
            trimmed.chars().count(),
            block.char_cap
        ));
    }

    write(db, scope, label, &trimmed)?;
    get(db, scope, label)
}

/// Set a block's whole content, for a person editing it by hand.
///
/// The cap still applies. It is what keeps memory from growing into the
/// context window, so it holds for the user as well as for the agent.
pub fn set(db: &Database, scope: &str, label: &str, content: &str) -> Result<Block, String> {
    let block = get(db, scope, label)?;
    let trimmed = content.trim();
    if trimmed.chars().count() > block.char_cap as usize {
        return Err(format!(
            "That is {} characters, over the {} limit for \"{}\".",
            trimmed.chars().count(),
            block.char_cap,
            label
        ));
    }
    write(db, scope, label, trimmed)?;
    get(db, scope, label)
}

/// Keep the text a block had before a destructive change, so it can be undone.
fn save_history(db: &Database, scope: &str, label: &str, content: &str, reason: &str) -> Result<(), String> {
    if content.trim().is_empty() {
        return Ok(());
    }
    let home = home(db, scope, label);
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO memory_block_history (scope, label, content, reason, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![home, label, content, reason, crate::core::now_rfc3339()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// How many earlier versions of a block can be restored.
pub fn history_count(db: &Database, scope: &str, label: &str) -> usize {
    let home = home(db, scope, label);
    let Ok(conn) = db.conn.lock() else { return 0 };
    conn.query_row(
        "SELECT COUNT(*) FROM memory_block_history WHERE scope = ?1 AND label = ?2",
        params![home, label],
        |r| r.get::<_, i64>(0),
    )
    .map(|n| n as usize)
    .unwrap_or(0)
}

/// Put back the version a block had before its last compaction or edit by the
/// model. That version is taken off the history, so undoing twice steps back
/// twice.
pub fn undo(db: &Database, scope: &str, label: &str) -> Result<Block, String> {
    let home = home(db, scope, label);
    let (id, content) = {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT id, content FROM memory_block_history WHERE scope = ?1 AND label = ?2
             ORDER BY id DESC LIMIT 1",
            params![home, label],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
        )
        .map_err(|_| format!("\"{}\" has no earlier version to go back to.", label))?
    };
    write(db, scope, label, &content)?;
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM memory_block_history WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    drop(conn);
    get(db, scope, label)
}

/// What compaction aims for: well under the cap, so the next few facts fit
/// without compacting again straight away.
pub fn compaction_target(cap: usize) -> usize {
    cap * 6 / 10
}

const COMPACT_PROMPT: &str = "You tidy a list of notes that an assistant keeps between chats. \
Rewrite the notes so they are shorter. Rules: keep every fact that is still true; merge \
duplicates; when two notes disagree, keep the later one; keep names, numbers and dates exactly; \
one short fact per line; no headings, no commentary. Reply with the notes only.";

/// Shorten a full block with the model, keeping the old text for undo.
///
/// Decided 2026-12-10 (T2.5): a full block must not stop the work. The checks
/// here are mechanical: the result must be non-empty and must actually fit the
/// target. If it does not, nothing is written and the caller gets an error,
/// so a bad compaction can never shrink memory into nonsense silently.
pub async fn compact(
    db: &Database,
    endpoint: &str,
    model: &str,
    scope: &str,
    label: &str,
) -> Result<Block, String> {
    let block = get(db, scope, label)?;
    let target = compaction_target(block.char_cap as usize);
    let user = format!(
        "Notes ({} characters). Rewrite them in at most {} characters.\n\n{}",
        block.used(),
        target,
        block.content
    );
    let out = crate::core::ollama::chat_once(endpoint, model, COMPACT_PROMPT, &user).await?;
    let cleaned: String = out
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    check_compaction(&block.content, &cleaned, target)?;

    save_history(db, scope, label, &block.content, "compacted")?;
    write(db, scope, label, &cleaned)?;
    get(db, scope, label)
}

/// The mechanical checks a compaction result must pass.
fn check_compaction(before: &str, after: &str, target: usize) -> Result<(), String> {
    let n = after.chars().count();
    if n == 0 {
        return Err("Compaction returned nothing, so the notes were left as they were.".into());
    }
    if n > target || n >= before.chars().count() {
        return Err(format!(
            "Compaction came back at {} characters, not under {}, so the notes were left as they were.",
            n, target
        ));
    }
    Ok(())
}

/// Render the blocks for the prompt. Empty blocks are left out entirely:
/// an empty heading teaches the model nothing and still costs tokens.
pub fn render(blocks: &[Block]) -> Option<String> {
    let filled: Vec<&Block> = blocks.iter().filter(|b| !b.content.trim().is_empty()).collect();
    if filled.is_empty() {
        return None;
    }
    let mut out = String::from(
        "# Memory\nThese notes persist between chats. Keep them true and short, and edit them \
         with memory_append and memory_replace when something changes.\n",
    );
    for b in filled {
        out.push_str(&format!("\n## {}\n{}\n", b.label, b.content.trim()));
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Database {
        // An in-memory database runs every migration, so the tests exercise the
        // real schema rather than a hand-written copy of it.
        Database::new(":memory:").unwrap()
    }

    #[test]
    fn blocks_are_created_empty_on_first_read() {
        let d = db();
        let blocks = load(&d, GLOBAL).unwrap();
        assert_eq!(blocks.len(), 3);
        assert_eq!(
            blocks.iter().map(|b| b.label.as_str()).collect::<Vec<_>>(),
            vec!["persona", "user_facts", "task_state"]
        );
        assert!(blocks.iter().all(|b| b.content.is_empty()));
    }

    #[test]
    fn reading_twice_does_not_duplicate_them() {
        let d = db();
        load(&d, GLOBAL).unwrap();
        let again = load(&d, GLOBAL).unwrap();
        assert_eq!(again.len(), 3);
    }

    #[test]
    fn project_blocks_stay_in_their_project() {
        let d = db();
        append(&d, "project-1", "task_state", "Drafting the spec.").unwrap();

        assert_eq!(get(&d, "project-1", "task_state").unwrap().content, "Drafting the spec.");
        assert_eq!(get(&d, "project-2", "task_state").unwrap().content, "");
        assert_eq!(get(&d, GLOBAL, "task_state").unwrap().content, "");
    }

    #[test]
    fn user_facts_follow_the_person_everywhere() {
        // A fact about the person, saved from inside a project, is known in a
        // loose chat and in every other project.
        let d = db();
        append(&d, "project-1", "user_facts", "Works on Windows.").unwrap();
        append(&d, GLOBAL, "user_facts", "Prefers short answers.").unwrap();

        for scope in [GLOBAL, "project-1", "project-2"] {
            assert_eq!(
                get(&d, scope, "user_facts").unwrap().content,
                "Works on Windows.\nPrefers short answers.",
                "scope {:?}",
                scope
            );
        }
        let in_project = load(&d, "project-2").unwrap();
        assert_eq!(in_project.len(), 3, "still exactly one block per label");
    }

    #[test]
    fn an_isolated_workspace_has_its_own_facts() {
        let d = db();
        d.conn
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO projects (id, name, created_at, updated_at, isolated) VALUES ('iso', 'Iso', '', '', 1)",
                [],
            )
            .unwrap();
        append(&d, GLOBAL, "user_facts", "Lives in Oslo.").unwrap();
        assert_eq!(get(&d, "iso", "user_facts").unwrap().content, "", "nothing comes in");

        append(&d, "iso", "user_facts", "Client is Acme.").unwrap();
        assert_eq!(get(&d, GLOBAL, "user_facts").unwrap().content, "Lives in Oslo.", "nothing goes out");

        // Sharing it again gives it the global notes back; its own are kept.
        d.conn.lock().unwrap().execute("UPDATE projects SET isolated = 0", []).unwrap();
        assert_eq!(get(&d, "iso", "user_facts").unwrap().content, "Lives in Oslo.");
        d.conn.lock().unwrap().execute("UPDATE projects SET isolated = 1", []).unwrap();
        assert_eq!(get(&d, "iso", "user_facts").unwrap().content, "Client is Acme.");
    }

    #[test]
    fn append_adds_lines() {
        let d = db();
        append(&d, GLOBAL, "user_facts", "Works on Windows.").unwrap();
        let b = append(&d, GLOBAL, "user_facts", "Has an RTX 5090.").unwrap();
        assert_eq!(b.content, "Works on Windows.\nHas an RTX 5090.");
    }

    #[test]
    fn append_refuses_when_it_will_not_fit() {
        let d = db();
        let cap = spec("persona").unwrap().cap;
        append(&d, GLOBAL, "persona", &"a".repeat(cap - 10)).unwrap();

        let err = append(&d, GLOBAL, "persona", &"b".repeat(50)).unwrap_err();
        assert!(err.contains("does not fit"), "{}", err);
        assert!(err.contains("memory_replace"), "the error must say what to do next: {}", err);

        // Nothing was written, and nothing was silently cut.
        let b = get(&d, GLOBAL, "persona").unwrap();
        assert_eq!(b.used(), cap - 10);
        assert!(!b.content.contains('b'));
    }

    #[test]
    fn a_block_can_never_exceed_its_cap() {
        let d = db();
        let cap = spec("task_state").unwrap().cap;
        for _ in 0..200 {
            let _ = append(&d, GLOBAL, "task_state", &"line of text ".repeat(10));
        }
        let b = get(&d, GLOBAL, "task_state").unwrap();
        assert!(b.used() <= cap, "{} chars is over the {} cap", b.used(), cap);
    }

    #[test]
    fn append_refuses_empty_text() {
        let d = db();
        assert!(append(&d, GLOBAL, "user_facts", "   ").is_err());
    }

    #[test]
    fn unknown_block_is_reported() {
        let d = db();
        let err = append(&d, GLOBAL, "secrets", "x").unwrap_err();
        assert!(err.contains("no memory block"), "{}", err);
    }

    #[test]
    fn replace_edits_in_place() {
        let d = db();
        append(&d, GLOBAL, "user_facts", "Uses 16 GB of RAM.").unwrap();
        let b = replace(&d, GLOBAL, "user_facts", "16 GB", "32 GB").unwrap();
        assert_eq!(b.content, "Uses 32 GB of RAM.");
    }

    #[test]
    fn replace_deletes_when_new_is_empty() {
        let d = db();
        append(&d, GLOBAL, "user_facts", "Keep this.").unwrap();
        append(&d, GLOBAL, "user_facts", "Drop this.").unwrap();
        let b = replace(&d, GLOBAL, "user_facts", "Drop this.", "").unwrap();
        assert_eq!(b.content, "Keep this.", "the blank line must go too");
    }

    #[test]
    fn replace_refuses_when_the_text_is_not_there() {
        let d = db();
        append(&d, GLOBAL, "user_facts", "Something.").unwrap();
        let err = replace(&d, GLOBAL, "user_facts", "nothing like it", "x").unwrap_err();
        assert!(err.contains("does not contain"), "{}", err);
        assert_eq!(get(&d, GLOBAL, "user_facts").unwrap().content, "Something.");
    }

    #[test]
    fn replace_refuses_an_ambiguous_edit() {
        let d = db();
        append(&d, GLOBAL, "user_facts", "cat").unwrap();
        append(&d, GLOBAL, "user_facts", "cat").unwrap();
        let err = replace(&d, GLOBAL, "user_facts", "cat", "dog").unwrap_err();
        assert!(err.contains("appears 2 times"), "{}", err);
        // Unchanged, because a guess here would silently edit the wrong line.
        assert_eq!(get(&d, GLOBAL, "user_facts").unwrap().content, "cat\ncat");
    }

    #[test]
    fn replace_refuses_an_edit_that_would_overflow() {
        let d = db();
        let cap = spec("persona").unwrap().cap;
        append(&d, GLOBAL, "persona", "short").unwrap();
        let err = replace(&d, GLOBAL, "persona", "short", &"x".repeat(cap + 1)).unwrap_err();
        assert!(err.contains("over its limit"), "{}", err);
    }

    #[test]
    fn a_replace_by_the_model_can_be_undone() {
        let d = db();
        append(&d, "p", "task_state", "Step 1 done.").unwrap();
        replace(&d, "p", "task_state", "Step 1 done.", "").unwrap();
        assert_eq!(get(&d, "p", "task_state").unwrap().content, "");
        assert_eq!(history_count(&d, "p", "task_state"), 1);

        let back = undo(&d, "p", "task_state").unwrap();
        assert_eq!(back.content, "Step 1 done.");
        assert_eq!(history_count(&d, "p", "task_state"), 0);
        assert!(undo(&d, "p", "task_state").is_err(), "nothing left to undo");
    }

    #[test]
    fn user_facts_history_is_global_too() {
        let d = db();
        append(&d, "p1", "user_facts", "Old fact.").unwrap();
        replace(&d, "p1", "user_facts", "Old", "New").unwrap();
        // Undone from a different project: it is the same block.
        assert_eq!(undo(&d, "p2", "user_facts").unwrap().content, "Old fact.");
    }

    #[test]
    fn a_compaction_must_really_be_shorter() {
        let before = "a".repeat(2000);
        assert!(check_compaction(&before, "short", 1200).is_ok());
        assert!(check_compaction(&before, "", 1200).is_err(), "empty is refused");
        assert!(check_compaction(&before, &"b".repeat(1500), 1200).is_err(), "over target");
        assert!(check_compaction("tiny", "tiny!", 1200).is_err(), "not shorter");
        assert_eq!(compaction_target(2500), 1500);
    }

    #[test]
    fn render_leaves_out_empty_blocks() {
        let d = db();
        assert!(render(&load(&d, GLOBAL).unwrap()).is_none());

        append(&d, GLOBAL, "user_facts", "Prefers plain words.").unwrap();
        let text = render(&load(&d, GLOBAL).unwrap()).unwrap();
        assert!(text.contains("## user_facts"));
        assert!(text.contains("Prefers plain words."));
        assert!(!text.contains("## persona"), "an empty block costs tokens for nothing");
    }

    #[test]
    fn the_caps_are_a_small_fixed_share_of_the_window() {
        // Memory must have a known, permanent price. At the measured 3.22
        // characters per token this is about 1860 tokens of a 32768 window.
        let total: usize = BLOCKS.iter().map(|b| b.cap).sum();
        let tokens = total as f64 / crate::core::CHARS_PER_TOKEN;
        assert!(tokens < 32768.0 * 0.10, "memory would take {:.0} tokens", tokens);
    }
}
