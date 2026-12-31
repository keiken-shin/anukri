//! The agent harness.
//!
//! How the parts fit together: `docs/how-it-works.md`.
//!
//! A first test (`docs/model-tests.md`) measured what actually makes a local model
//! reliable, and the answer was narrower than the plan assumed:
//! schema-constrained output plus a checked retry gave **zero** correctness
//! lift (0.67 against 0.67), while adding one read-only `list_dir` tool took
//! the hard task from 0 out of 5 to 5 out of 5.
//!
//! So this module is built tools-first. Everything here exists to let a
//! mediocre local model look something up instead of guessing.
//!
//! Layout note: the plan called the loop file `loop.rs`. `loop` is a Rust
//! keyword, so it is `run.rs` here, named after the thing it runs.

pub mod approval;
pub mod blocks;
pub mod calibration;
pub mod canvas;
pub mod checks;
pub mod cite;
pub mod clear;
pub mod context;
pub mod diagram;
pub mod dictate;
pub mod docs;
pub mod docx;
pub mod drafts;
pub mod engine;
pub mod events;
pub mod exec;
pub mod fetch;
pub mod graph;
pub mod jobs;
pub mod learn;
pub mod ledger;
pub mod map;
pub mod models;
pub mod looks;
pub mod naming;
pub mod open;
pub mod permission;
pub mod proofread;
pub mod provider;
pub mod recap;
pub mod room;
pub mod run;
pub mod sound;
pub mod start;
pub mod stuck;
pub mod tasks;
pub mod tools;
pub mod voice;
pub mod window;
pub mod work;
pub mod worktree;

/// Characters per token, measured in the Phase 0 gate on `qwen3.8:27b` at both
/// 8192 and 32768 tokens. The app's old guess of 4 under-counts by about 24%,
/// which is the dangerous direction: a budget built on it overflows.
///
/// This is only the starting point. `calibration` corrects it per model from
/// the `prompt_eval_count` every reply carries.
///
/// See `docs/model-tests.md`.
pub const CHARS_PER_TOKEN: f64 = 3.22;

/// Characters per token for the tool definitions, measured on `qwen3.8:27b`
/// on 2026-12-10: 1596 characters of JSON added 630 prompt tokens, including
/// the instructions the chat template wraps around them.
///
/// JSON is far denser in tokens than prose (3.71) or code (3.86), so tools get
/// their own ratio. Folding them into the text ratio dragged it down after
/// every tool-using call.
pub const TOOL_CHARS_PER_TOKEN: f64 = 2.53;

/// Turn a token budget into a character budget using the measured ratio.
pub fn chars_for_tokens(tokens: usize) -> usize {
    (tokens as f64 * CHARS_PER_TOKEN) as usize
}

/// The time now, as stored in every `created_at` and `updated_at`:
/// "2026-12-17T11:00:00.123456789+00:00". The same text `chrono` wrote, so
/// old and new rows sort together. Written here because the only thing the
/// app needed `chrono` for was this, and `chrono` is now unmaintained
/// (RUSTSEC-2026-0543).
pub fn now_rfc3339() -> String {
    let (date, nanos) = utc_now();
    format!("{}.{:09}+00:00", date, nanos)
}

/// The time now to the second, with a Z: "2026-12-17T11:00:00Z".
pub fn now_utc_seconds() -> String {
    format!("{}Z", utc_now().0)
}

fn utc_now() -> (String, u32) {
    let d = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    (utc_date_time(d.as_secs() as i64), d.subsec_nanos())
}

/// Seconds since 1970 as "YYYY-MM-DDTHH:MM:SS" in UTC, by Howard Hinnant's
/// days-to-civil algorithm.
fn utc_date_time(secs: i64) -> String {
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}",
        year, month, day, rem / 3600, rem % 3600 / 60, rem % 60
    )
}

#[cfg(test)]
mod time_tests {
    use super::*;

    #[test]
    fn dates_match_known_points() {
        assert_eq!(utc_date_time(0), "1970-01-01T00:00:00");
        assert_eq!(utc_date_time(951_782_400), "2000-02-29T00:00:00");
        assert_eq!(utc_date_time(1_796_921_241), "2026-12-10T16:47:21");
        assert_eq!(utc_date_time(4_107_542_399), "2100-02-28T23:59:59");
        assert_eq!(utc_date_time(-1), "1969-12-31T23:59:59");
    }

    #[test]
    fn now_has_the_stored_shape() {
        let s = now_rfc3339();
        assert_eq!(s.len(), "2026-12-17T11:00:00.123456789+00:00".len(), "{s}");
        assert!(s.ends_with("+00:00") && now_utc_seconds().ends_with('Z'));
    }
}
