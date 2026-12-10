//! The agent harness.
//!
//! Phase 1 of `docs/specs/2026-11-23-local-harness-restructure.md`.
//!
//! The Phase 0 reality gate measured what actually makes a local model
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

pub mod blocks;
pub mod calibration;
pub mod context;
pub mod docs;
pub mod docx;
pub mod events;
pub mod ledger;
pub mod ollama;
pub mod run;
pub mod tools;

/// Characters per token, measured in the Phase 0 gate on `qwen3.8:27b` at both
/// 8192 and 32768 tokens. The app's old guess of 4 under-counts by about 24%,
/// which is the dangerous direction: a budget built on it overflows.
///
/// This is only the starting point. `calibration` corrects it per model from
/// the `prompt_eval_count` every reply carries.
///
/// See `docs/gate/2026-11-23-gate-results.md`.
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
