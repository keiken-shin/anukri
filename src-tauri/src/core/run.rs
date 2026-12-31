//! The agent loop.
//!
//! This replaces `runStreamLoop`, which lived as a recursive closure inside
//! `src/pages/ChatPage.tsx`. Three things were wrong with it, and all three are
//! fixed here:
//!
//! 1. **It had no step cap.** A model that kept asking for tools looped until
//!    the user noticed. There is now a cap, it is stored on the run, and
//!    hitting it is a recorded outcome rather than a hang.
//! 2. **It died with the page.** Navigating away killed the run mid-tool-call.
//!    The loop now runs as a background task and writes to the database, so the
//!    webview is a viewer and not the engine.
//! 3. **Cancelling threw the work away.** Stopping wrote the string
//!    "Error: Request cancelled" over the output. Cancelling now saves whatever
//!    had already been generated and marks the run cancelled.
//!
//! The Phase 0 gate also forced one rule that is easy to get wrong: a thinking
//! model returns its reasoning in a separate field and shares one output budget
//! with the answer, so `done_reason: "length"` can look exactly like a normal
//! empty reply. Here it is always a failure, never an answer.
//!
//! It goes on until the work is done (T11.31). When the conversation gets too
//! long for the model, older steps give way to work notes (`room.rs`), and a
//! model that goes round in circles is stopped by `stuck.rs`, not by a count.

use crate::core::events::{self, RunEvent};
use crate::core::{calibration, context};
use crate::core::ledger;
pub use crate::core::provider::ChatMessage;
use crate::core::provider::{Ask, Piece, Server};
use crate::core::{approval, permission, work, worktree};
use crate::core::tools::{self, ToolContext};
use crate::db::Database;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, State};

/// How many model calls plus tool calls one run may make before it is stopped.
///
/// This is for a fault that nobody thought of, and not a budget: it was 32,
/// and stopped every question about a long document (T11.31). A question about
/// 240 pages took 87 steps, and a small model that reads page by page needs two
/// for each. What ends a run that gets nowhere is `stuck.rs`.
pub const DEFAULT_STEP_CAP: usize = 2000;

/// A default below that would cut off real work, so the floor is checked when
/// this file is compiled rather than left to a test that could be deleted.
const _: () = assert!(DEFAULT_STEP_CAP > 240 * 2 * 2);

const DEFAULT_NUM_CTX: usize = 32_768;
/// Below this there is no room for the tools and one page.
const SMALLEST_WINDOW: usize = 4096;
const TOOL_PREVIEW_CHARS: usize = 600;

// ── wire types ────────────────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct StartRunInput {
    pub session_id: String,
    pub model_id: String,
    /// The history, already assembled by the webview.
    pub messages: Vec<ChatMessage>,
    /// The message the first assistant reply hangs off, for the message tree.
    pub parent_message_id: Option<String>,
    /// Tool names the user switched on. Empty means no tools at all.
    #[serde(default)]
    pub tool_names: Vec<String>,
    pub endpoint: String,
    /// The draft open beside the chat, which the model is shown whole.
    #[serde(default)]
    pub active_draft_id: Option<String>,
    #[serde(default)]
    pub num_ctx: Option<usize>,
    #[serde(default)]
    pub step_cap: Option<usize>,
}

#[derive(Debug, Serialize)]
pub struct RunRow {
    pub id: String,
    pub session_id: String,
    pub model_id: String,
    pub status: String,
    pub step_cap: i64,
    pub steps_used: i64,
    pub error: Option<String>,
    pub started_at: String,
    pub ended_at: Option<String>,
    /// What the project's checks said after the changes were applied, as JSON.
    pub checks: Option<String>,
    /// The notes the app saved by itself after this answer, as JSON.
    pub learned: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct StepRow {
    pub id: String,
    pub run_id: String,
    pub idx: i64,
    pub kind: String,
    pub tool_name: Option<String>,
    pub status: String,
    pub detail: Option<String>,
    pub prompt_tokens: Option<i64>,
    pub eval_tokens: Option<i64>,
    pub done_reason: Option<String>,
    pub started_at: String,
    pub ended_at: Option<String>,
}

// ── cancellation ──────────────────────────────────────────────────────────────

/// The cancel flags of every run currently in flight.
///
/// A plain `AtomicBool` per run is enough: the loop checks it between steps,
/// and [`or_cancelled`] watches it while the loop waits on the model.
#[derive(Default)]
pub struct RunRegistry {
    inner: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl RunRegistry {
    fn register(&self, run_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut map) = self.inner.lock() {
            map.insert(run_id.to_string(), flag.clone());
        }
        flag
    }

    fn cancel(&self, run_id: &str) -> bool {
        match self.inner.lock() {
            Ok(map) => match map.get(run_id) {
                Some(flag) => {
                    flag.store(true, Ordering::SeqCst);
                    true
                }
                None => false,
            },
            Err(_) => false,
        }
    }

    fn done(&self, run_id: &str) {
        if let Ok(mut map) = self.inner.lock() {
            map.remove(run_id);
        }
    }

    pub fn active(&self) -> Vec<String> {
        self.inner
            .lock()
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default()
    }
}

/// Wait for something, but give up as soon as the run is cancelled.
///
/// The model can be silent for a minute: while it loads, while it reads a long
/// prompt, and while it writes the arguments of a tool call such as a draft.
/// Checking the flag only between chunks left the stop button dead all that
/// time. `None` means the run was cancelled; dropping the request that was
/// being waited on is also what tells Ollama to stop working.
async fn or_cancelled<F: std::future::Future>(cancel: &AtomicBool, wait: F) -> Option<F::Output> {
    tokio::pin!(wait);
    loop {
        if cancel.load(Ordering::SeqCst) {
            return None;
        }
        tokio::select! {
            out = &mut wait => return Some(out),
            _ = tokio::time::sleep(std::time::Duration::from_millis(100)) => {}
        }
    }
}

// ── one streamed model call ───────────────────────────────────────────────────

#[derive(Debug, Default)]
struct ModelReply {
    /// Content as the UI should show it, with reasoning wrapped in `<think>`.
    display: String,
    tool_calls: Vec<Value>,
    prompt_tokens: Option<u64>,
    eval_tokens: Option<u64>,
    done_reason: Option<String>,
    cancelled: bool,
}

/// Puts the pieces of an answer together, with the reasoning in one block.
#[derive(Default)]
struct StreamAccumulator {
    reply: ModelReply,
    thinking_open: bool,
    thinking_closed: bool,
}

impl StreamAccumulator {
    /// Handle one piece. Returns the text to stream to the UI, if any.
    fn push(&mut self, p: Piece) -> Option<String> {
        let mut emitted = String::new();
        if !p.thinking.is_empty() {
            if !self.thinking_open {
                self.thinking_open = true;
                emitted.push_str("<think>\n");
            }
            emitted.push_str(&p.thinking);
        }
        if !p.text.is_empty() {
            if self.thinking_open && !self.thinking_closed {
                self.thinking_closed = true;
                emitted.push_str("\n</think>\n\n");
            }
            emitted.push_str(&p.text);
        }
        self.reply.tool_calls.extend(p.calls);
        self.reply.prompt_tokens = p.read.or(self.reply.prompt_tokens);
        self.reply.eval_tokens = p.wrote.or(self.reply.eval_tokens);
        if p.end.is_some() {
            self.reply.done_reason = p.end;
            // The stream ended while still inside the reasoning block. Close
            // the tag so the UI does not render the rest of the chat as
            // reasoning.
            if self.thinking_open && !self.thinking_closed {
                self.thinking_closed = true;
                emitted.push_str("\n</think>\n");
            }
        }
        self.reply.display.push_str(&emitted);
        (!emitted.is_empty()).then_some(emitted)
    }

    fn finish(self) -> ModelReply {
        self.reply
    }
}

#[allow(clippy::too_many_arguments)]
async fn stream_model_call(
    app: &AppHandle,
    endpoint: &str,
    model_id: &str,
    system: Option<&str>,
    messages: &[ChatMessage],
    tool_defs: &[Value],
    num_ctx: usize,
    run_id: &str,
    cancel: &Arc<AtomicBool>,
) -> Result<ModelReply, String> {
    // The assembled system message goes in front on every step. It is held
    // apart from the history so that trimming old turns can never drop it.
    let system = system.filter(|s| !s.trim().is_empty()).map(|s| ChatMessage::new("system", s));
    let ask = Ask {
        model: model_id.into(),
        messages: system.into_iter().chain(messages.iter().cloned()).collect(),
        tools: tool_defs.to_vec(),
        room: num_ctx,
        ..Default::default()
    };
    let server = Server::at(endpoint).await;
    let mut acc = StreamAccumulator::default();
    let answer = server.stream(&ask, |piece| {
        if let Some(text) = acc.push(piece) {
            events::emit(app, &RunEvent::Token { run_id: run_id.to_string(), text });
        }
    });
    let done = or_cancelled(cancel, answer).await;
    let mut reply = acc.finish();
    match done {
        Some(Err(e)) => return Err(e),
        Some(Ok(())) => {}
        None => reply.cancelled = true,
    }
    Ok(reply)
}

// ── the loop ──────────────────────────────────────────────────────────────────

struct RunOutcome {
    status: &'static str,
    steps_used: usize,
    error: Option<String>,
}

/// Whether the loop may take another step.
///
/// This is the runaway guard and the stop button, in one place, so both can be
/// tested without a model or a database behind them.
#[derive(Debug, PartialEq, Eq)]
enum Gate {
    Proceed,
    /// One step is left, and it is for the answer: no more tools.
    Last,
    Cancelled,
    Capped,
}

fn gate(steps: usize, step_cap: usize, cancelled: bool) -> Gate {
    // Cancel wins over the cap: if the user pressed stop, say stopped.
    if cancelled {
        Gate::Cancelled
    } else if steps >= step_cap {
        Gate::Capped
    } else if steps + 1 == step_cap {
        Gate::Last
    } else {
        Gate::Proceed
    }
}

/// What to do once a model call has come back.
#[derive(Debug, PartialEq, Eq)]
enum AfterReply {
    /// Stop the run with this status.
    Stop(&'static str),
    /// Run the tool calls the model asked for, then call it again.
    RunTools,
}

/// An answer that a step gave, and not a remark such as "Now the next pages".
const TOLD: usize = 400;

/// The text of a step that calls nothing but the plan or the memory. Any other
/// tool means that the work goes on, and then nothing was told yet.
fn told_beside(display: &str, calls: &[Value], before: Option<String>) -> Option<String> {
    let keeps_books = |c: &Value| {
        let name = c["function"]["name"].as_str().unwrap_or_default();
        tools::tasks::NAMES.contains(&name) || tools::memory::NAMES.contains(&name)
    };
    if !calls.iter().all(keeps_books) {
        return None;
    }
    let text = crate::core::learn::visible_text(display);
    if text.chars().count() >= TOLD { Some(text.to_string()) } else { before }
}

/// The last reply with that text in front of it. The page shows only the last
/// one, and "I gave the full answer above" stood there with nothing above it. A
/// reply that is as long says it all again, so it stays as it is.
fn with_told(display: &str, told: Option<String>) -> String {
    let last = crate::core::learn::visible_text(display);
    match told {
        Some(told) if last.chars().count() * 2 < told.chars().count() => {
            let thought = &display[..display.rfind("</think>").map_or(0, |i| i + "</think>".len())];
            [thought, &told, last].into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join("\n\n")
        }
        _ => display.to_string(),
    }
}

fn after_reply(cancelled: bool, truncated: bool, has_tool_calls: bool) -> AfterReply {
    if cancelled {
        // Partial output has already been saved by this point.
        AfterReply::Stop("cancelled")
    } else if truncated {
        // `done_reason: "length"` is never an answer. The Phase 0 gate proved
        // it arrives looking like a normal empty reply.
        AfterReply::Stop("failed")
    } else if has_tool_calls {
        AfterReply::RunTools
    } else {
        AfterReply::Stop("done")
    }
}

fn cap_message(step_cap: usize) -> String {
    format!(
        "Stopped after {} steps, the limit for one run. The model kept asking for more tools.",
        step_cap
    )
}

const STUCK: &str = "Stopped because the model went round in circles: its calls brought nothing new.";

/// Goes with the last step of a run. Without it, a model that looks for
/// something that is not there searches until the limit and never says so.
fn answer_now(stuck: bool, reading: &str) -> String {
    let why = if stuck { "Your last calls brought nothing new" } else { "You have used all your steps for this question" };
    let read = if reading.is_empty() { String::new() } else { format!(" You have read: {reading} If the question needs pages that you did not read, say which ones.") };
    format!(
        "{why}, so you cannot use a tool any more. Answer now, in the language of the question, with what you found. \
         If you did not find it, say so plainly, and say where you looked.{read}"
    )
}

/// Goes with the results of calls that brought nothing new, once.
const GO_ANOTHER_WAY: &str = "Your last calls brought nothing new. Do not make them again. Go on with what is still open in \
     another way, or answer now with what you have.";

/// Does this error say that the question was longer than the server allows? A
/// server that does not tell us its window lets us find out like this.
fn is_too_long(error: &str) -> bool {
    let e = error.to_lowercase();
    ["context length", "context size", "context window", "maximum context", "exceed_context", "n_ctx", "prompt is too long", "too many tokens"]
        .iter()
        .any(|w| e.contains(w))
}

/// Emit an event to the webview and store it if it is durable.
///
/// The stored order comes from the database, not from a counter here, so the
/// event `start_run` writes and the events the spawned loop writes cannot
/// collide.
fn publish(app: &AppHandle, db: &Database, event: RunEvent) {
    events::emit(app, &event);
    if let Err(e) = ledger::record_event(db, &event) {
        eprintln!("[run] could not store {}: {}", event.kind(), e);
    }
}

/// Passages searched for before each answer: about 4,500 tokens at most, so
/// they never take more than a fifth of the budget.
const AUTO_PASSAGES: usize = 8;

/// What to search the documents for: the user's last message. A short one
/// ("and the second?") means little alone, so the message before it is added.
fn search_query(history: &[ChatMessage]) -> String {
    // Attachments are appended to the message text; they are not the question.
    let mut users = history
        .iter()
        .rev()
        .filter(|m| m.role == "user")
        .map(|m| m.content.split("\n\n--- Attachment:").next().unwrap_or_default().trim());
    let last = users.next().unwrap_or_default();
    let q = match users.next() {
        Some(prev) if last.chars().count() < 60 => format!("{}\n{}", prev, last),
        _ => last.to_string(),
    };
    q.chars().take(2000).collect()
}

// The run's whole starting state. Bundling it into a struct would just be
// this list with a name in front of it.
#[allow(clippy::too_many_arguments)]
async fn drive(
    app: AppHandle,
    mut input: StartRunInput,
    run_id: String,
    step_cap: usize,
    num_ctx: usize,
    mut ctx: ToolContext,
    mut tool_defs: Vec<Value>,
    cancel: Arc<AtomicBool>,
) -> RunOutcome {
    let db = app.state::<Database>();
    let db: &Database = &db;
    let mut history = std::mem::take(&mut input.messages);
    let mut input_tools = input.tool_names.clone();
    let input = input;
    let ctx_documents = ctx.documents.clone();
    let mut parent = input.parent_message_id.clone();
    let mut steps = 0usize;
    // What earlier answers read and noted is not sent again, and what they
    // thought is nobody's business any more.
    crate::core::room::drop_noted(&mut history, &work::noted(db, &input.session_id));
    crate::core::room::without_thoughts(&mut history, false);
    let asked = crate::core::room::asked(&history);
    let runs = work::thread_runs(db, parent.as_deref(), &run_id);
    ctx.work_runs = runs.clone();

    // Build the prompt on purpose, once, before the first model call. The
    // system message is kept apart from `history` so that trimming the
    // conversation on a later step can never throw away the memory blocks or
    // the project's instructions.
    let tools_text = if tool_defs.is_empty() {
        String::new()
    } else {
        serde_json::to_string(&tool_defs).unwrap_or_default()
    };
    // Search the documents with what the user just asked. A failed search
    // must not stop the answer: the report says why passages are missing,
    // and the model is told to say so. Two retries first, because the usual
    // cause is passing: Ollama still starting, or busy loading a model (R1.29).
    let query = search_query(&history);
    let mut attempt = 0;
    let (found, documents_error) = loop {
        match crate::core::docs::retrieve(db, &input.endpoint, &input.session_id, &query, true, AUTO_PASSAGES).await {
            Ok(hits) => break (hits, None),
            Err(e) if attempt == 2 => break (None, Some(e)),
            Err(e) => {
                eprintln!("[docs] search failed, trying again: {}", e);
                attempt += 1;
                tokio::time::sleep(std::time::Duration::from_secs(2 * attempt)).await;
            }
        }
    };
    let documents_no_match = found.as_ref().is_some_and(Vec::is_empty);
    let documents = found.unwrap_or_default();
    // Files still being read are not searchable yet. With nothing else found,
    // the model must say that, not that it cannot see the files.
    let documents_error = documents_error.or_else(|| {
        let reading = crate::core::docs::reading_for_session(db, &input.session_id);
        (documents.is_empty() && reading > 0).then(|| match reading {
            1 => "1 file is still being read".to_string(),
            n => format!("{} files are still being read", n),
        })
    });
    // Number the passages in the order the model will see them, after the ones
    // its earlier answers were given. The tools carry on from there.
    if let Some(above) = parent.as_deref() {
        ctx.sources.go_on_from(ledger::sources_above(db, above));
    }
    // The marks in the open draft too: it can come from another chat.
    if let Some((_, Some(open))) = open_drafts(db, &input) {
        ctx.sources.go_on_from(vec![open.passages()]);
    }
    let documents: Vec<_> = documents
        .into_iter()
        .map(|mut h| {
            h.n = ctx.sources.add(h.clone());
            h
        })
        .collect();
    // Each page of a project file in the prompt is a source like a passage
    // (T9.24, T9.101).
    let project_files: Vec<_> = ledger::project_files_for_session(
        db,
        &input.session_id,
        crate::commands::objects::get_objects_dir(&app).ok().as_deref(),
    )
    .iter()
    .flat_map(|f| crate::core::docs::whole(&f.object_id, &f.name, &f.body))
    .map(|mut h| {
        h.n = ctx.sources.add(h.clone());
        h
    })
    .collect();
    let given: (Vec<usize>, Vec<usize>) = (documents.iter().map(|h| h.n).collect(), project_files.iter().map(|f| f.n).collect());
    let attached = crate::core::docs::number_attachments(db, &ctx.sources, &mut history);
    // The start of a long chat may already be in a summary (T8.6). `whole` is
    // kept, because a summary is found again by the messages it stands for.
    let mut whole = history;
    let recap = crate::core::recap::load(db, &input.session_id, &whole);
    let cpt = calibration::chars_per_token(db, &input.model_id);
    let reading = |db: &Database| work::reading_list(&work::reads(db, &input.session_id, &runs), &ctx_documents);
    // Read fresh on every step, so a note that the person changed counts at
    // once. The reading list is renewed only when room is made: it changes at
    // each read, and the server would read the whole prompt again each time.
    let work_text = |db: &Database, reading: &str, num_ctx: usize| {
        work::render(&work::notes(db, &input.session_id, &runs), reading, crate::core::room::most_notes(num_ctx, cpt), &asked)
    };
    let mut read_so_far = reading(db);
    let incognito = ledger::is_incognito(db, &input.session_id);
    let start = |r: &Option<crate::core::recap::Recap>, whole: &[ChatMessage]| r.as_ref().map_or(0, |r| crate::core::recap::behind(whole, r.covers));
    let mut inputs = context::Inputs {
            num_ctx,
            model_id: input.model_id.clone(),
            scope: ctx.scope.clone(),
            incognito,
            tools: tools_text.clone(),
            persona: match ledger::persona_for_session(db, &input.session_id) {
                // Or it answers "noted" to someone it will not remember.
                p if incognito => Some(format!("{}\n\n{}", p.unwrap_or_default(), INCOGNITO_NOTE)),
                p => p,
            },
            graph: (!incognito).then(|| crate::core::graph::for_prompt(db, &ctx.scope, &input.session_id, &query)).flatten(),
            // Read fresh on every step, so a task the person ticked off or
            // reworded while the run was thinking is what the model sees next.
            tasks: crate::core::tasks::list(db, &input.session_id)
                .ok()
                .and_then(|t| crate::core::tasks::render(&t)),
            work: work_text(db, &read_so_far, num_ctx),
            // Read fresh every step too: a draft written in the step before
            // is the one the model must see now.
            drafts: open_drafts(db, &input),
            project_instructions: ledger::instructions_for_session(db, &input.session_id),
            // Only when the run can change files. Telling a read-only run how
            // to run the tests is prompt it cannot use, paid for in tokens.
            // The note about uncommitted work rides along: both are things the
            // model must know before it touches this project, and neither
            // exists for a run that cannot.
            project_checks: match (
                ctx.worktree
                    .as_deref()
                    .and_then(crate::core::checks::describe),
                ctx.worktree_note.clone(),
            ) {
                (Some(checks), Some(note)) => Some(format!("{note}\n\n{checks}")),
                (Some(checks), None) => Some(checks),
                (None, note) => note,
            },
            // Only when the run has file tools to act on it with: a map is a
            // set of places to look, and without `read_file` the model cannot
            // go to any of them, so it would be a thousand tokens of nothing.
            //
            // Built from `ctx.root`, which is the scratch copy when there is
            // one, so the model's map matches the files it is editing.
            code_map: ctx
                .root
                .as_deref()
                .filter(|_| {
                    input
                        .tool_names
                        .iter()
                        .any(|n| tools::files::NAMES.contains(&n.as_str()))
                })
                // The map itself. How much of it fits is the assembler's
                // decision, made once the sections above it are paid for.
                .map(|root| {
                    crate::core::map::build(root, &app.state::<crate::core::map::MapCache>())
                }),
            question: query,
            documents,
            documents_no_match: documents_no_match && documents_error.is_none(),
            documents_error,
            files: project_files,
            earlier_sessions: earlier_chats(db, &input.session_id),
            messages: whole[start(&recap, &whole)..].to_vec(),
            recap: recap.as_ref().map(|r| r.text.clone()),
    };
    let mut assembled = context::assemble(db, inputs.clone());
    let given_out = |ctx: &ToolContext| ctx.sources.all().into_iter().map(|h| (h.n, crate::core::docs::place(&crate::core::docs::Hit { heading: None, ..h }))).collect();
    let job = |given, num_ctx| crate::core::room::Job { db, session_id: &input.session_id, endpoint: &input.endpoint, model: &input.model_id, num_ctx, cpt, asked: asked.clone(), given };
    // The pages that an earlier answer read, before what was said: they are the
    // most, and a summary would lose what is on them.
    if whole.iter().any(crate::core::room::calls_tools) && crate::core::room::full(&whole, assembled.chat_room, cpt) {
        writing_notes(&app, &run_id, 0);
        match or_cancelled(&cancel, job(given_out(&ctx), num_ctx).make(&mut whole, assembled.chat_room, false)).await {
            Some(Ok(Some(count))) => {
                noted(&app, db, &run_id, &input.session_id, count);
                read_so_far = reading(db);
                inputs.messages = whole[start(&recap, &whole)..].to_vec();
                inputs.work = work_text(db, &read_so_far, num_ctx);
                assembled = context::assemble(db, inputs.clone());
            }
            Some(Err(e)) => eprintln!("[room] the older steps were not noted: {}", e),
            _ => {}
        }
    }
    if assembled.report.messages_dropped > 0 {
        events::emit(
            &app,
            &RunEvent::StepStarted { run_id: run_id.clone(), idx: 0, step_kind: "recap".into(), tool_name: None },
        );
        // With the chat's own model and window: it is loaded, or about to be.
        let wait = crate::core::recap::extend(
            db,
            &input.session_id,
            &input.endpoint,
            &input.model_id,
            num_ctx,
            assembled.report.chars_per_token,
            assembled.chat_room,
            &whole,
            recap,
        );
        match or_cancelled(&cancel, wait).await {
            Some(Ok(r)) => {
                inputs.messages = whole[crate::core::recap::behind(&whole, r.covers)..].to_vec();
                inputs.recap = Some(r.text);
                assembled = context::assemble(db, inputs);
            }
            // The answer goes on without them, as it always did, and the page
            // meter says that they were left out.
            Some(Err(e)) => eprintln!("[recap] the older messages were left out: {}", e),
            None => {}
        }
    }
    let mut history = std::mem::take(&mut assembled.messages);
    // Only the ones that went in keep their number: a number for something the
    // model never saw would be one it could cite without being given it.
    for n in given.0.iter().skip(assembled.documents_kept).chain(given.1.iter().skip(assembled.files_kept)) {
        ctx.sources.forget(*n);
    }
    ctx.sources.forget_left_out(&attached, &history);
    let _ = context::save_report(db, &run_id, &assembled.report);
    publish(
        &app,
        db,
        RunEvent::ContextReady {
            run_id: run_id.clone(),
            report: assembled.report.clone(),
        },
    );

    let mut stuck = crate::core::stuck::Stuck::default();
    // The next model call is for the answer: nothing new comes in any more.
    let mut must_answer = false;
    // What is used of the window. Smaller after a server said "too long": one
    // that does not tell us its size lets us find out like this.
    let mut window = num_ctx;
    // What it said in full beside a call that only keeps its plan or its notes.
    let mut told: Option<String> = None;
    loop {
        match gate(steps, step_cap, cancel.load(Ordering::SeqCst)) {
            Gate::Cancelled => {
                return RunOutcome {
                    status: "cancelled",
                    steps_used: steps,
                    error: None,
                }
            }
            Gate::Capped => {
                return RunOutcome {
                    status: "capped",
                    steps_used: steps,
                    error: Some(cap_message(step_cap)),
                }
            }
            Gate::Last | Gate::Proceed => {}
        }
        let last = must_answer || steps + 1 == step_cap;
        let given_up = || match must_answer {
            true => ("stuck", STUCK.to_string()),
            false => ("capped", cap_message(step_cap)),
        };
        if last && steps > 0 {
            history.push(ChatMessage::new("user", answer_now(must_answer, &reading(db))));
        }

        // The plan and the drafts as they are now: the step before may have
        // changed either, and the model must see its own change.
        let system_now = |assembled: &context::Assembled, work: Option<&str>| {
            assembled.system_with(
                crate::core::tasks::list(db, &input.session_id)
                    .ok()
                    .and_then(|t| crate::core::tasks::render(&t))
                    .as_deref(),
                work,
                open_drafts(db, &input).as_ref(),
            )
        };
        let mut notes = work_text(db, &read_so_far, window);
        let mut system = if steps == 0 { assembled.system.clone() } else { system_now(&assembled, notes.as_deref()) };
        let room = |system: &Option<String>| assembled.room_beside(system.as_deref(), window);

        // ── room for the next answer ─────────────────────────────────────────
        if crate::core::room::full(&history, room(&system), cpt) {
            writing_notes(&app, &run_id, steps);
            match or_cancelled(&cancel, job(given_out(&ctx), window).make(&mut history, room(&system), true)).await {
                None => return RunOutcome { status: "cancelled", steps_used: steps, error: None },
                Some(Ok(Some(count))) => {
                    noted(&app, db, &run_id, &input.session_id, count);
                    read_so_far = reading(db);
                    notes = work_text(db, &read_so_far, window);
                    system = system_now(&assembled, notes.as_deref());
                    // Not all notes fit any more, so it gets the tool for them.
                    if notes.as_ref().is_some_and(|n| n.contains(tools::work::NAME)) && !input_tools.iter().any(|n| n == tools::work::NAME) {
                        input_tools.push(tools::work::NAME.into());
                        tool_defs.push(tools::work::definition());
                    }
                }
                Some(Ok(None)) => {}
                Some(Err(e)) => eprintln!("[room] the older steps were not noted: {}", e),
            }
            // Only what was said is left, and it is still too long for this
            // server: the oldest of it goes.
            if window < num_ctx && context::chat_tokens(&history, cpt) > room(&system) {
                let from = context::first_that_fits(&history, room(&system), cpt);
                history.drain(..from);
            }
        }
        let report = assembled.report_now(system.as_deref(), notes.as_deref(), &history);
        if steps > 0 {
            // Not stored as an event: there is one for each step.
            events::emit(&app, &RunEvent::ContextReady { run_id: run_id.clone(), report: report.clone() });
            let _ = context::save_report(db, &run_id, &report);
        }

        // ── the model call ───────────────────────────────────────────────────
        steps += 1;
        let idx = steps;
        publish(
            &app,
            db,
            RunEvent::StepStarted {
                run_id: run_id.clone(),
                idx,
                step_kind: "model".into(),
                tool_name: None,
            },
        );
        let step_id = ledger::start_step(db, &run_id, idx, "model", None).unwrap_or_default();

        let reply = stream_model_call(
            &app,
            &input.endpoint,
            &input.model_id,
            system.as_deref(),
            &history,
            if last { &[] } else { &tool_defs },
            num_ctx,
            &run_id,
            &cancel,
        )
        .await;

        let mut reply = match reply {
            Ok(r) => r,
            Err(e) => {
                let _ = ledger::finish_step(db, &step_id, "error", Some(&e), None, None, None);
                publish(
                    &app,
                    db,
                    RunEvent::StepFinished {
                        run_id: run_id.clone(),
                        idx,
                        status: "error".into(),
                        detail: Some(e.clone()),
                        prompt_tokens: None,
                        eval_tokens: None,
                        done_reason: None,
                    },
                );
                // Again with less, before the person hears of it.
                if window > SMALLEST_WINDOW && is_too_long(&e) {
                    window /= 2;
                    continue;
                }
                // Keep the error where the user will see it, in the chat.
                save_assistant(&app, db, &run_id, &input, &format!("Error: {}", e), None, parent.as_deref(), &ctx.sources, true);
                return RunOutcome {
                    status: "failed",
                    steps_used: steps,
                    error: Some(e),
                };
            }
        };

        let given = ctx.sources.all();
        reply.display = crate::core::cite::times_to_numbers(&reply.display, &given);
        reply.display = crate::core::cite::name_sources(&reply.display, &given);
        if let Ok(linked) = crate::core::drafts::linked(db, &input.session_id) {
            reply.display = crate::core::drafts::without_ids(&reply.display, &linked);
        }

        // It gave its answer while it ticked off its plan: that is the answer.
        if reply.tool_calls.is_empty() {
            reply.display = with_told(&reply.display, told.take());
        } else {
            told = told_beside(&reply.display, &reply.tool_calls, told.take());
        }

        let truncated = reply.done_reason.as_deref() == Some("length");

        // Save whatever came back, even on cancel, even on truncation. Partial
        // output is the user's work and is never thrown away.
        let tool_calls_json = if reply.tool_calls.is_empty() {
            None
        } else {
            serde_json::to_string(&reply.tool_calls).ok()
        };

        if !reply.display.is_empty() || tool_calls_json.is_some() {
            if let Some(id) = save_assistant(
                &app,
                db,
                &run_id,
                &input,
                &reply.display,
                tool_calls_json.as_deref(),
                parent.as_deref(),
                &ctx.sources,
                tool_calls_json.is_none(),
            ) {
                // The tools below run for this answer; a draft version
                // records it as the answer that wrote it.
                ctx.message_id = Some(id.clone());
                parent = Some(id);
            }
        }

        let status = if reply.cancelled {
            "cancelled"
        } else if truncated {
            "error"
        } else {
            "ok"
        };

        // `done_reason: "length"` means the answer was cut off at the output
        // limit. The Phase 0 gate proved this arrives looking like a perfectly
        // normal empty reply, so it is recorded and surfaced, never accepted.
        let detail = if truncated {
            Some(
                "The model ran out of output budget, so this answer is cut off. \
                 On a thinking model the hidden reasoning shares that budget."
                    .to_string(),
            )
        } else {
            None
        };

        // Correct this model's characters-per-token from what it actually
        // read. The next prompt is budgeted a little more accurately than
        // this one was.
        if let Some(pt) = reply.prompt_tokens {
            // The stored ratio is for text, so the tool definitions, which
            // Ollama counts as prompt tokens, are taken out of the sample.
            let sent: usize = system.as_deref().map(|s| s.chars().count()).unwrap_or(0)
                + history.iter().map(|m| m.content.chars().count()).sum::<usize>();
            let text = calibration::text_tokens(pt as usize, if last { 0 } else { tools_text.chars().count() });
            calibration::record(db, &input.model_id, sent, text);
        }

        let _ = ledger::finish_step(
            db,
            &step_id,
            status,
            detail.as_deref(),
            reply.prompt_tokens,
            reply.eval_tokens,
            reply.done_reason.as_deref(),
        );
        publish(
            &app,
            db,
            RunEvent::StepFinished {
                run_id: run_id.clone(),
                idx,
                status: status.into(),
                detail: detail.clone(),
                prompt_tokens: reply.prompt_tokens,
                eval_tokens: reply.eval_tokens,
                done_reason: reply.done_reason.clone(),
            },
        );

        match after_reply(reply.cancelled, truncated, !reply.tool_calls.is_empty()) {
            AfterReply::Stop(status) => {
                if last && status == "done" && steps > 1 {
                    // It answered, but it might have wanted to look further.
                    let (status, why) = given_up();
                    return RunOutcome { status, steps_used: steps, error: Some(why) };
                }
                return RunOutcome {
                    status,
                    steps_used: steps,
                    // Only the truncation case has something to explain. A
                    // cancel and a clean finish are not errors.
                    error: if status == "failed" { detail } else { None },
                }
            }
            // It asked for a tool although it was given none.
            AfterReply::RunTools if last && steps > 1 => {
                let (status, why) = given_up();
                return RunOutcome { status, steps_used: steps, error: Some(why) };
            }
            AfterReply::RunTools => {}
        }

        // ── the tool calls ───────────────────────────────────────────────────
        history.push(ChatMessage {
            tool_calls: Some(json!(reply.tool_calls)),
            id: ctx.message_id.clone(),
            ..ChatMessage::new("assistant", reply.display.clone())
        });
        let mut now = crate::core::stuck::Now::Fine;

        for (n, call) in reply.tool_calls.iter().enumerate() {
            // The same guard applies inside the tool batch. A model can ask
            // for twenty tools in one reply, and each one is a step.
            match gate(steps, step_cap, cancel.load(Ordering::SeqCst)) {
                Gate::Cancelled => {
                    return RunOutcome {
                        status: "cancelled",
                        steps_used: steps,
                        error: None,
                    }
                }
                Gate::Capped => {
                    return RunOutcome {
                        status: "capped",
                        steps_used: steps,
                        error: Some(cap_message(step_cap)),
                    }
                }
                Gate::Last => {
                    // Each call needs its result, or the model waits for it.
                    for _ in &reply.tool_calls[n..] {
                        history.push(ChatMessage::new("tool", json!({ "error": "Not done: there are no steps left." }).to_string()));
                    }
                    break;
                }
                Gate::Proceed => {}
            }

            steps += 1;
            let t_idx = steps;
            let name = call
                .get("function")
                .and_then(|f| f.get("name"))
                .and_then(|n| n.as_str())
                .unwrap_or("")
                .to_string();
            let args = normalise_arguments(call);

            publish(&app, db,
                RunEvent::StepStarted {
                    run_id: run_id.clone(),
                    idx: t_idx,
                    step_kind: "tool".into(),
                    tool_name: Some(name.clone()),
                },
            );
            publish(&app, db,
                RunEvent::ToolCall {
                    run_id: run_id.clone(),
                    idx: t_idx,
                    tool_name: name.clone(),
                    arguments: args.to_string(),
                },
            );

            let t_step = ledger::start_step(db, &run_id, t_idx, "tool", Some(&name)).unwrap_or_default();

            // A tool the user did not switch on is refused here rather than
            // run. The model is told why, which is something it can act on.
            let sources_before = ctx.sources.len();
            let result = if !input_tools.iter().any(|n| n == &name) {
                json!({
                    "error": format!(
                        "The tool \"{}\" is not enabled for this chat. Enabled: {}.",
                        name,
                        if input_tools.is_empty() { "none".to_string() } else { input_tools.join(", ") }
                    )
                })
            } else {
                // The permission gate. `Allow` runs, `Refuse` never runs, and
                // `Ask` stops the run here until the person answers. The run
                // makes no progress while it waits, which is the point: an
                // approval the loop does not actually wait for is theatre.
                let folder = worktree::project_of_run(&app, &run_id).ok();
                let decision = app.state::<approval::ApprovalDesk>().after_trust(
                    permission::judge_tool(&name, &args),
                    &input.session_id,
                    folder.as_deref(),
                );
                match decision {
                    permission::Decision::Allow => run_tool(&cancel, &name, &args, &ctx, db).await,
                    permission::Decision::Refuse(why) => json!({ "error": why }),
                    permission::Decision::Ask | permission::Decision::AskOnce => {
                        let req = approval::describe(&name, &args);
                        // The State is dropped before the await: nothing from
                        // the app handle is held while the run is parked.
                        let (request_id, rx) = app
                            .state::<approval::ApprovalDesk>()
                            .open(&run_id, t_idx, req.clone());

                        publish(&app, db,
                            RunEvent::PermissionRequested {
                                run_id: run_id.clone(),
                                idx: t_idx,
                                request_id: request_id.clone(),
                                tool_name: req.tool_name.clone(),
                                summary: req.summary.clone(),
                                detail: req.detail.clone(),
                                once: req.once,
                            },
                        );

                        // A dropped sender means the run was cancelled or the
                        // app is going away. Both read as no, because no is
                        // the only safe direction for a default to point.
                        let allowed = rx.await.unwrap_or(false);

                        publish(&app, db,
                            RunEvent::PermissionResolved {
                                run_id: run_id.clone(),
                                idx: t_idx,
                                request_id,
                                allowed,
                            },
                        );

                        if let (true, true, Some(folder)) = (allowed, req.once, &folder) {
                            app.state::<approval::ApprovalDesk>().trust(&input.session_id, folder);
                        }

                        if allowed {
                            run_tool(&cancel, &name, &args, &ctx, db).await
                        } else {
                            json!({
                                "error": format!(
                                    "You do not have permission to do this: {}. It was refused. \
                                     Do not try it again. Say what you were going to do and why, \
                                     and let the person decide.",
                                    req.summary
                                )
                            })
                        }
                    }
                }
            };

            let ok = result.get("error").is_none();
            if ok {
                crate::core::learn::noted(db, &run_id, &name, &args);
                work::add_read(db, &input.session_id, &run_id, &name, &args, &result);
            }
            // A page that it has read before is nothing new.
            let brought = ok && (!tools::documents::NAMES.contains(&name.as_str()) || ctx.sources.len() > sources_before);
            let payload = serde_json::to_string(&result).unwrap_or_else(|_| "{}".into());

            let _ = ledger::finish_step(
                db,
                &t_step,
                if ok { "ok" } else { "error" },
                result.get("error").and_then(|e| e.as_str()),
                None,
                None,
                None,
            );
            publish(&app, db,
                RunEvent::ToolResult {
                    run_id: run_id.clone(),
                    idx: t_idx,
                    tool_name: name.clone(),
                    ok,
                    preview: events::preview(&payload, TOOL_PREVIEW_CHARS),
                },
            );
            publish(&app, db,
                RunEvent::StepFinished {
                    run_id: run_id.clone(),
                    idx: t_idx,
                    status: if ok { "ok".into() } else { "error".into() },
                    detail: result.get("error").and_then(|e| e.as_str()).map(String::from),
                    prompt_tokens: None,
                    eval_tokens: None,
                    done_reason: None,
                },
            );

            now = now.max(stuck.saw(&format!("{name} {args}"), &payload, brought));

            let call_id = call.get("id").and_then(|i| i.as_str());
            let mut saved = None;
            if let Ok(id) = ledger::append_message(
                db,
                &input.session_id,
                "tool",
                &payload,
                Some(&input.model_id),
                parent.as_deref(),
                None,
                call_id,
                &run_id,
            ) {
                publish(
                    &app,
                    db,
                    RunEvent::MessageSaved {
                        run_id: run_id.clone(),
                        message_id: id.clone(),
                        role: "tool".into(),
                    },
                );
                saved = Some(id.clone());
                parent = Some(id);
            }

            history.push(ChatMessage { id: saved, ..ChatMessage::new("tool", payload) });
        }
        match now {
            crate::core::stuck::Now::Fine => {}
            crate::core::stuck::Now::Hint => history.push(ChatMessage::new("user", GO_ANOTHER_WAY)),
            crate::core::stuck::Now::Answer => must_answer = true,
        }
    }
}

/// Run one tool, and let go of it when the person presses Stop. A test run
/// can take minutes, and the button must work for all of them.
async fn run_tool(cancel: &AtomicBool, name: &str, args: &Value, ctx: &ToolContext, db: &Database) -> Value {
    or_cancelled(cancel, tools::execute(name, args, ctx, db))
        .await
        .unwrap_or_else(|| json!({ "error": "Stopped by the person before it finished." }))
}

/// Tell the page that older pages give way to notes now: it takes a while.
fn writing_notes(app: &AppHandle, run_id: &str, idx: usize) {
    events::emit(app, &RunEvent::StepStarted { run_id: run_id.into(), idx, step_kind: "notes".into(), tool_name: None });
}

fn noted(app: &AppHandle, db: &Database, run_id: &str, session_id: &str, count: usize) {
    publish(app, db, RunEvent::Noted { run_id: run_id.into(), session_id: session_id.into(), count });
}

/// The other chats of the workspace, those with work notes first.
fn earlier_chats(db: &Database, session_id: &str) -> Vec<(String, String)> {
    let mut out = tools::work::index(db, session_id);
    let with_notes: Vec<String> = out.iter().map(|(title, _)| title.clone()).collect();
    out.extend(ledger::sibling_summaries(db, session_id).into_iter().filter(|(title, _)| !with_notes.contains(title)));
    out
}

/// The chat's drafts and the one to show whole: the draft open beside the
/// chat if it is linked to this chat, else the one written to most recently.
fn open_drafts(db: &Database, input: &StartRunInput) -> Option<crate::core::drafts::ChatDrafts> {
    let linked = crate::core::drafts::linked(db, &input.session_id).ok()?;
    let open_id = input
        .active_draft_id
        .as_deref()
        .filter(|id| linked.iter().any(|d| d.id == *id))
        .or_else(|| linked.first().map(|d| d.id.as_str()))?
        .to_string();
    let open = crate::core::drafts::latest(db, &open_id).ok();
    Some((linked, open))
}

#[allow(clippy::too_many_arguments)]
fn save_assistant(
    app: &AppHandle,
    db: &Database,
    run_id: &str,
    input: &StartRunInput,
    content: &str,
    tool_calls: Option<&str>,
    parent: Option<&str>,
    sources: &crate::core::docs::Sources,
    // Whether this is the answer, or a step on the way to it.
    is_answer: bool,
) -> Option<String> {
    match ledger::append_message(
        db,
        &input.session_id,
        "assistant",
        content,
        Some(&input.model_id),
        parent,
        tool_calls,
        None,
        run_id,
    ) {
        Ok(id) => {
            // Saved before the event, so the chat that reloads on it already
            // has the sources to check the answer's [n] against.
            if let Some(json) = sources.to_json(content, is_answer) {
                let _ = ledger::set_message_sources(db, &id, &json);
            }
            publish(app, db,
                RunEvent::MessageSaved {
                    run_id: run_id.to_string(),
                    message_id: id.clone(),
                    role: "assistant".into(),
                },
            );
            Some(id)
        }
        Err(e) => {
            eprintln!("[run] could not save the assistant message: {}", e);
            None
        }
    }
}

/// Ollama sends tool arguments as an object, but some models send a JSON
/// string instead. Accept both so a formatting quirk is not a failed run.
fn normalise_arguments(call: &Value) -> Value {
    let raw = call
        .get("function")
        .and_then(|f| f.get("arguments"))
        .cloned()
        .unwrap_or_else(|| json!({}));

    match &raw {
        Value::String(s) => serde_json::from_str(s).unwrap_or_else(|_| json!({})),
        Value::Object(_) => raw,
        Value::Null => json!({}),
        _ => json!({}),
    }
}

/// What the model is told about a chat that is not kept (T8.27).
const INCOGNITO_NOTE: &str = "This is an incognito chat. It is deleted when it ends, and you cannot save anything from it: \
no notes, no drafts. If you are asked to remember something, say that you can only do so until this chat ends.";

/// Add the tools that need no switch, and take out the ones that cannot work.
///
/// Only two things are the person's to switch: searching the web, which leaves
/// this computer, and changing files. Everything else is why the chat has a
/// folder, documents or a memory at all. File reading used to be a switch too,
/// off and out of sight, so a project with a folder could not see it (T9.36).
///
/// An incognito chat gets none that would leave something behind: no notes and
/// no drafts (T8.27).
fn add_standing_tools(names: &mut Vec<String>, ctx: &ToolContext, remember: bool, incognito: bool, other_notes: bool) {
    let mut standing: Vec<&str> = tools::drafts::NAMES.to_vec();
    // A plan changes nothing outside the chat, and keeps a weak model on course.
    standing.push(tools::tasks::NAME);
    // One switch for the web: who may search may also open what was found.
    if names.iter().any(|n| n == tools::web::NAME) {
        standing.push(tools::link::NAME);
    }
    if remember {
        standing.extend(tools::memory::NAMES);
    }
    if !ctx.documents.is_empty() {
        standing.extend(tools::documents::NAMES);
    }
    if ctx.root.is_some() {
        standing.extend(tools::files::NAMES);
    } else {
        // The switch is not shown without a folder, so one left on from when
        // the project had a folder must not stop the chat.
        names.retain(|n| !tools::edit::NAMES.contains(&n.as_str()));
    }
    for name in standing {
        if !names.iter().any(|n| n == name) {
            names.push(name.to_string());
        }
    }
    if other_notes {
        names.push(tools::work::NAME.into());
    }
    if incognito {
        names.retain(|n| !tools::drafts::NAMES.contains(&n.as_str()) && !tools::memory::NAMES.contains(&n.as_str()));
    }
}

/// The window size from Settings.
pub fn num_ctx_setting(db: &Database) -> usize {
    ledger::setting(db, "ollama_num_ctx")
        .and_then(|v| v.parse::<usize>().ok())
        .filter(|c| *c > 0)
        .unwrap_or(DEFAULT_NUM_CTX)
}

/// The model for the small jobs: the one chosen in Settings, or the chat's own.
///
/// A helper model that was removed from the server must not break the small
/// jobs without a word; the chat's own model can do them.
pub async fn helper_model(db: &Database, endpoint: &str, chat_model: &str) -> String {
    let chosen = ledger::setting(db, "extraction_model").filter(|m| !m.trim().is_empty());
    match chosen {
        Some(m) if m != chat_model => Server::at(endpoint).await.find(&m).await.unwrap_or_else(|| chat_model.to_string()),
        _ => chat_model.to_string(),
    }
}

// ── commands ──────────────────────────────────────────────────────────────────

/// Start a run and return its id straight away.
///
/// The loop itself is spawned, so this command does not hold the IPC thread
/// and the webview is free to navigate away.
#[tauri::command]
pub async fn start_run(app: AppHandle, input: StartRunInput) -> Result<String, String> {
    if input.messages.is_empty() {
        return Err("A run needs at least one message.".into());
    }

    let run_id = uuid::Uuid::new_v4().to_string();

    let (step_cap, num_ctx, root, scope) = {
        let db = app.state::<Database>();
        let step_cap = input
            .step_cap
            .or_else(|| {
                ledger::setting(&db, "run_step_cap").and_then(|v| v.parse::<usize>().ok())
            })
            .filter(|c| *c > 0)
            .unwrap_or(DEFAULT_STEP_CAP);

        let num_ctx = input.num_ctx.filter(|c| *c > 0).unwrap_or_else(|| num_ctx_setting(&db));

        let root = ledger::workspace_root_for_session(&db, &input.session_id);
        let scope = ledger::project_for_session(&db, &input.session_id);
        ledger::create_run(&db, &run_id, &input.session_id, &input.model_id, step_cap)?;
        (step_cap, num_ctx, root, scope)
    };

    let mut ctx = ToolContext::with_root(root).in_scope(scope);
    ctx.app = Some(app.clone());
    ctx.endpoint = input.endpoint.clone();
    ctx.helper_model = helper_model(&app.state::<Database>(), &input.endpoint, &input.model_id).await;
    ctx.session_id = input.session_id.clone();
    ctx.documents = crate::core::docs::names_for_session(&app.state::<Database>(), &input.session_id);

    let mut input = input;
    let remember =
        ledger::setting(&app.state::<Database>(), "auto_remember").as_deref() != Some("false");
    let incognito = ledger::is_incognito(&app.state::<Database>(), &input.session_id);
    let other_notes = !tools::work::siblings(&app.state::<Database>(), &input.session_id).is_empty();
    add_standing_tools(&mut input.tool_names, &ctx, remember, incognito, other_notes);

    // If the person switched on a tool that writes, cut a scratch copy of the
    // project for this run. Everything the run reads and writes then happens
    // there, and their own files are not touched until they approve a diff.
    //
    // When the scratch copy cannot be made, the run does not start. The
    // alternative would be to quietly drop the write tools, which looks like
    // the app ignoring a switch the person deliberately turned on. The error
    // says exactly what to do about it.
    let wants_writes = input
        .tool_names
        .iter()
        .any(|n| tools::edit::NAMES.contains(&n.as_str()));
    let mut scratch: Option<worktree::Worktree> = None;
    if wants_writes {
        match ctx.root.clone() {
            None => unreachable!("add_standing_tools takes the writing tools out when there is no folder"),
            Some(project) => {
                let parent = worktree::parent_dir(&app)?;
                let made = worktree::prepare(&project, &parent, &run_id).await?;
                ctx = ctx.in_worktree(&made.root);
                ctx.worktree_note = worktree::left_out_note(&made.left_out);
                scratch = Some(made.worktree);
            }
        }
    }

    // Only offer what the user switched on and what this session can actually
    // use. A file tool with no workspace is never advertised.
    let tool_defs: Vec<Value> = tools::definitions(&ctx)
        .into_iter()
        .filter(|d| {
            d["function"]["name"]
                .as_str()
                .map(|n| input.tool_names.iter().any(|want| want == n))
                .unwrap_or(false)
        })
        .collect();

    let offered: Vec<String> = tool_defs
        .iter()
        .filter_map(|d| d["function"]["name"].as_str().map(String::from))
        .collect();

    let registry = app.state::<RunRegistry>();
    let cancel = registry.register(&run_id);

    {
        let db = app.state::<Database>();
        publish(&app, &db,
            RunEvent::RunStarted {
                run_id: run_id.clone(),
                session_id: input.session_id.clone(),
                model_id: input.model_id.clone(),
                step_cap,
                tools: offered,
            },
        );
    }

    let spawn_app = app.clone();
    let spawn_run_id = run_id.clone();
    // Kept so the run can tidy up after itself. A worktree is only worth
    // holding on to while there is a diff waiting to be approved.
    let learn_ctx = ctx.clone();
    let chat_model = input.model_id.clone();
    tauri::async_runtime::spawn(async move {
        // A server with a window of its own can have less room than was asked.
        let room = or_cancelled(&cancel, async { Server::at(&input.endpoint).await.room(&input.model_id).await }).await.flatten();
        let num_ctx = room.map_or(num_ctx, |r| r.min(num_ctx));
        let outcome = drive(
            spawn_app.clone(),
            input,
            spawn_run_id.clone(),
            step_cap,
            num_ctx,
            ctx,
            tool_defs,
            cancel,
        )
        .await;

        let db = spawn_app.state::<Database>();
        let _ = ledger::finish_run(
            &db,
            &spawn_run_id,
            outcome.status,
            outcome.steps_used,
            outcome.error.as_deref(),
        );

        publish(&spawn_app, &db,
            RunEvent::RunFinished {
                run_id: spawn_run_id.clone(),
                status: outcome.status.to_string(),
                steps_used: outcome.steps_used,
                error: outcome.error,
            },
        );

        // A run that changed nothing has nothing to review, so its scratch
        // copy is dead weight: it fills the disk and shows up in the person's
        // own `git worktree list` for a run they will never be asked about.
        // One that *did* change something is left alone, because its diff is
        // waiting for an answer.
        if let Some(wt) = scratch {
            let empty = wt.diff().await.map(|d| d.trim().is_empty()).unwrap_or(false);
            if empty {
                let _ = wt.discard().await;
            }
        }

        let answered = outcome.status == "done";
        spawn_app.state::<RunRegistry>().done(&spawn_run_id);

        // Last, and only when the server is free again: what to keep from it.
        if answered {
            let window = crate::core::learn::window(&spawn_app.state::<Database>(), &learn_ctx.helper_model, &chat_model);
            crate::core::learn::after_answer(&spawn_app, &spawn_run_id, &learn_ctx, window).await;
        }
    });

    Ok(run_id)
}

/// Ask a run to stop. Whatever it has produced so far is kept.
///
/// Closing the run's open questions is part of stopping it. Without that, a
/// run parked on a permission prompt would never notice the cancel: it is
/// awaiting an answer, not checking the flag.
#[tauri::command]
pub async fn cancel_run(
    run_id: String,
    registry: State<'_, RunRegistry>,
    desk: State<'_, approval::ApprovalDesk>,
) -> Result<bool, String> {
    let stopped = registry.cancel(&run_id);
    desk.close_run(&run_id);
    Ok(stopped)
}

/// Stop what a chat still does, before the chat is deleted. Without this the
/// model went on for minutes, for an answer that nobody can see.
pub fn cancel_in_chat(app: &AppHandle, conn: &rusqlite::Connection, session_id: &str) {
    let running = conn
        .prepare("SELECT id FROM runs WHERE session_id = ?1 AND status = 'running'")
        .and_then(|mut s| s.query_map(params![session_id], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>());
    for id in running.unwrap_or_default() {
        app.state::<RunRegistry>().cancel(&id);
        app.state::<approval::ApprovalDesk>().close_run(&id);
    }
}

/// Stop every answer that is being written.
pub fn cancel_all(app: &AppHandle) {
    for id in app.state::<RunRegistry>().active() {
        app.state::<RunRegistry>().cancel(&id);
        app.state::<approval::ApprovalDesk>().close_run(&id);
    }
}

/// The window's answer to a permission prompt.
///
/// Returns false when the question is no longer open: already answered, or
/// its run has stopped. The window uses that to take a stale prompt down.
#[tauri::command]
pub async fn answer_permission(
    request_id: String,
    allow: bool,
    desk: State<'_, approval::ApprovalDesk>,
) -> Result<bool, String> {
    Ok(desk.answer(&request_id, allow))
}

/// Every question still waiting, so a reloaded window can put them back.
#[tauri::command]
pub async fn pending_permissions(
    desk: State<'_, approval::ApprovalDesk>,
) -> Result<Vec<approval::PendingView>, String> {
    Ok(desk.pending())
}

/// Runs still in flight, so a reopened window can tell what is working.
#[tauri::command]
pub async fn active_runs(registry: State<'_, RunRegistry>) -> Result<Vec<String>, String> {
    Ok(registry.active())
}

/// The tools this build knows about, and whether this session could use them.
///
/// This answers a different question from `definitions` during a run. A run
/// asks "what may the model call right now", and the write tools are absent
/// until the run has a scratch copy. The menu asks "what may this person
/// switch on", and a run started from this session *will* cut a scratch copy,
/// so the write tools belong in the list. Deciding this from the run's own
/// context left the editing switches out of the menu altogether, which no
/// test caught: every test built a context by hand.
#[tauri::command]
pub async fn list_tools(
    session_id: Option<String>,
    project_id: Option<String>,
    db: State<'_, Database>,
) -> Result<Value, String> {
    // A project page has no chat yet, but the project is known (T9.36).
    let root = match (session_id.as_deref(), project_id.as_deref()) {
        (Some(s), _) => ledger::workspace_root_for_session(&db, s),
        (None, Some(p)) => crate::core::docs::folder_of(&db, p).map(|f| f.to_string_lossy().into_owned()),
        (None, None) => None,
    };
    let mut ctx = ToolContext::with_root(root);

    // Can a scratch copy actually be made? If not, the editing switches are
    // still listed, but with the reason, so the person can act on it rather
    // than wonder where they went.
    let (can_edit, blocked) = match ctx.root.clone() {
        None => (false, None),
        Some(project) => match crate::core::worktree::usable(&project).await {
            Ok(()) => (true, None),
            Err(why) => (false, Some(why)),
        },
    };
    if let Some(project) = ctx.root.clone() {
        ctx = ctx.in_worktree(&project);
    }

    // The draft tools and set_tasks are always on, so they get no switch here.
    let switchable: Vec<Value> = tools::definitions(&ctx)
        .into_iter()
        .filter(|d| {
            let name = d["function"]["name"].as_str().unwrap_or("");
            !tools::drafts::NAMES.contains(&name) && name != tools::tasks::NAME
        })
        .collect();
    Ok(json!({
        "available": switchable,
        "all": tools::all_names(),
        "has_workspace": ctx.root.is_some(),
        "writes": tools::edit::NAMES,
        "can_edit": can_edit,
        "edit_blocked_reason": blocked,
    }))
}

/// A block as the UI shows it: its text, plus how many earlier versions can
/// be restored.
#[derive(Serialize)]
pub struct BlockView {
    #[serde(flatten)]
    block: crate::core::blocks::Block,
    history: usize,
}

/// The memory blocks for a session, for the UI to show and let the user edit.
#[tauri::command]
pub async fn get_memory_blocks(
    session_id: Option<String>,
    project_id: Option<String>,
    db: State<'_, Database>,
) -> Result<Vec<BlockView>, String> {
    let scope = scope_for(&db, session_id, project_id);
    Ok(crate::core::blocks::load(&db, &scope)?
        .into_iter()
        .map(|b| BlockView {
            history: crate::core::blocks::history_count(&db, &scope, &b.label),
            block: b,
        })
        .collect())
}

/// Put back the version a block had before its last compaction or edit.
#[tauri::command]
pub async fn undo_memory_block(
    session_id: Option<String>,
    project_id: Option<String>,
    label: String,
    db: State<'_, Database>,
) -> Result<BlockView, String> {
    let scope = scope_for(&db, session_id, project_id);
    let block = crate::core::blocks::undo(&db, &scope, &label)?;
    Ok(BlockView {
        history: crate::core::blocks::history_count(&db, &scope, &label),
        block,
    })
}

/// Which blocks a screen is looking at.
///
/// A project screen names its project outright. A chat has to be asked which
/// project it belongs to, and a loose chat belongs to none, which is the
/// global scope.
fn scope_for(db: &Database, session_id: Option<String>, project_id: Option<String>) -> String {
    project_id
        .filter(|p| !p.trim().is_empty())
        .or_else(|| {
            session_id
                .as_deref()
                .and_then(|s| ledger::project_for_session(db, s))
        })
        .unwrap_or_else(|| crate::core::blocks::GLOBAL.to_string())
}

/// Let the user correct a block by hand.
///
/// The agent writes through tools, which refuse an overflow. A person editing
/// their own notes gets the same cap, because the cap is what keeps memory
/// from quietly eating the context window.
#[tauri::command]
pub async fn set_memory_block(
    session_id: Option<String>,
    project_id: Option<String>,
    label: String,
    content: String,
    db: State<'_, Database>,
) -> Result<BlockView, String> {
    let scope = scope_for(&db, session_id, project_id);
    let block = crate::core::blocks::set(&db, &scope, &label, &content)?;
    Ok(BlockView {
        history: crate::core::blocks::history_count(&db, &scope, &label),
        block,
    })
}

/// What the assembler decided for a session's latest run: what went in, what
/// was cut, and why. This is how the chat header shows the budget again after
/// a reload, when the live event is long gone.
#[tauri::command]
pub async fn get_context_report(
    session_id: String,
    db: State<'_, Database>,
) -> Result<Option<context::ContextReport>, String> {
    context::latest_report(&db, &session_id)
}

#[tauri::command]
pub async fn get_run(run_id: String, db: State<'_, Database>) -> Result<Option<RunRow>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let row = conn.query_row(
        &format!("SELECT {RUN_COLS} FROM runs WHERE id = ?1"),
        params![run_id],
        map_run,
    );
    match row {
        Ok(r) => Ok(Some(r)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub async fn get_session_runs(
    session_id: String,
    db: State<'_, Database>,
) -> Result<Vec<RunRow>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(&format!("SELECT {RUN_COLS} FROM runs WHERE session_id = ?1 ORDER BY started_at DESC"))
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![session_id], map_run)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_run_steps(run_id: String, db: State<'_, Database>) -> Result<Vec<StepRow>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, run_id, idx, kind, tool_name, status, detail, prompt_tokens, eval_tokens,
                    done_reason, started_at, ended_at
             FROM steps WHERE run_id = ?1 ORDER BY idx ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![run_id], |row| {
            Ok(StepRow {
                id: row.get(0)?,
                run_id: row.get(1)?,
                idx: row.get(2)?,
                kind: row.get(3)?,
                tool_name: row.get(4)?,
                status: row.get(5)?,
                detail: row.get(6)?,
                prompt_tokens: row.get(7)?,
                eval_tokens: row.get(8)?,
                done_reason: row.get(9)?,
                started_at: row.get(10)?,
                ended_at: row.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// One list for both reads. `get_run` had its own, two columns short, so a
/// reload never found the run that was still working (T9.58).
const RUN_COLS: &str = "id, session_id, model_id, status, step_cap, steps_used, error, started_at, ended_at, \
                        checks, learned";

fn map_run(row: &rusqlite::Row) -> rusqlite::Result<RunRow> {
    Ok(RunRow {
        id: row.get(0)?,
        session_id: row.get(1)?,
        model_id: row.get(2)?,
        status: row.get(3)?,
        step_cap: row.get(4)?,
        steps_used: row.get(5)?,
        error: row.get(6)?,
        started_at: row.get(7)?,
        ended_at: row.get(8)?,
        checks: row.get(9)?,
        learned: row.get(10)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_answer_beside_a_tick_in_the_plan_is_not_lost() {
        let call = |name: &str| vec![json!({ "function": { "name": name, "arguments": {} } })];
        let table = "| R-01 | p. 7 |\n".repeat(40);
        let told = told_beside(&format!("<think>so</think>\n\n{table}"), &call("set_tasks"), None);
        assert_eq!(told.as_deref(), Some(table.trim()));
        assert_eq!(told_beside("Done with the plan.", &call("set_tasks"), told.clone()), told, "a remark does not replace it");
        assert_eq!(told_beside(&table, &call("read_document"), told.clone()), None, "the work goes on");
        assert_eq!(with_told("<think>x</think>\n\nSee above.", told.clone()), format!("<think>x</think>\n\n{}\n\nSee above.", table.trim()));
        assert_eq!(with_told("See above.", told.clone()), format!("{}\n\nSee above.", table.trim()));
        assert_eq!(with_told(&table, told), table, "it said it all again");
        assert_eq!(with_told("Hello", None), "Hello");
    }

    #[test]
    fn too_long_is_known_in_the_words_of_each_server() {
        for e in [
            "the request exceeds the available context size, try increasing it",
            "exceed_context_size_error",
            "This model's maximum context length is 8192 tokens. However, you requested 9000 tokens",
            "Trying to keep the first 9000 tokens when context the overflows. Load the model with a larger context length",
        ] {
            assert!(is_too_long(e), "{e}");
        }
        assert!(!is_too_long("error sending request for url") && !is_too_long("model not found"));
    }

    #[test]
    fn a_folder_brings_its_reading_tools_and_no_folder_drops_the_writing_ones() {
        let dir = std::env::temp_dir().to_string_lossy().into_owned();
        let has = |names: &[String], t: &str| names.iter().any(|n| n == t);

        let mut names = vec!["edit_file".to_string()];
        add_standing_tools(&mut names, &ToolContext::with_root(Some(dir)), true, false, false);
        assert!(has(&names, "read_file") && has(&names, "edit_file") && has(&names, "memory_append"));
        assert!(!has(&names, "read_link"), "no web without the web switch");

        let mut names = vec!["edit_file".to_string(), "web_search".to_string()];
        add_standing_tools(&mut names, &ToolContext::with_root(None), false, false, false);
        assert!(!has(&names, "edit_file") && !has(&names, "read_file") && !has(&names, "memory_append"));
        assert!(has(&names, "web_search") && has(&names, "read_link") && has(&names, "write_draft"));

        let mut names = vec!["web_search".to_string(), "memory_append".to_string()];
        add_standing_tools(&mut names, &ToolContext::with_root(None), true, true, false);
        assert!(has(&names, "web_search") && !has(&names, "write_draft") && !has(&names, "memory_append"));
    }

    fn lines(acc: &mut StreamAccumulator, raw: &[&str]) -> String {
        use crate::core::provider::{ollama::Ollama, Crumbs, Provider};
        let mut crumbs = Crumbs::default();
        raw.iter().filter_map(|l| acc.push(Ollama.line(l, &mut crumbs).unwrap()?)).collect()
    }

    #[test]
    fn plain_content_streams_through_unchanged() {
        let mut acc = StreamAccumulator::default();
        let streamed = lines(
            &mut acc,
            &[
                r#"{"message":{"role":"assistant","content":"Hello"}}"#,
                r#"{"message":{"role":"assistant","content":" world"},"done":true,"done_reason":"stop","prompt_eval_count":11,"eval_count":2}"#,
            ],
        );
        assert_eq!(streamed, "Hello world");
        let reply = acc.finish();
        assert_eq!(reply.display, "Hello world");
        assert_eq!(reply.prompt_tokens, Some(11));
        assert_eq!(reply.eval_tokens, Some(2));
        assert_eq!(reply.done_reason.as_deref(), Some("stop"));
        assert!(reply.tool_calls.is_empty());
    }

    #[test]
    fn reasoning_is_wrapped_and_closed_before_the_answer() {
        let mut acc = StreamAccumulator::default();
        lines(
            &mut acc,
            &[
                r#"{"message":{"thinking":"Let me check."}}"#,
                r#"{"message":{"thinking":" Still checking."}}"#,
                r#"{"message":{"content":"The answer is 7."},"done":true,"done_reason":"stop"}"#,
            ],
        );
        let reply = acc.finish();
        assert_eq!(
            reply.display,
            "<think>\nLet me check. Still checking.\n</think>\n\nThe answer is 7."
        );
    }

    #[test]
    fn a_stream_that_ends_inside_reasoning_still_closes_the_tag() {
        // This is the shape of the bug the Phase 0 gate hit: all of the output
        // budget went to reasoning and no answer ever arrived.
        let mut acc = StreamAccumulator::default();
        lines(
            &mut acc,
            &[
                r#"{"message":{"thinking":"The user is asking"}}"#,
                r#"{"message":{"content":""},"done":true,"done_reason":"length","eval_count":32}"#,
            ],
        );
        let reply = acc.finish();
        assert!(reply.display.starts_with("<think>\n"));
        assert!(
            reply.display.ends_with("</think>\n"),
            "an unclosed think tag would make the UI render the rest of the chat as reasoning"
        );
        // And the loop can see it was cut off rather than empty.
        assert_eq!(reply.done_reason.as_deref(), Some("length"));
    }

    #[test]
    fn tool_calls_are_collected() {
        let mut acc = StreamAccumulator::default();
        lines(
            &mut acc,
            &[
                r#"{"message":{"content":"","tool_calls":[{"function":{"name":"list_dir","arguments":{"path":"."}}}]},"done":true,"done_reason":"stop"}"#,
            ],
        );
        let reply = acc.finish();
        assert_eq!(reply.tool_calls.len(), 1);
        assert_eq!(reply.tool_calls[0]["function"]["name"], "list_dir");
    }

    #[test]
    fn malformed_lines_are_skipped_not_fatal() {
        let mut acc = StreamAccumulator::default();
        let streamed = lines(
            &mut acc,
            &[
                "not json at all",
                "{\"half\": ",
                r#"{"message":{"content":"fine"},"done":true}"#,
            ],
        );
        assert_eq!(streamed, "fine");
    }

    #[test]
    fn arguments_sent_as_a_json_string_are_accepted() {
        // Some models return arguments as a string rather than an object.
        let call = json!({"function":{"name":"read_file","arguments":"{\"path\":\"src/main.rs\"}"}});
        assert_eq!(normalise_arguments(&call)["path"], "src/main.rs");

        let call = json!({"function":{"name":"read_file","arguments":{"path":"a.txt"}}});
        assert_eq!(normalise_arguments(&call)["path"], "a.txt");

        // Nonsense becomes an empty object, so the tool reports a missing
        // argument instead of the run dying.
        let call = json!({"function":{"name":"read_file","arguments":42}});
        assert_eq!(normalise_arguments(&call), json!({}));
        let call = json!({"function":{"name":"read_file"}});
        assert_eq!(normalise_arguments(&call), json!({}));
    }

    #[tokio::test]
    async fn a_silent_model_can_still_be_stopped() {
        // The model says nothing at all, as it does while it writes a draft.
        let cancel = Arc::new(AtomicBool::new(false));
        let flag = cancel.clone();
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            flag.store(true, Ordering::SeqCst);
        });
        let silent = std::future::pending::<()>();
        let out = tokio::time::timeout(std::time::Duration::from_secs(2), or_cancelled(&cancel, silent)).await;
        assert_eq!(out, Ok(None), "stop did not get through while the model was silent");

        let going = AtomicBool::new(false);
        assert_eq!(or_cancelled(&going, async { 7 }).await, Some(7));
    }

    #[test]
    fn the_registry_tracks_and_cancels_a_run() {
        let reg = RunRegistry::default();
        let flag = reg.register("r1");
        assert!(!flag.load(Ordering::SeqCst));
        assert_eq!(reg.active(), vec!["r1".to_string()]);

        assert!(reg.cancel("r1"));
        assert!(flag.load(Ordering::SeqCst), "the loop reads this flag to stop");

        // Cancelling something that is not running is reported, not an error.
        assert!(!reg.cancel("nope"));

        reg.done("r1");
        assert!(reg.active().is_empty());
    }

    #[test]
    fn the_cap_stops_a_runaway_loop() {
        // This is the bug that was in ChatPage.tsx: the loop recursed with no
        // limit, so a model that kept asking for tools ran until noticed.
        assert_eq!(gate(0, 4, false), Gate::Proceed);
        assert_eq!(gate(2, 4, false), Gate::Proceed);
        // The last one is for the answer, so that a long search never ends in silence.
        assert_eq!(gate(3, 4, false), Gate::Last);
        assert_eq!(gate(4, 4, false), Gate::Capped);
        assert_eq!(gate(99, 4, false), Gate::Capped);
        assert!(cap_message(4).contains("4 steps"));
        assert!(answer_now(false, "").contains("used all your steps") && !answer_now(false, "").contains("You have read"));
        assert!(answer_now(true, "\"M.pdf\": pages 1-4 of 9.").contains("pages 1-4 of 9. If the question needs"));
    }

    #[test]
    fn cancel_stops_the_loop_and_outranks_the_cap() {
        assert_eq!(gate(0, 4, true), Gate::Cancelled);
        // Even at the cap, a cancelled run is reported as cancelled, because
        // that is what the user did.
        assert_eq!(gate(4, 4, true), Gate::Cancelled);
    }

    #[test]
    fn a_cap_of_zero_cannot_run_forever() {
        assert_eq!(gate(0, 0, false), Gate::Capped);
    }

    #[test]
    fn a_reply_with_no_tool_calls_finishes_the_run() {
        assert_eq!(after_reply(false, false, false), AfterReply::Stop("done"));
        assert_eq!(after_reply(false, false, true), AfterReply::RunTools);
    }

    #[test]
    fn a_truncated_reply_fails_the_run_even_with_tool_calls() {
        // done_reason "length" is never an answer. Carrying on from a cut-off
        // reply would act on half a thought.
        assert_eq!(after_reply(false, true, false), AfterReply::Stop("failed"));
        assert_eq!(after_reply(false, true, true), AfterReply::Stop("failed"));
    }

    #[test]
    fn cancelling_mid_reply_reports_cancelled_not_failed() {
        // Partial output is saved before this decision is taken, so the user
        // keeps the work either way.
        assert_eq!(after_reply(true, false, false), AfterReply::Stop("cancelled"));
        assert_eq!(after_reply(true, true, true), AfterReply::Stop("cancelled"));
    }

}
