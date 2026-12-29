//! "Check a text" (T11.14): a text from anywhere, held against the files of a
//! workspace.
//!
//! Each sentence is searched for, and gets the number of the passage that is
//! about the same thing. The result is a draft, so its marks open their page
//! and it can be saved. What does not match is found by `core::cite`, as in an
//! answer. No chat model is asked, only the one that searches.

use super::{cite, docs, drafts};
use crate::db::Database;
use tauri::State;

/// About fifteen pages. Each sentence is one search.
const MAX_CHARS: usize = 40_000;
/// Passages for each sentence.
const PASSAGES: usize = 4;

#[tauri::command]
pub async fn check_text(text: String, project_id: String, db: State<'_, Database>) -> Result<drafts::Draft, String> {
    if text.chars().count() > MAX_CHARS {
        return Err(format!("This text is longer than {} characters. Check it in parts.", MAX_CHARS));
    }
    let text = text.replace("\r\n", "\n");
    let statements = cite::statements(&text);
    if statements.is_empty() {
        return Err("There is no sentence in this text to check.".into());
    }
    let mut hits = docs::retrieve_all(&db, &project_id, &statements, PASSAGES).await?;
    let named = cite::name_closest(text.trim(), &mut hits);
    let sources = serde_json::to_string(&hits).map_err(|e| e.to_string())?;
    drafts::create_in(
        &db,
        &project_id,
        &title_of(&text),
        drafts::NewVersion { content: &named, change: "Checked against the files", made_by: "you", session_id: None, message_id: None, sources: Some(&sources) },
    )
}

/// The first line that has words, not too long.
fn title_of(text: &str) -> String {
    let line = text.lines().map(|l| l.trim_matches(|c: char| !c.is_alphanumeric() && c != ')')).find(|l| !l.is_empty()).unwrap_or("Checked text");
    if line.chars().count() <= 60 {
        return line.to_string();
    }
    let short: String = line.chars().take(60).collect();
    format!("{}...", short.rsplit_once(' ').map_or(short.as_str(), |(s, _)| s))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_title_is_the_first_line() {
        assert_eq!(title_of("\n## My letter\n\nText."), "My letter");
        assert_eq!(title_of("The tenant pays a deposit of 1,640 euros before the first day of the contract."), "The tenant pays a deposit of 1,640 euros before the first...");
    }
}
