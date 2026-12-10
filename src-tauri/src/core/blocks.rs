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
//! - writing past the cap is **refused**, not silently truncated.
//!
//! On that last point this deliberately departs from D3, which said the small
//! model should compact a block that overflows. See `append` for why.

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

pub fn spec(label: &str) -> Option<&'static BlockSpec> {
    BLOCKS.iter().find(|b| b.label == label)
}

pub fn labels() -> Vec<&'static str> {
    BLOCKS.iter().map(|b| b.label).collect()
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
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, scope, label, content, char_cap, updated_at
             FROM memory_blocks WHERE scope = ?1",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![scope], |row| {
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
    let now = chrono::Utc::now().to_rfc3339();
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
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE memory_blocks SET content = ?1, updated_at = ?2 WHERE scope = ?3 AND label = ?4",
        params![content, chrono::Utc::now().to_rfc3339(), scope, label],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Add a line to a block.
///
/// If it would not fit, this **refuses** and says how much room there is.
///
/// D3 proposed compacting the block with the small model instead. That is not
/// done here, on purpose. Compaction means handing a 9B model the user's
/// durable facts and asking it to decide which ones to throw away, with no
/// check on the result and no way to get them back. The Phase 0 gate measured
/// exactly this class of judgement and found it worthless: LLM self-assessment
/// added nothing, while a mechanical check plus a clear error was what let the
/// model correct itself. A refusal is mechanical, reversible, and tells the
/// agent precisely what to do next, which is to use `memory_replace` to make
/// room.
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
    fn scopes_are_separate() {
        let d = db();
        append(&d, GLOBAL, "user_facts", "Global fact.").unwrap();
        append(&d, "project-1", "user_facts", "Project fact.").unwrap();

        assert_eq!(get(&d, GLOBAL, "user_facts").unwrap().content, "Global fact.");
        assert_eq!(
            get(&d, "project-1", "user_facts").unwrap().content,
            "Project fact."
        );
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
