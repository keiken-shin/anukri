//! What a run tells the rest of the app while it is happening.
//!
//! The loop runs in Rust and the UI is a webview, so progress has to travel as
//! events. Every event carries its `run_id`, because more than one run can be
//! in flight and the webview may be showing a different session than the one
//! that is working.
//!
//! One event is deliberately not stored: `Token`. A single run emits thousands
//! of those, and the finished text is already saved in `messages`. Everything
//! structural is stored, so a run can be explained after the fact.

use serde::Serialize;
use tauri::{AppHandle, Emitter};

/// The single Tauri event channel the webview listens on.
pub const CHANNEL: &str = "run://event";

#[derive(Serialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RunEvent {
    RunStarted {
        run_id: String,
        session_id: String,
        model_id: String,
        step_cap: usize,
        /// Which tools this run can actually use, after the workspace check.
        tools: Vec<String>,
    },
    /// The prompt has been assembled: what went in, what was left out, and
    /// how much of the window is still free.
    ContextReady {
        run_id: String,
        report: crate::core::context::ContextReport,
    },
    /// A model call or a tool call has begun.
    StepStarted {
        run_id: String,
        idx: usize,
        /// "model", "tool", "recap" or "notes". Named `step_kind` and not `kind` because `kind`
        /// is already the tag that says which event this is.
        step_kind: String,
        tool_name: Option<String>,
    },
    /// Streamed output. High frequency, never stored.
    Token {
        run_id: String,
        text: String,
    },
    ToolCall {
        run_id: String,
        idx: usize,
        tool_name: String,
        arguments: String,
    },
    ToolResult {
        run_id: String,
        idx: usize,
        tool_name: String,
        ok: bool,
        /// Trimmed for the UI. The full result goes to the model and into the
        /// `messages` table.
        preview: String,
    },
    /// The run has stopped and is waiting for the person to allow or refuse
    /// one tool call. The run makes no progress at all until an answer
    /// arrives through `answer_permission`, or the run is cancelled.
    PermissionRequested {
        run_id: String,
        idx: usize,
        /// Answer with this id. One id, one answer.
        request_id: String,
        tool_name: String,
        /// One line in plain words, e.g. "Run cargo test".
        summary: String,
        /// Exactly what will happen on yes: the command as it will be
        /// spawned, or the text that will be replaced.
        detail: String,
        /// A yes also counts for the next commands of this kind in the chat.
        once: bool,
    },
    /// The question has gone away, because it was answered or because the run
    /// stopped. `allowed` is false in every case except a clear yes.
    PermissionResolved {
        run_id: String,
        idx: usize,
        request_id: String,
        allowed: bool,
    },
    /// A row was written to `messages`, so the UI can refetch just that one.
    MessageSaved {
        run_id: String,
        message_id: String,
        role: String,
    },
    StepFinished {
        run_id: String,
        idx: usize,
        /// "ok", "error" or "cancelled"
        status: String,
        detail: Option<String>,
        prompt_tokens: Option<u64>,
        eval_tokens: Option<u64>,
        done_reason: Option<String>,
    },
    RunFinished {
        run_id: String,
        /// "done", "cancelled", "failed", "capped" or "stuck". A run that was open
        /// when the app stopped gets "closed" at the next start.
        status: String,
        steps_used: usize,
        error: Option<String>,
    },
    /// The app kept something from this chat by itself, after the answer.
    Learned {
        run_id: String,
        session_id: String,
        notes: Vec<crate::core::learn::Note>,
        /// How many ideas and links are new in the graph.
        ideas: usize,
        links: usize,
    },
    /// Older pages gave way to work notes.
    Noted {
        run_id: String,
        session_id: String,
        count: usize,
    },
    /// A chat got a name that says what it is about.
    Named {
        run_id: String,
        session_id: String,
        title: String,
    },
}

impl RunEvent {
    /// The `kind` tag, used as the stored event type.
    pub fn kind(&self) -> &'static str {
        match self {
            RunEvent::RunStarted { .. } => "run_started",
            RunEvent::ContextReady { .. } => "context_ready",
            RunEvent::StepStarted { .. } => "step_started",
            RunEvent::Token { .. } => "token",
            RunEvent::ToolCall { .. } => "tool_call",
            RunEvent::ToolResult { .. } => "tool_result",
            RunEvent::PermissionRequested { .. } => "permission_requested",
            RunEvent::PermissionResolved { .. } => "permission_resolved",
            RunEvent::MessageSaved { .. } => "message_saved",
            RunEvent::StepFinished { .. } => "step_finished",
            RunEvent::RunFinished { .. } => "run_finished",
            RunEvent::Learned { .. } => "learned",
            RunEvent::Noted { .. } => "noted",
            RunEvent::Named { .. } => "named",
        }
    }

    /// Whether this event is worth a database row.
    pub fn is_durable(&self) -> bool {
        !matches!(self, RunEvent::Token { .. })
    }

    pub fn run_id(&self) -> &str {
        match self {
            RunEvent::RunStarted { run_id, .. }
            | RunEvent::ContextReady { run_id, .. }
            | RunEvent::StepStarted { run_id, .. }
            | RunEvent::Token { run_id, .. }
            | RunEvent::ToolCall { run_id, .. }
            | RunEvent::ToolResult { run_id, .. }
            | RunEvent::PermissionRequested { run_id, .. }
            | RunEvent::PermissionResolved { run_id, .. }
            | RunEvent::MessageSaved { run_id, .. }
            | RunEvent::StepFinished { run_id, .. }
            | RunEvent::RunFinished { run_id, .. }
            | RunEvent::Learned { run_id, .. }
            | RunEvent::Noted { run_id, .. }
            | RunEvent::Named { run_id, .. } => run_id,
        }
    }
}

/// Send an event to the webview.
///
/// A failure here is logged and swallowed on purpose. If the window has gone
/// away, the run should keep going and keep writing to the database: that is
/// the whole point of moving the loop out of React.
pub fn emit(app: &AppHandle, event: &RunEvent) {
    if let Err(e) = app.emit(CHANNEL, event) {
        eprintln!("[run] could not emit {}: {}", event.kind(), e);
    }
}

/// Shorten a tool result for the UI without touching what the model sees.
pub fn preview(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    let mut s: String = text.chars().take(limit).collect();
    s.push('…');
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_the_only_event_not_stored() {
        let token = RunEvent::Token {
            run_id: "r".into(),
            text: "hi".into(),
        };
        assert!(!token.is_durable());

        let finished = RunEvent::RunFinished {
            run_id: "r".into(),
            status: "done".into(),
            steps_used: 3,
            error: None,
        };
        assert!(finished.is_durable());
        assert_eq!(finished.kind(), "run_finished");
        assert_eq!(finished.run_id(), "r");
    }

    #[test]
    fn events_serialise_with_their_kind_as_a_tag() {
        let e = RunEvent::ToolCall {
            run_id: "r1".into(),
            idx: 2,
            tool_name: "list_dir".into(),
            arguments: "{\"path\":\".\"}".into(),
        };
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["kind"], "tool_call");
        assert_eq!(v["tool_name"], "list_dir");
        assert_eq!(v["idx"], 2);
    }

    #[test]
    fn preview_trims_only_when_it_must() {
        assert_eq!(preview("short", 10), "short");
        assert_eq!(preview("abcdefghij", 10), "abcdefghij");
        assert_eq!(preview("abcdefghijk", 10), "abcdefghij…");
        // Counts characters, not bytes, so multi-byte text is not cut in half.
        assert_eq!(preview("ααααα", 3), "ααα…");
    }
}
