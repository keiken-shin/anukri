//! Stopping a run to ask the person a question, and carrying their answer back.
//!
//! When `core::permission` says `Ask`, the run has to stop in the middle of a
//! step, put a question on screen, and wait. The waiting is the whole point:
//! an "approval" that the run does not actually wait for is theatre.
//!
//! How it works: the loop opens a request, gets a receiver back, and awaits
//! it. The window answers through a command, which sends down the channel. If
//! the run is cancelled, or the app shuts down, the sender is dropped, the
//! receiver errors, and the loop reads that as **no**. Every way this can go
//! wrong ends in the change not happening, which is the only safe direction
//! for a default to point.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tokio::sync::oneshot;

use crate::core::permission::{self, Decision};

/// What the person is being asked about.
#[derive(Debug, Clone)]
pub struct Request {
    /// The tool that wants to act, e.g. `run_command`.
    pub tool_name: String,
    /// One line, in plain words: "Run cargo test", "Change src/main.rs".
    pub summary: String,
    /// The exact thing that will happen if they say yes: the command as it
    /// will be spawned, or the file that will be written.
    pub detail: String,
    /// A yes also counts for the next commands of this kind in the chat.
    pub once: bool,
}

/// One question, as the desk holds it.
struct Open {
    run_id: String,
    idx: usize,
    request: Request,
    answer: oneshot::Sender<bool>,
}

/// A question the window needs to put back on screen.
#[derive(Debug, Clone, serde::Serialize)]
pub struct PendingView {
    pub run_id: String,
    pub idx: usize,
    pub request_id: String,
    pub tool_name: String,
    pub summary: String,
    pub detail: String,
    pub once: bool,
}

/// The questions currently waiting for an answer.
#[derive(Default)]
pub struct ApprovalDesk {
    waiting: Mutex<HashMap<String, Open>>,
    /// The chats that may run the code of their folder, each with that folder:
    /// a yes for one folder is not a yes for the next one. Not kept when the
    /// app closes.
    trusted: Mutex<HashSet<(String, PathBuf)>>,
}

impl ApprovalDesk {
    /// The person said that this chat may run the code of this folder.
    pub fn trust(&self, session_id: &str, folder: &Path) {
        if let Ok(mut set) = self.trusted.lock() {
            set.insert((session_id.to_string(), folder.to_path_buf()));
        }
    }

    /// What is left to ask, once an earlier yes in this chat is counted. Not
    /// knowing the folder is the same as not trusting it.
    pub fn after_trust(&self, decision: Decision, session_id: &str, folder: Option<&Path>) -> Decision {
        let trusted = folder.is_some_and(|f| {
            self.trusted.lock().is_ok_and(|set| set.contains(&(session_id.to_string(), f.to_path_buf())))
        });
        if decision == Decision::AskOnce && trusted { Decision::Allow } else { decision }
    }

    /// Put a question up and get the channel its answer will arrive on.
    ///
    /// The question itself is kept, not just the channel, so that a window
    /// which reloaded can ask what it missed. Without that, reloading while a
    /// run is parked leaves the run waiting for an answer that no longer has
    /// a button to come from, and the only way out is to cancel the run.
    pub fn open(
        &self,
        run_id: &str,
        idx: usize,
        request: Request,
    ) -> (String, oneshot::Receiver<bool>) {
        let id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        if let Ok(mut map) = self.waiting.lock() {
            map.insert(
                id.clone(),
                Open {
                    run_id: run_id.to_string(),
                    idx,
                    request,
                    answer: tx,
                },
            );
        }
        (id, rx)
    }

    /// Every question still waiting, for a window that has just opened.
    pub fn pending(&self) -> Vec<PendingView> {
        self.waiting
            .lock()
            .map(|map| {
                map.iter()
                    .map(|(id, o)| PendingView {
                        run_id: o.run_id.clone(),
                        idx: o.idx,
                        request_id: id.clone(),
                        tool_name: o.request.tool_name.clone(),
                        summary: o.request.summary.clone(),
                        detail: o.request.detail.clone(),
                        once: o.request.once,
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Answer one question. Returns false if it was already answered, or
    /// belonged to a run that has since stopped.
    pub fn answer(&self, request_id: &str, allow: bool) -> bool {
        let taken = self
            .waiting
            .lock()
            .ok()
            .and_then(|mut map| map.remove(request_id));
        match taken {
            Some(o) => o.answer.send(allow).is_ok(),
            None => false,
        }
    }

    /// Drop every question belonging to a run, which the loop reads as no.
    /// Called when a run is cancelled, so a cancelled run never sits waiting
    /// on a prompt nobody is going to answer.
    pub fn close_run(&self, run_id: &str) {
        if let Ok(mut map) = self.waiting.lock() {
            map.retain(|_, o| o.run_id != run_id);
        }
    }

    /// How many questions are open. Only the tests ask: nothing in the app
    /// needs a count, and a count the window trusted could go stale between
    /// reading it and acting on it.
    #[cfg(test)]
    pub fn open_count(&self) -> usize {
        self.waiting.lock().map(|m| m.len()).unwrap_or(0)
    }
}

/// Put a tool call into words a person can judge without reading JSON.
pub fn describe(tool_name: &str, args: &serde_json::Value) -> Request {
    let s = |k: &str| args.get(k).and_then(|v| v.as_str()).unwrap_or("");

    let (summary, detail) = match tool_name {
        "run_command" => {
            // Shown from the parsed parts, so what is on screen is exactly
            // what will be spawned, not the model's own string.
            let raw = s("command");
            match crate::core::permission::parse_command(raw) {
                Ok(c) => (format!("Run {}", c.program), c.display()),
                Err(_) => ("Run a command".to_string(), raw.to_string()),
            }
        }
        "edit_file" => (
            format!("Change {}", s("path")),
            format!(
                "Replace this text:\n{}\n\nwith this:\n{}",
                s("old_text"),
                s("new_text")
            ),
        ),
        "write_file" => {
            let content = s("content");
            (
                format!("Write {}", s("path")),
                format!("{} characters", content.chars().count()),
            )
        }
        other => (format!("Use {}", other), args.to_string()),
    };

    Request {
        tool_name: tool_name.to_string(),
        summary,
        detail,
        once: permission::judge_tool(tool_name, args) == Decision::AskOnce,
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_yes_to_the_code_of_a_folder_counts_for_this_chat_and_this_folder_only() {
        let desk = ApprovalDesk::default();
        let (mine, other) = (Path::new("C:/mine"), Path::new("C:/other"));
        let left = |chat: &str, folder| desk.after_trust(Decision::AskOnce, chat, folder);
        assert_eq!(left("chat", Some(mine)), Decision::AskOnce, "asked before any yes");

        desk.trust("chat", mine);
        assert_eq!(left("chat", Some(mine)), Decision::Allow);
        assert_eq!(left("chat", Some(other)), Decision::AskOnce);
        assert_eq!(left("another chat", Some(mine)), Decision::AskOnce);
        assert_eq!(left("chat", None), Decision::AskOnce);
        // It opens nothing else.
        assert_eq!(desk.after_trust(Decision::Ask, "chat", Some(mine)), Decision::Ask);
        let never = Decision::refuse("no");
        assert_eq!(desk.after_trust(never.clone(), "chat", Some(mine)), never);
    }

    #[test]
    fn the_question_says_if_one_yes_is_enough() {
        assert!(describe("run_command", &json!({"command": "cargo test"})).once);
        assert!(!describe("run_command", &json!({"command": "git push"})).once);
        assert!(!describe("write_file", &json!({"path": "a", "content": "b"})).once);
    }

    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn an_answer_reaches_the_waiting_run() {
        let desk = ApprovalDesk::default();
        let (id, rx) = desk.open("run-1", 1, describe("run_command", &json!({"command": "cargo test"})));
        assert_eq!(desk.open_count(), 1);

        assert!(desk.answer(&id, true));
        assert!(rx.await.unwrap());
        assert_eq!(desk.open_count(), 0, "the question was left up");
    }

    #[tokio::test]
    async fn a_refusal_reaches_the_waiting_run() {
        let desk = ApprovalDesk::default();
        let (id, rx) = desk.open("run-1", 1, describe("run_command", &json!({"command": "cargo test"})));
        desk.answer(&id, false);
        assert!(!rx.await.unwrap());
    }

    #[tokio::test]
    async fn cancelling_the_run_counts_as_no() {
        // The dangerous failure would be a cancelled run whose pending edit
        // goes ahead anyway, or a loop that hangs forever on a prompt that
        // has left the screen.
        let desk = ApprovalDesk::default();
        let (_id, rx) = desk.open("run-1", 1, describe("run_command", &json!({"command": "cargo test"})));
        desk.close_run("run-1");
        assert!(rx.await.is_err(), "the channel should have been dropped");
        assert_eq!(desk.open_count(), 0);
    }

    #[tokio::test]
    async fn closing_one_run_leaves_another_alone() {
        let desk = ApprovalDesk::default();
        let (id_a, rx_a) = desk.open("run-a", 1, describe("run_command", &json!({"command": "cargo test"})));
        let (_id_b, rx_b) = desk.open("run-b", 1, describe("run_command", &json!({"command": "cargo test"})));

        desk.close_run("run-b");
        assert_eq!(desk.open_count(), 1);

        assert!(desk.answer(&id_a, true));
        assert!(rx_a.await.unwrap());
        assert!(rx_b.await.is_err());
    }

    #[test]
    fn answering_twice_is_not_an_error_the_second_time() {
        let desk = ApprovalDesk::default();
        let (id, _rx) = desk.open("run-1", 1, describe("run_command", &json!({"command": "cargo test"})));
        assert!(desk.answer(&id, true));
        assert!(!desk.answer(&id, true), "answered a question twice");
    }

    #[tokio::test]
    async fn a_reloaded_window_can_find_the_question_again() {
        // Without this, reloading while a run is parked leaves the run
        // waiting on an answer that has no button left to come from, and the
        // only way out is to cancel the run.
        let desk = ApprovalDesk::default();
        let (id, rx) = desk.open(
            "run-7",
            3,
            describe("run_command", &json!({"command": "cargo test"})),
        );

        let found = desk.pending();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].request_id, id);
        assert_eq!(found[0].run_id, "run-7");
        assert_eq!(found[0].idx, 3);
        assert_eq!(found[0].summary, "Run cargo");
        assert_eq!(found[0].detail, "cargo test");

        // And answering it from the restored prompt still reaches the run.
        assert!(desk.answer(&found[0].request_id, true));
        assert!(rx.await.unwrap());
        assert!(desk.pending().is_empty());
    }

    #[test]
    fn an_unknown_request_id_is_refused_quietly() {
        let desk = ApprovalDesk::default();
        assert!(!desk.answer("not-a-real-request", true));
    }

    #[test]
    fn a_command_is_described_by_what_will_actually_run() {
        let r = describe("run_command", &json!({"command": "cargo   test  --quiet"}));
        assert_eq!(r.summary, "Run cargo");
        assert_eq!(r.detail, "cargo test --quiet");
    }

    #[test]
    fn an_edit_is_described_by_its_file_and_both_texts() {
        let r = describe(
            "edit_file",
            &json!({"path": "src/main.rs", "old_text": "old", "new_text": "new"}),
        );
        assert_eq!(r.summary, "Change src/main.rs");
        assert!(r.detail.contains("old"));
        assert!(r.detail.contains("new"));
    }

    #[test]
    fn a_write_is_described_by_its_size_not_its_whole_body() {
        let r = describe("write_file", &json!({"path": "a.txt", "content": "12345"}));
        assert_eq!(r.summary, "Write a.txt");
        assert_eq!(r.detail, "5 characters");
    }
}
