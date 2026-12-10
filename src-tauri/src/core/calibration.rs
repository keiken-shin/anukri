//! How many characters fit in a token, measured rather than guessed.
//!
//! Decision D2. Counting tokens properly means running the model's own
//! tokenizer, which the app does not have and should not ship. But every
//! Ollama reply carries `prompt_eval_count`: the exact number of tokens the
//! model read. The app knows exactly how many characters it sent. One divides
//! into the other, and the estimate corrects itself a little after every call.
//!
//! The starting point is 3.22, measured on qwen3.8:27b during the Phase 0
//! gate. The app's old guess was 4, which under-counts tokens by about 24%,
//! always in the direction that overflows the window.

use crate::core::CHARS_PER_TOKEN;
use crate::db::Database;
use rusqlite::params;

/// Never trust a single measurement this far.
///
/// A ratio outside this range means something other than plain text was
/// counted, most often an image attachment, which costs hundreds of tokens
/// and almost no characters. Letting that through would shrink every later
/// prompt for no reason.
const MIN_RATIO: f64 = 1.5;
const MAX_RATIO: f64 = 8.0;

/// How quickly the stored ratio follows a new sample, between 0 and 1.
///
/// Low on purpose. The ratio is a property of the tokenizer and barely moves,
/// so one odd prompt should nudge it, not redefine it.
const WEIGHT: f64 = 0.2;

/// The best current estimate for a model.
pub fn chars_per_token(db: &Database, model_id: &str) -> f64 {
    let Ok(conn) = db.conn.lock() else {
        return CHARS_PER_TOKEN;
    };
    conn.query_row(
        "SELECT chars_per_token FROM model_calibration WHERE model_id = ?1",
        params![model_id],
        |row| row.get::<_, f64>(0),
    )
    .ok()
    .filter(|r| (MIN_RATIO..=MAX_RATIO).contains(r))
    .unwrap_or(CHARS_PER_TOKEN)
}

/// The tokens a prompt spent on text, once the tool definitions are taken out.
///
/// The ratio stored here is for text. Tool JSON costs far more tokens per
/// character, so a sample that includes it would pull the text ratio down
/// after every tool-using call. That happened on the first real run: 3.22 fell
/// to 2.92 while plain text was really reading at about 3.7.
pub fn text_tokens(prompt_tokens: usize, tool_chars: usize) -> usize {
    let tools = (tool_chars as f64 / crate::core::TOOL_CHARS_PER_TOKEN).round() as usize;
    prompt_tokens.saturating_sub(tools)
}

/// Fold one real measurement into the stored estimate.
///
/// `prompt_chars` is what was sent, `prompt_tokens` is what the model says it
/// read. Returns the new estimate, or `None` if the sample was not usable.
pub fn record(
    db: &Database,
    model_id: &str,
    prompt_chars: usize,
    prompt_tokens: usize,
) -> Option<f64> {
    if prompt_tokens == 0 || prompt_chars == 0 {
        return None;
    }
    let sample = prompt_chars as f64 / prompt_tokens as f64;
    if !(MIN_RATIO..=MAX_RATIO).contains(&sample) {
        return None;
    }
    // A short prompt is mostly chat scaffolding, so its ratio says little
    // about the text this app actually sends.
    if prompt_tokens < 50 {
        return None;
    }

    let current = chars_per_token(db, model_id);
    let updated = current * (1.0 - WEIGHT) + sample * WEIGHT;

    let conn = db.conn.lock().ok()?;
    conn.execute(
        "INSERT INTO model_calibration (model_id, chars_per_token, samples, updated_at)
         VALUES (?1, ?2, 1, ?3)
         ON CONFLICT(model_id) DO UPDATE SET
           chars_per_token = ?2,
           samples = samples + 1,
           updated_at = ?3",
        params![model_id, updated, chrono::Utc::now().to_rfc3339()],
    )
    .ok()?;

    Some(updated)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Database {
        Database::new(":memory:").unwrap()
    }

    #[test]
    fn an_unknown_model_starts_at_the_measured_ratio() {
        assert_eq!(chars_per_token(&db(), "brand-new"), CHARS_PER_TOKEN);
    }

    #[test]
    fn a_real_sample_moves_the_estimate_towards_itself() {
        let d = db();
        // 10000 characters read as 2500 tokens is a ratio of 4.0.
        let after = record(&d, "m", 10_000, 2_500).unwrap();
        assert!(after > CHARS_PER_TOKEN, "should have moved up from 3.22");
        assert!(after < 4.0, "and not jumped all the way to one sample");
        assert_eq!(chars_per_token(&d, "m"), after);
    }

    #[test]
    fn repeated_samples_converge_on_the_truth() {
        let d = db();
        for _ in 0..40 {
            record(&d, "m", 10_000, 2_500);
        }
        assert!((chars_per_token(&d, "m") - 4.0).abs() < 0.01);
    }

    #[test]
    fn an_impossible_ratio_is_ignored() {
        let d = db();
        // What an image attachment looks like: many tokens, few characters.
        assert!(record(&d, "m", 100, 5_000).is_none());
        // And the reverse.
        assert!(record(&d, "m", 1_000_000, 100).is_none());
        assert_eq!(chars_per_token(&d, "m"), CHARS_PER_TOKEN);
    }

    #[test]
    fn a_tiny_prompt_is_not_a_sample() {
        let d = db();
        assert!(record(&d, "m", 90, 30).is_none());
    }

    #[test]
    fn nothing_is_recorded_from_nothing() {
        let d = db();
        assert!(record(&d, "m", 0, 0).is_none());
        assert!(record(&d, "m", 500, 0).is_none());
    }

    #[test]
    fn models_are_calibrated_separately() {
        let d = db();
        for _ in 0..40 {
            record(&d, "wordy", 10_000, 2_500);
        }
        assert!((chars_per_token(&d, "wordy") - 4.0).abs() < 0.01);
        assert_eq!(chars_per_token(&d, "other"), CHARS_PER_TOKEN);
    }

    #[test]
    fn tool_definitions_are_taken_out_of_a_sample() {
        // 1265 characters of tool JSON is 500 tokens at the tools' ratio.
        assert_eq!(text_tokens(1500, 1265), 1000);
        assert_eq!(text_tokens(100, 0), 100);
        assert_eq!(text_tokens(10, 100_000), 0, "never below zero");

        // So a tool-using call no longer drags the text ratio down. Without
        // the subtraction this sample would read as 2.4, not 3.6.
        let d = db();
        for _ in 0..40 {
            record(&d, "m", 3600, text_tokens(1500, 1265));
        }
        assert!((chars_per_token(&d, "m") - 3.6).abs() < 0.01);
    }

    #[test]
    fn samples_are_counted() {
        let d = db();
        record(&d, "m", 10_000, 2_500);
        record(&d, "m", 10_000, 2_500);
        let conn = d.conn.lock().unwrap();
        let n: i64 = conn
            .query_row("SELECT samples FROM model_calibration WHERE model_id = 'm'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 2);
    }
}
