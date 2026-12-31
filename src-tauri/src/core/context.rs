//! The context assembler.
//!
//! Before this, the prompt was built in TypeScript by gluing strings together
//! and then calling `.slice()` on the result when it got too long. That has
//! three faults, and all three are fixed here:
//!
//! 1. **`slice` cuts by character, in the middle of whatever happens to be
//!    last.** Half a file, half a sentence. The model cannot tell that
//!    something was cut, so it answers as if the half-sentence were the whole
//!    truth.
//! 2. **The budget was a guess**: 4 characters per token, against a measured
//!    3.22 for this model. That under-counts tokens by about 24%, always in
//!    the direction that overflows the window.
//! 3. **Nothing reported what went in.** A bad answer could not be traced
//!    back to a prompt that was missing the one file that mattered.
//!
//! The rule here is: **a section is either in whole, or out and named.** No
//! section is ever half included, except the conversation itself, which is
//! trimmed a whole message at a time from the oldest end.

use crate::core::run::ChatMessage;
use crate::core::{blocks, calibration, docs};
use crate::db::Database;
use serde::{Deserialize, Serialize};

/// How much of the window to keep back for the model's own answer.
///
/// A thinking model spends this budget on hidden reasoning before it writes a
/// single visible word, which the Phase 0 gate found out the hard way: with
/// too small an allowance the call returns empty content and
/// `done_reason: "length"`, with no error anywhere. A quarter of the window
/// is enough for a long answer with reasoning in front of it.
pub const OUTPUT_RESERVE: f64 = 0.25;

/// What the prompt may take of a window.
pub fn budget_of(num_ctx: usize) -> usize {
    (num_ctx as f64 * (1.0 - OUTPUT_RESERVE)) as usize
}

/// What a section is, in the order it is offered the budget.
///
/// Order is priority. The list is deliberately short, and the reasoning for
/// the order is: identity first, because it changes how everything else is
/// read; then memory, which is small, fixed, and the whole point of this
/// phase; then what the user told this project to do; then the conversation,
/// which is what they are actually looking at; then reference material, which
/// is the largest and the least missed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    /// The tool definitions. Not part of the system text, but Ollama puts them
    /// in the prompt all the same, so they are paid for first and never cut:
    /// the user switched those tools on.
    Tools,
    Persona,
    Memory,
    /// The start of this chat in short, when it no longer fits whole.
    Recap,
    /// The plan for this chat, which the harness owns and the model is shown
    /// every step. Near the front on purpose: a plan the model cannot see is
    /// the same as no plan, so it is never the section that gets cut.
    Tasks,
    /// What this chat found out, and which pages it has read. After the plan,
    /// because the pages themselves are gone.
    WorkNotes,
    /// The drafts linked to this chat, and the whole text of the open one.
    /// Right after the plan: a draft the model is asked to change but cannot
    /// see is a draft it will rewrite from memory.
    Drafts,
    ProjectInstructions,
    /// How this project checks itself, read from its own `package.json` and
    /// `Cargo.toml`. Only present when the run can change files.
    ProjectChecks,
    /// What earlier chats said about the things the question names.
    Graph,
    /// What each file in the project defines, and on which line. Only present
    /// when the run has file tools to act on it with.
    CodeMap,
    Conversation,
    /// Passages found in the documents by searching for the question.
    Documents,
    Files,
    EarlierSessions,
}

impl Kind {
    pub fn label(&self) -> &'static str {
        match self {
            Kind::Tools => "tool definitions",
            Kind::Persona => "persona",
            Kind::Memory => "your notes",
            Kind::Recap => "summary of the older messages",
            Kind::Tasks => "task list",
            Kind::WorkNotes => "work notes",
            Kind::Drafts => "drafts",
            Kind::ProjectInstructions => "workspace instructions",
            Kind::ProjectChecks => "checks for this workspace",
            Kind::Graph => "links from earlier chats",
            Kind::CodeMap => "code map",
            Kind::Conversation => "conversation",
            Kind::Documents => "document passages",
            Kind::Files => "workspace files",
            Kind::EarlierSessions => "earlier chats here",
        }
    }
}

/// One candidate piece of the prompt.
#[derive(Debug, Clone)]
pub struct Section {
    pub kind: Kind,
    pub text: String,
}

/// What the assembler decided about one section. This is what the UI shows
/// and what gets written to `context_reports`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SectionReport {
    pub kind: Kind,
    pub label: String,
    pub included: bool,
    pub tokens: usize,
    /// Present only when the section did not make it in.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dropped_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContextReport {
    pub budget_tokens: usize,
    pub used_tokens: usize,
    pub chars_per_token: f64,
    pub sections: Vec<SectionReport>,
    /// How many of the conversation's oldest messages were left out.
    pub messages_dropped: usize,
    /// Budget minus what was used, carried so the UI shows the assembler's
    /// own number rather than one of its own.
    pub free_tokens: usize,
}

/// Everything the assembler needs, gathered by the caller.
#[derive(Clone)]
pub struct Inputs {
    pub num_ctx: usize,
    pub model_id: String,
    pub scope: String,
    /// Nothing the app knows about the person goes in.
    pub incognito: bool,
    /// The tool definitions exactly as they will be sent, or empty.
    pub tools: String,
    pub persona: Option<String>,
    /// The start of this chat in short. The messages it stands for are not in
    /// `messages`.
    pub recap: Option<String>,
    /// What earlier chats said about the things the question names.
    pub graph: Option<String>,
    /// The plan for this chat, already rendered. Short by construction: at
    /// most twenty lines of at most two hundred characters.
    pub tasks: Option<String>,
    /// The work notes and the reading list, already rendered to their share.
    pub work: Option<String>,
    /// The drafts linked to this chat and the open one's latest version.
    /// Rendered inside the assembler, to the room that is left, like the map.
    pub drafts: Option<crate::core::drafts::ChatDrafts>,
    pub project_instructions: Option<String>,
    /// How the project checks itself, when the run can change files.
    pub project_checks: Option<String>,
    /// The code map, when the run has file tools to act on it with.
    ///
    /// The map itself, not rendered text. How much of it fits is only known
    /// once the sections above it have been paid for, so the assembler
    /// renders it to the room that is actually left. Handing it a string
    /// meant guessing a size in advance, and the first guess was far too
    /// small: a real repository came through as a list of file names with no
    /// definitions, which sent the model back to searching the files.
    pub code_map: Option<crate::core::map::CodeMap>,
    /// What was asked, so a map that must be trimmed keeps the files it is
    /// about.
    pub question: String,
    /// Passages from the documents, best first.
    pub documents: Vec<crate::core::docs::Hit>,
    /// The search ran over at least one document and nothing was close.
    pub documents_no_match: bool,
    /// Why the document search could not run, when it failed.
    pub documents_error: Option<String>,
    /// The project files that go in whole, page by page.
    pub files: Vec<crate::core::docs::Hit>,
    pub earlier_sessions: Vec<(String, String)>,
    pub messages: Vec<ChatMessage>,
}

pub struct Assembled {
    pub system: Option<String>,
    /// The sections `system` was joined from, in order, so the ones that
    /// change during a run can be read again (`system_with`).
    parts: Vec<Section>,
    /// The room a drafts section may take on a later step: what it took
    /// here, plus what was left free.
    drafts_room: usize,
    /// The room the conversation has, in tokens, at the first step.
    pub chat_room: usize,
    /// What the tool definitions take.
    tool_tokens: usize,
    pub messages: Vec<ChatMessage>,
    pub report: ContextReport,
    /// How many of the document passages made it into the prompt: the first
    /// this many, since the weakest are cut first.
    pub documents_kept: usize,
    /// How many pages of project files made it in. All of them or none: a file
    /// goes in whole or not at all. Their source numbers follow the passages'.
    pub files_kept: usize,
}

impl Assembled {
    /// The system text for a later step of the run, with the task list and
    /// the drafts read again: the model changes both mid-run, and a plan or
    /// a draft shown as it was before the change is worse than none. All
    /// else stays as measured at the start.
    ///
    /// ponytail: a task list that grows mid-run is not re-budgeted; it is
    /// twenty short lines at most. The drafts section is rendered to the room
    /// it had, and says so when its text no longer fits.
    pub fn system_with(&self, tasks: Option<&str>, work: Option<&str>, drafts: Option<&crate::core::drafts::ChatDrafts>) -> Option<String> {
        let mut parts: Vec<Section> =
            self.parts.iter().filter(|s| !matches!(s.kind, Kind::Tasks | Kind::WorkNotes | Kind::Drafts)).cloned().collect();
        let mut put = |kind: Kind, text: String| {
            let at = parts.iter().position(|p| p.kind > kind).unwrap_or(parts.len());
            parts.insert(at, Section { kind, text });
        };
        if let Some(t) = tasks.map(str::trim).filter(|t| !t.is_empty()) {
            put(Kind::Tasks, t.to_string());
        }
        if let Some(w) = work {
            put(Kind::WorkNotes, w.to_string());
        }
        if let Some(text) = drafts.and_then(|(linked, open)| crate::core::drafts::render(linked, open.as_ref(), self.drafts_room)) {
            put(Kind::Drafts, text);
        }
        if parts.is_empty() {
            None
        } else {
            Some(parts.iter().map(|s| s.text.as_str()).collect::<Vec<_>>().join("\n\n"))
        }
    }

    /// The room the conversation has next to this system text, in a window of
    /// this size.
    pub fn room_beside(&self, system: Option<&str>, num_ctx: usize) -> usize {
        let r = &self.report;
        budget_of(num_ctx).saturating_sub(self.tool_tokens + system.map_or(0, |s| tokens_for(s, r.chars_per_token)))
    }

    /// The report as it is at a later step, so the page meter moves with the
    /// work and does not show the first step for an hour.
    pub fn report_now(&self, system: Option<&str>, work: Option<&str>, history: &[ChatMessage]) -> ContextReport {
        let mut r = self.report.clone();
        let cpt = r.chars_per_token;
        let mut set = |kind: Kind, tokens: usize| match r.sections.iter_mut().find(|s| s.kind == kind) {
            Some(s) => s.tokens = tokens,
            None if tokens > 0 => r.sections.push(SectionReport { kind, label: kind.label().into(), included: true, tokens, dropped_reason: None }),
            None => {}
        };
        let chat = chat_tokens(history, cpt);
        set(Kind::Conversation, chat);
        set(Kind::WorkNotes, work.map_or(0, |w| tokens_for(w, cpt)));
        r.used_tokens = self.tool_tokens + system.map_or(0, |s| tokens_for(s, cpt)) + chat;
        r.free_tokens = r.budget_tokens.saturating_sub(r.used_tokens);
        r
    }
}

fn tokens_for(text: &str, chars_per_token: f64) -> usize {
    (text.chars().count() as f64 / chars_per_token).ceil() as usize
}

/// What one attached picture costs. Pictures were counted as nothing, so a
/// chat with a few of them overflowed the window without a word (T2.18).
///
/// Measured on `qwen3.8:27b`, 2026-12-22: a token for each 32 by 32 pixels, and
/// never more than about 4000. 1280x800 cost 1002, 1920x1080 2042, 3000x4000 4017.
fn image_tokens(base64_image: &str) -> usize {
    const MOST: usize = 4096;
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(base64_image)
        .ok()
        .and_then(|b| image_size(&b))
        .map_or(MOST, |(w, h)| (w * h / 1024 + 32).min(MOST))
}

/// Width and height from the header of a PNG or a JPEG. Other kinds are
/// counted at the most a picture can cost.
fn image_size(b: &[u8]) -> Option<(usize, usize)> {
    if b.starts_with(b"\x89PNG") {
        let n = |at: usize| b.get(at..at + 4).map(|x| u32::from_be_bytes([x[0], x[1], x[2], x[3]]) as usize);
        return Some((n(16)?, n(20)?));
    }
    if !b.starts_with(&[0xFF, 0xD8]) {
        return None;
    }
    let n = |at: usize| b.get(at..at + 2).map(|x| u16::from_be_bytes([x[0], x[1]]) as usize);
    let mut at = 2;
    loop {
        let marker = *b.get(at + 1)?;
        // C0 to CF start the picture itself, but for three that are tables.
        if (0xC0..=0xCF).contains(&marker) && ![0xC4, 0xC8, 0xCC].contains(&marker) {
            return Some((n(at + 7)?, n(at + 5)?));
        }
        at += 2 + n(at + 2)?.max(2);
    }
}

pub fn message_tokens(m: &ChatMessage, chars_per_token: f64) -> usize {
    let pictures = m.images.iter().flatten().map(|i| image_tokens(i)).sum::<usize>();
    // The words of a call are in the prompt too, and a call can hold a draft.
    let calls = m.tool_calls.as_ref().map_or(0, |c| tokens_for(&c.to_string(), chars_per_token));
    tokens_for(&m.content, chars_per_token) + pictures + calls
}

pub fn chat_tokens(messages: &[ChatMessage], chars_per_token: f64) -> usize {
    messages.iter().map(|m| message_tokens(m, chars_per_token)).sum()
}

/// The project files section, with each page numbered as a source.
///
/// T9.24: a file sent whole used to go in under a plain `## name`, with no
/// number, while the model was told to cite everything it used and to invent
/// nothing. So citing a file it really had been given came back to the reader
/// as an invented source.
fn render_files(files: &[docs::Hit]) -> String {
    let mut out = format!(
        "# Workspace files\nThese files were added to this workspace and are here in full. {}\n",
        docs::CITE_RULE
    );
    for f in files {
        out.push('\n');
        out.push_str(&docs::entry(f));
    }
    out
}

/// Build the prompt.
pub fn assemble(db: &Database, input: Inputs) -> Assembled {
    let cpt = calibration::chars_per_token(db, &input.model_id);
    let budget = budget_of(input.num_ctx);

    // Gather the candidates, in priority order.
    let mut candidates: Vec<Section> = Vec::new();

    if let Some(p) = input.persona.as_ref().filter(|p| !p.trim().is_empty()) {
        candidates.push(Section { kind: Kind::Persona, text: p.trim().to_string() });
    }

    if let Some(bs) = (!input.incognito).then(|| blocks::load(db, &input.scope).ok()).flatten() {
        if let Some(text) = blocks::render(&bs) {
            candidates.push(Section { kind: Kind::Memory, text });
        }
    }

    if let Some(r) = input.recap.as_ref().filter(|r| !r.trim().is_empty()) {
        candidates.push(Section {
            kind: Kind::Recap,
            text: format!("# Earlier in this chat\nThe older messages no longer fit. This is what they said.\n{}", r.trim()),
        });
    }

    if let Some(t) = input.tasks.as_ref().filter(|t| !t.trim().is_empty()) {
        candidates.push(Section { kind: Kind::Tasks, text: t.trim().to_string() });
    }

    if let Some(text) = input.work {
        candidates.push(Section { kind: Kind::WorkNotes, text });
    }

    let drafts = input.drafts.filter(|(linked, _)| !linked.is_empty());
    if drafts.is_some() {
        // The text is filled in below, once the room is known.
        candidates.push(Section { kind: Kind::Drafts, text: String::new() });
    }

    if let Some(i) = input.project_instructions.as_ref().filter(|p| !p.trim().is_empty()) {
        candidates.push(Section {
            kind: Kind::ProjectInstructions,
            text: format!("# Workspace\n{}", i.trim()),
        });
    }

    if let Some(text) = input.project_checks.as_ref().filter(|c| !c.trim().is_empty()) {
        candidates.push(Section {
            kind: Kind::ProjectChecks,
            text: text.trim().to_string(),
        });
    }

    if let Some(g) = input.graph.as_ref().filter(|g| !g.trim().is_empty()) {
        candidates.push(Section { kind: Kind::Graph, text: g.trim().to_string() });
    }

    // Before the passages, and deliberately.
    //
    // A map exists only when the project has a folder of code, so a project
    // of documents alone has none and loses nothing here. When a project has
    // both, the folder is the code, and knowing where things are is what
    // answers a question about it. The map also takes a share of the room
    // rather than all of it, so the passages keep a foothold, and both
    // sections shrink by degrees instead of vanishing.
    //
    // Measured the other way round: with the passages first, the map was cut
    // to file names with no definitions, and the model went back to searching
    // the files one by one. Four steps instead of one.
    let code_map = input.code_map;
    if code_map.as_ref().is_some_and(|m| !m.files.is_empty()) {
        // The text is filled in below, once the room is known.
        candidates.push(Section {
            kind: Kind::CodeMap,
            text: String::new(),
        });
    }

    let hits = input.documents;
    if !hits.is_empty() {
        candidates.push(Section { kind: Kind::Documents, text: docs::render(&hits) });
    }

    if !input.files.is_empty() {
        // Rendered again inside the loop, once the passages have taken their
        // numbers: a file is a source too, and its number follows theirs.
        candidates.push(Section {
            kind: Kind::Files,
            text: render_files(&input.files),
        });
    }

    if !input.earlier_sessions.is_empty() {
        let body = input
            .earlier_sessions
            .iter()
            .map(|(title, summary)| format!("- {}: {}", title, summary.trim()))
            .collect::<Vec<_>>()
            .join("\n");
        candidates.push(Section {
            kind: Kind::EarlierSessions,
            text: format!("# Earlier chats in this workspace\n{}", body),
        });
    }

    // Fill the budget. The conversation is handled separately, because it is
    // the one thing that may be partly included.
    let mut used = 0usize;
    let mut reports: Vec<SectionReport> = Vec::new();
    let mut kept: Vec<Section> = Vec::new();
    let mut documents_kept = 0;
    let mut files_kept = 0;

    if !input.tools.is_empty() {
        used = tokens_for(&input.tools, crate::core::TOOL_CHARS_PER_TOKEN);
        reports.push(SectionReport {
            kind: Kind::Tools,
            label: Kind::Tools.label().to_string(),
            included: true,
            tokens: used,
            dropped_reason: None,
        });
    }

    // The conversation's share is reserved before the optional material gets
    // a look in. Without this, a large set of project files could push out the
    // question the user just asked, which is never the right trade.
    let conversation_floor = budget / 2;

    for mut s in candidates {
        let mut cost = tokens_for(&s.text, cpt);
        let room = budget.saturating_sub(used + conversation_floor);
        // Passages are ranked, so when they do not all fit, the weakest go
        // first rather than the whole section.
        let mut cut = 0;
        // The map is rendered to the room that is left, so it always fits and
        // is never dropped whole. `render` keeps every file name and trims
        // only the symbol lists, so the model is never told a file does not
        // exist.
        //
        // The whole room, which is not as greedy as it sounds: the map is
        // bounded by the project and takes only what its files need, where
        // the passages would expand to fill anything offered. On a repository
        // small enough, both fit.
        //
        // Measured on this one, which is not: at three quarters of the room
        // the map lost the file the question was about and the model went
        // back to searching; at the full room it answered in one step with no
        // tool call at all. The passages are ranked and drop their weakest
        // one at a time, so they fail softly. The map does not: a map missing
        // the one file that matters is a map nobody can use.
        if s.kind == Kind::CodeMap {
            if let Some(m) = code_map.as_ref() {
                let chars = (room as f64 * cpt) as usize;
                s.text = crate::core::map::render(m, chars, &input.question).unwrap_or_default();
                cost = tokens_for(&s.text, cpt);
            }
        }
        if s.kind == Kind::Drafts {
            if let Some((linked, open)) = drafts.as_ref() {
                let chars = (room as f64 * cpt) as usize;
                s.text = crate::core::drafts::render(linked, open.as_ref(), chars).unwrap_or_default();
                cost = tokens_for(&s.text, cpt);
            }
        }
        if s.kind == Kind::Documents {
            let mut n = hits.len();
            while cost > room && n > 1 {
                n -= 1;
                s.text = docs::render(&hits[..n]);
                cost = tokens_for(&s.text, cpt);
            }
            cut = hits.len() - n;
        }
        if cost <= room {
            if s.kind == Kind::Documents {
                documents_kept = hits.len() - cut;
            }
            if s.kind == Kind::Files {
                files_kept = input.files.len();
            }
            if cut > 0 {
                reports.push(SectionReport {
                    kind: s.kind,
                    label: s.kind.label().to_string(),
                    included: true,
                    tokens: cost,
                    dropped_reason: Some(match cut {
                        1 => "1 weaker passage left out to fit".to_string(),
                        n => format!("{} weaker passages left out to fit", n),
                    }),
                });
                used += cost;
                kept.push(s);
                continue;
            }
            used += cost;
            reports.push(SectionReport {
                kind: s.kind,
                label: s.kind.label().to_string(),
                included: true,
                tokens: cost,
                dropped_reason: None,
            });
            kept.push(s);
        } else {
            reports.push(SectionReport {
                kind: s.kind,
                label: s.kind.label().to_string(),
                included: false,
                tokens: cost,
                dropped_reason: Some(format!(
                    "needs {} tokens, {} free once the conversation is kept whole",
                    cost, room
                )),
            });
        }
    }

    // Without this note a model with no passages tells the user it cannot
    // see their documents, which is wrong and sends them looking for a fault
    // in the wrong place (R1.29). It is a few lines, so it is always kept.
    let mut failure_note = None;
    if let Some(e) = input.documents_error {
        let note = format!(
            "# Documents\nThe search of this chat's documents failed just now ({}), so no passages are included. \
             Tell the user plainly that the documents could not be searched this time and that asking again may work. \
             Do not say that you cannot see or access their documents.",
            e
        );
        used += tokens_for(&note, cpt);
        reports.push(SectionReport {
            kind: Kind::Documents,
            label: Kind::Documents.label().to_string(),
            included: false,
            tokens: 0,
            dropped_reason: Some(format!("the document search failed: {}", e)),
        });
        failure_note = Some(note);
    }

    // T9.25. An empty search used to leave no trace, so the model answered
    // from what it knew and the reader could not tell.
    if input.documents_no_match {
        let note = "# Documents\nThe documents of this chat were searched for this message, and no passage in them \
             is close to it. If the message asks about the documents, look once more with the document tools in \
             other words. If nothing turns up, say plainly that the documents do not cover it, and mark anything you \
             add from your own knowledge as not from them."
            .to_string();
        used += tokens_for(&note, cpt);
        reports.push(SectionReport {
            kind: Kind::Documents,
            label: Kind::Documents.label().to_string(),
            included: false,
            tokens: 0,
            dropped_reason: Some("nothing in the documents is close to this message".into()),
        });
        failure_note = Some(note);
    }

    let mut parts = kept;
    if let Some(note) = failure_note {
        parts.push(Section { kind: Kind::Documents, text: note });
    }
    let system = if parts.is_empty() {
        None
    } else {
        Some(parts.iter().map(|s| s.text.as_str()).collect::<Vec<_>>().join("\n\n"))
    };
    let drafts_chars: usize = parts.iter().filter(|s| s.kind == Kind::Drafts).map(|s| s.text.chars().count()).sum();

    // Trim the conversation from the oldest end until it fits.
    let room_for_chat = budget.saturating_sub(used);
    let mut chat = input.messages;
    if let Some((linked, Some(open))) = drafts.as_ref() {
        let title = linked.iter().find(|d| d.id == open.draft_id).map(|d| d.title.as_str()).unwrap_or("");
        // The person's latest message, not the last one: after a tool call
        // the last message is the tool's result, and the note must stay put
        // on every step of the run.
        let theirs = chat.iter_mut().rev().find(|m| m.role == "user");
        let mine = (open.made_by == "you").then(|| crate::core::drafts::last_by_model(db, &open.draft_id)).flatten();
        if let (Some(note), Some(m)) = (crate::core::drafts::person_note(title, open, mine.as_deref()), theirs) {
            m.content.push_str(&note);
        }
    }
    let (messages, dropped) = trim_messages(chat, room_for_chat, cpt);
    let chat_tokens = chat_tokens(&messages, cpt);
    used += chat_tokens;

    reports.push(SectionReport {
        kind: Kind::Conversation,
        label: Kind::Conversation.label().to_string(),
        included: true,
        tokens: chat_tokens,
        dropped_reason: if dropped > 0 {
            Some(format!("{} older messages left out to fit", dropped))
        } else {
            None
        },
    });

    Assembled {
        system,
        parts,
        chat_room: room_for_chat,
        tool_tokens: if input.tools.is_empty() { 0 } else { tokens_for(&input.tools, crate::core::TOOL_CHARS_PER_TOKEN) },
        drafts_room: drafts_chars + (budget.saturating_sub(used) as f64 * cpt) as usize,
        messages,
        documents_kept,
        files_kept,
        report: ContextReport {
            budget_tokens: budget,
            used_tokens: used,
            chars_per_token: cpt,
            sections: reports,
            messages_dropped: dropped,
            free_tokens: budget.saturating_sub(used),
        },
    }
}

/// Keep the newest messages that fit.
///
/// The last message is always kept, however long it is. It is the thing the
/// user just asked, and a prompt without it is not a smaller prompt, it is the
/// wrong prompt.
///
/// A `tool` message is never kept without the assistant message that asked for
/// it. Ollama rejects an orphan tool result, so a trim that split the pair
/// would turn a long chat into a hard error.
fn trim_messages(messages: Vec<ChatMessage>, room: usize, cpt: f64) -> (Vec<ChatMessage>, usize) {
    let start = first_that_fits(&messages, room, cpt);
    (messages[start..].to_vec(), start)
}

/// Where the newest messages that fit begin. See `trim_messages`.
pub fn first_that_fits(messages: &[ChatMessage], room: usize, cpt: f64) -> usize {
    if messages.is_empty() {
        return 0;
    }

    let costs: Vec<usize> = messages.iter().map(|m| message_tokens(m, cpt)).collect();
    let total: usize = costs.iter().sum();
    if total <= room {
        return 0;
    }

    // Walk back from the newest, taking what fits.
    let mut start = messages.len() - 1;
    let mut running = costs[start];
    while start > 0 {
        let next = start - 1;
        if running + costs[next] > room {
            break;
        }
        running += costs[next];
        start = next;
    }

    // Never begin on a tool result whose request has just been cut away.
    while start < messages.len() && messages[start].role == "tool" {
        start += 1;
    }

    start
}

/// Save what was decided, so a bad answer can be traced to its prompt.
pub fn save_report(db: &Database, run_id: &str, report: &ContextReport) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT OR REPLACE INTO context_reports
           (run_id, budget_tokens, used_tokens, report, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        rusqlite::params![
            run_id,
            report.budget_tokens as i64,
            report.used_tokens as i64,
            serde_json::to_string(report).map_err(|e| e.to_string())?,
            crate::core::now_rfc3339(),
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// The report of a session's most recent run, if it has one.
pub fn latest_report(db: &Database, session_id: &str) -> Result<Option<ContextReport>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let row = conn.query_row(
        "SELECT c.report FROM context_reports c JOIN runs r ON r.id = c.run_id
         WHERE r.session_id = ?1 ORDER BY r.started_at DESC, c.created_at DESC LIMIT 1",
        rusqlite::params![session_id],
        |r| r.get::<_, String>(0),
    );
    match row {
        Ok(text) => serde_json::from_str(&text).map(Some).map_err(|e| e.to_string()),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Database {
        Database::new(":memory:").unwrap()
    }

    fn msg(role: &str, content: &str) -> ChatMessage {
        ChatMessage::new(role, content)
    }

    fn pf(name: &str, text: String) -> docs::Hit {
        docs::Hit { n: 0, object_id: "o".into(), file: name.into(), page: 0, heading: None, text }
    }

    fn base(num_ctx: usize) -> Inputs {
        Inputs {
            num_ctx,
            model_id: "test-model".into(),
            scope: String::new(),
            incognito: false,
            tools: String::new(),
            persona: None,
            recap: None,
            graph: None,
            tasks: None,
            work: None,
            drafts: None,
            project_instructions: None,
            project_checks: None,
            code_map: None,
            question: String::new(),
            documents: vec![],
            documents_no_match: false,
            documents_error: None,
            files: vec![],
            earlier_sessions: vec![],
            messages: vec![msg("user", "Hello.")],
        }
    }

    #[test]
    fn the_arguments_of_a_call_take_room_too() {
        let mut m = msg("assistant", "");
        assert_eq!(message_tokens(&m, 4.0), 0);
        m.tool_calls = Some(serde_json::json!([{ "function": { "name": "write_draft", "arguments": { "text": "x".repeat(4000) } } }]));
        assert!(message_tokens(&m, 4.0) > 1000);
    }

    #[test]
    fn work_notes_stand_after_the_plan_and_take_room_from_the_chat() {
        let mut i = base(32768);
        i.tasks = Some("[ ] Read it".into());
        i.work = Some("# Work notes of this chat\n- One [1]".into());
        i.project_instructions = Some("Be short.".into());
        let out = assemble(&db(), i);
        let now = out.system_with(Some("[x] Read it"), Some(&"- note ".repeat(1000)), None).unwrap();
        assert!(now.find("[x] Read it") < now.find("- note") && now.find("- note") < now.find("Be short."), "{now}");
        assert!(out.room_beside(Some(&now), 32768) + 1500 < out.room_beside(out.system.as_deref(), 32768));
        let r = out.report_now(Some(&now), Some("- note"), &[msg("user", &"x".repeat(4000))]);
        assert!(r.used_tokens > 2500 && r.free_tokens + r.used_tokens == r.budget_tokens);
    }

    #[test]
    fn a_picture_costs_room() {
        let mut i = base(32768);
        i.messages[0].images = Some(vec!["b64".into()]);
        assert!(assemble(&db(), i).report.used_tokens > 4000);

        // The start of a 1920x1080 PNG, and of a 1280x800 JPEG.
        let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\x07\x80\0\0\x04\x38";
        assert_eq!(image_size(png), Some((1920, 1080)));
        let jpeg = b"\xFF\xD8\xFF\xE0\0\x04AB\xFF\xC0\0\x11\x08\x03\x20\x05\0";
        assert_eq!(image_size(jpeg), Some((1280, 800)));
        assert_eq!(image_size(b"\xFF\xD8\xFF"), None, "a cut file is not a crash");
    }

    #[test]
    fn an_empty_search_is_said_out_loud() {
        let mut i = base(32768);
        i.documents_no_match = true;
        assert!(assemble(&db(), i).system.unwrap().contains("do not cover it"));
    }

    #[test]
    fn a_quarter_of_the_window_is_kept_for_the_answer() {
        let out = assemble(&db(), base(32768));
        assert_eq!(out.report.budget_tokens, 24576);
    }

    #[test]
    fn nothing_to_add_means_no_system_message() {
        let out = assemble(&db(), base(32768));
        assert!(out.system.is_none());
    }

    #[test]
    fn memory_blocks_reach_the_prompt() {
        // This is the whole point of Phase 2. Before it, a memory was stored
        // and never read.
        let d = db();
        blocks::append(&d, "", "user_facts", "Works on Windows 11.").unwrap();

        let out = assemble(&d, base(32768));
        let system = out.system.expect("memory should produce a system message");
        assert!(system.contains("Works on Windows 11."));
        assert!(out.report.sections.iter().any(|s| s.kind == Kind::Memory && s.included));
    }

    #[test]
    fn an_empty_memory_costs_nothing() {
        let out = assemble(&db(), base(32768));
        assert!(!out.report.sections.iter().any(|s| s.kind == Kind::Memory));
    }

    #[test]
    fn the_open_draft_comes_right_after_the_task_list() {
        let d = db();
        {
            let conn = d.conn.lock().unwrap();
            conn.execute("INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('s', 't', 'now', 'now')", []).unwrap();
        }
        let nv = crate::core::drafts::NewVersion { content: "# Plan\nFlush for 10 minutes.", change: "one", made_by: "model", session_id: Some("s"), message_id: None, sources: None };
        let (draft, open) = crate::core::drafts::create(&d, "s", "document", "Plan", None, nv).unwrap();
        let mut i = base(32768);
        i.tasks = Some("[ ] Write it".into());
        i.project_instructions = Some("House style.".into());
        i.drafts = Some((vec![draft], Some(open)));
        let out = assemble(&d, i);
        let order: Vec<Kind> = out.report.sections.iter().filter(|s| s.included && s.kind != Kind::Conversation).map(|s| s.kind).collect();
        assert_eq!(order, vec![Kind::Tasks, Kind::Drafts, Kind::ProjectInstructions]);
        assert!(out.system.unwrap().contains("Flush for 10 minutes."));
    }

    #[test]
    fn a_change_the_person_made_is_named_in_the_last_message() {
        // Measured with the real model: the draft's text in the system prompt
        // said 10-15 minutes, the chat said "changed to 20", and the model
        // answered 20 twice. The note goes where it is read: last.
        let d = db();
        {
            let conn = d.conn.lock().unwrap();
            conn.execute("INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('s', 't', 'now', 'now')", []).unwrap();
        }
        let nv = |c: &'static str| crate::core::drafts::NewVersion { content: c, change: "Soak 20", made_by: "model", session_id: Some("s"), message_id: None, sources: None };
        let (draft, _) = crate::core::drafts::create(&d, "s", "document", "Plan", None, nv("10-15 minutes")).unwrap();
        crate::core::drafts::add_version(&d, &draft.id, nv("20 minutes")).unwrap();
        let back = crate::core::drafts::revert(&d, &draft.id, 1, Some("s")).unwrap();
        let linked = crate::core::drafts::linked(&d, "s").unwrap();

        let mut i = base(32768);
        i.messages = vec![
            msg("user", "Change it to 20."),
            msg("assistant", "Changed to 20."),
            msg("user", "What does it say now?"),
            msg("tool", "{}"),
        ];
        i.drafts = Some((linked.clone(), Some(back)));
        let out = assemble(&d, i);
        let last = &out.messages[out.messages.len() - 2].content;
        assert!(last.starts_with("What does it say now?"), "{}", last);
        assert!(last.contains("the person changed the draft Plan: Went back to version 1"), "{}", last);
        assert!(last.contains("- 20 minutes\n+ 10-15 minutes"), "{}", last);

        // Once the model writes the next version, there is nothing to tell.
        let mine = crate::core::drafts::add_version(&d, &draft.id, nv("25 minutes")).unwrap();
        let mut i = base(32768);
        i.messages = vec![msg("user", "What does it say now?")];
        i.drafts = Some((linked, Some(mine)));
        assert_eq!(assemble(&d, i).messages.last().unwrap().content, "What does it say now?");
    }

    #[test]
    fn the_task_list_and_the_drafts_are_read_again_each_step() {
        // Measured with the real model: the prompt was built once per run, so
        // after edit_draft the next step still showed the old text under
        // "This is its text now". The model took its edit for lost and made it
        // again: two copies of the new step.
        let d = db();
        {
            let conn = d.conn.lock().unwrap();
            conn.execute("INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('s', 't', 'now', 'now')", []).unwrap();
        }
        let nv = |c: &'static str| crate::core::drafts::NewVersion { content: c, change: "c", made_by: "model", session_id: Some("s"), message_id: None, sources: None };
        let mut i = base(32768);
        i.tasks = Some("[ ] Write it".into());
        i.project_instructions = Some("House style.".into());
        let out = assemble(&d, i);

        // A draft written in step one, where the run started with none.
        let (draft, _) = crate::core::drafts::create(&d, "s", "document", "Plan", None, nv("Three steps.")).unwrap();
        let v2 = crate::core::drafts::add_version(&d, &draft.id, nv("Four steps.")).unwrap();
        let linked = crate::core::drafts::linked(&d, "s").unwrap();
        let now = out.system_with(Some("[x] Write it"), None, Some(&(linked, Some(v2)))).unwrap();

        assert!(now.contains("Four steps."), "{}", now);
        assert!(!now.contains("Three steps."), "{}", now);
        assert!(now.contains("[x] Write it") && !now.contains("[ ] Write it"), "{}", now);
        let (t, dr, h) = (now.find("[x] Write it").unwrap(), now.find("# Drafts").unwrap(), now.find("House style.").unwrap());
        assert!(t < dr && dr < h, "plan, then drafts, then instructions: {}", now);

        // Nothing new: the text is what the assembler made.
        assert_eq!(out.system_with(Some("[ ] Write it"), None, None), out.system);
    }

    #[test]
    fn sections_go_in_in_priority_order() {
        let d = db();
        blocks::append(&d, "", "persona", "Be brief.").unwrap();
        let mut i = base(32768);
        i.persona = Some("System persona.".into());
        i.project_instructions = Some("Follow the house style.".into());
        i.files = vec![pf("notes.md", "Some notes.".into())];

        let out = assemble(&d, i);
        let order: Vec<Kind> = out
            .report
            .sections
            .iter()
            .filter(|s| s.included && s.kind != Kind::Conversation)
            .map(|s| s.kind)
            .collect();
        assert_eq!(
            order,
            vec![Kind::Persona, Kind::Memory, Kind::ProjectInstructions, Kind::Files]
        );
    }

    #[test]
    fn a_section_that_does_not_fit_is_dropped_whole_and_named() {
        // The old code sliced the joined string, so the reader got half a
        // file and no sign that anything was missing.
        let mut i = base(2000);
        i.files = vec![pf("huge.txt", "x".repeat(200_000))];
        i.project_instructions = Some("Short and important.".into());

        let out = assemble(&db(), i);
        let system = out.system.unwrap();
        assert!(system.contains("Short and important."));
        assert!(!system.contains("xxxx"), "a dropped file must not appear in part");

        let files = out.report.sections.iter().find(|s| s.kind == Kind::Files).unwrap();
        assert!(!files.included);
        assert!(files.dropped_reason.is_some(), "a drop must say why");
    }

    #[test]
    fn tool_definitions_are_paid_for_and_never_cut() {
        // Ollama sends them inside the prompt, so a budget that ignores them
        // reports room that is not there.
        let mut i = base(2000);
        // 2529 / 2.53 = 999.6, so exactly 1000 once rounded up. 2530 lands a
        // hair over 1000 in floating point.
        i.tools = "t".repeat(2529);
        i.files = vec![pf("big.md", "f".repeat(2000))];
        let out = assemble(&db(), i);

        let tools = &out.report.sections[0];
        assert_eq!(tools.kind, Kind::Tools);
        assert!(tools.included);
        // At the tools' own ratio, not the prose one, which would say 786.
        assert_eq!(tools.tokens, 1000);
        let files = out.report.sections.iter().find(|s| s.kind == Kind::Files).unwrap();
        assert!(!files.included, "the tools used up the room the file needed");
        assert!(out.report.used_tokens >= 1000);
    }

    #[test]
    fn the_newest_messages_survive_a_trim() {
        let mut i = base(2000);
        i.messages = (0..200)
            .map(|n| msg("user", &format!("Message number {} {}", n, "padding ".repeat(20))))
            .collect();

        let out = assemble(&db(), i);
        assert!(out.report.messages_dropped > 0, "this should have needed a trim");
        let last = out.messages.last().unwrap();
        assert!(last.content.contains("number 199"), "the newest message must survive");
        assert!(
            !out.messages.iter().any(|m| m.content.contains("number 0 ")),
            "the oldest should have gone first"
        );
    }

    #[test]
    fn the_latest_message_is_kept_even_when_it_alone_is_too_big() {
        let mut i = base(1000);
        i.messages = vec![msg("user", &"q".repeat(100_000))];
        let out = assemble(&db(), i);
        assert_eq!(out.messages.len(), 1, "dropping the question is never right");
    }

    #[test]
    fn a_trim_never_leaves_a_tool_result_without_its_request() {
        // Ollama rejects a tool message with no preceding tool call, so this
        // would turn a long chat into a hard error.
        let mut i = base(300);
        let pad = "padding ".repeat(60);
        i.messages = vec![
            msg("user", &format!("old {}", pad)),
            msg("assistant", &format!("calling a tool {}", pad)),
            msg("tool", &format!("tool output {}", pad)),
            msg("assistant", &format!("answer {}", pad)),
            msg("user", "And now?"),
        ];

        let out = assemble(&db(), i);
        assert_ne!(out.messages[0].role, "tool", "a run would fail on an orphan tool result");
    }

    #[test]
    fn the_conversation_is_never_squeezed_out_by_reference_material() {
        let mut i = base(4000);
        i.files = vec![pf("big.md", "y".repeat(20_000))];
        i.messages = vec![msg("user", "What does the file say?")];

        let out = assemble(&db(), i);
        assert_eq!(out.messages.len(), 1);
        assert!(out.report.used_tokens <= out.report.budget_tokens);
    }

    #[test]
    fn the_report_adds_up_and_stays_inside_the_budget() {
        let d = db();
        blocks::append(&d, "", "user_facts", "A fact.").unwrap();
        let mut i = base(8000);
        i.persona = Some("Persona.".into());
        i.files = vec![pf("a.md", "content ".repeat(100))];
        i.messages = (0..20).map(|n| msg("user", &format!("m{}", n))).collect();

        let out = assemble(&d, i);
        let summed: usize = out.report.sections.iter().filter(|s| s.included).map(|s| s.tokens).sum();
        assert_eq!(summed, out.report.used_tokens);
        assert!(out.report.used_tokens <= out.report.budget_tokens);
        assert!(out.report.free_tokens > 0);
    }

    #[test]
    fn the_measured_ratio_is_used_not_the_old_guess_of_four() {
        let out = assemble(&db(), base(32768));
        assert!((out.report.chars_per_token - crate::core::CHARS_PER_TOKEN).abs() < 0.001);
        assert!(
            out.report.chars_per_token < 4.0,
            "4.0 was the guess that under-counted tokens by about 24%"
        );
    }

    #[test]
    fn the_report_can_be_saved_and_is_tied_to_its_run() {
        let d = db();
        let out = assemble(&d, base(32768));
        // No such run, so the foreign key must refuse it rather than store an
        // orphan report.
        assert!(save_report(&d, "no-such-run", &out.report).is_err());
    }

    #[test]
    fn a_saved_report_comes_back_whole_for_its_session() {
        // The chat header reads this after a reload, so every field the UI
        // shows has to survive the round trip, not just the totals.
        let d = db();
        d.conn
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO sessions (id, created_at, updated_at) VALUES ('s1', '', '')",
                [],
            )
            .unwrap();
        crate::core::ledger::create_run(&d, "r1", "s1", "m", 8).unwrap();

        let mut i = base(2000);
        i.files = vec![pf("huge.txt", "x".repeat(200_000))];
        let out = assemble(&d, i);
        save_report(&d, "r1", &out.report).unwrap();

        let back = latest_report(&d, "s1").unwrap().expect("the report should be found");
        assert_eq!(back.free_tokens, out.report.free_tokens);
        assert_eq!(back.chars_per_token, out.report.chars_per_token);
        assert_eq!(back.sections.len(), out.report.sections.len());
        assert!(back.sections.iter().any(|s| s.dropped_reason.is_some()));

        assert!(latest_report(&d, "no-such-session").unwrap().is_none());
    }

    fn hit(file: &str, page: usize, chars: usize) -> docs::Hit {
        docs::Hit { n: 1, object_id: "o".into(), file: file.into(), page, heading: None, text: "p".repeat(chars) }
    }

    #[test]
    fn a_project_file_goes_in_with_its_source_number() {
        // T9.24. A file sent whole used to go in under a bare `## name`,
        // while the model was told to cite everything and invent nothing.
        // Citing it then came back to the reader as an invented source.
        let mut i = base(32768);
        i.documents = vec![hit("manual.pdf", 12, 100), hit("manual.pdf", 13, 100)];
        i.files = vec![pf("notes.md", "Some notes.".into()), pf("spec.md", "A spec.".into())];
        (i.files[0].n, i.files[1].n) = (3, 4);
        let out = assemble(&db(), i);
        let system = out.system.unwrap();

        assert_eq!(out.documents_kept, 2);
        assert_eq!(out.files_kept, 2, "a file goes in whole or not at all");
        assert!(system.contains("[3] notes.md\nSome notes."));
        assert!(system.contains("[4] spec.md\nA spec."), "{system}");
        assert!(
            system.contains("never make one up"),
            "the files section repeats the citing rule, or a model that only sees files will not cite"
        );
    }

    #[test]
    fn a_project_file_that_does_not_fit_takes_no_number() {
        // A number the model never saw is a number it could cite without
        // having been given it, which is exactly what T9.24 is about.
        let mut i = base(2000);
        i.files = vec![pf("huge.txt", "x".repeat(200_000))];
        let out = assemble(&db(), i);
        assert_eq!(out.files_kept, 0);
        let s = out.report.sections.iter().find(|s| s.kind == Kind::Files).unwrap();
        assert!(!s.included);
    }

    #[test]
    fn document_passages_go_in_with_where_they_came_from() {
        let mut i = base(32768);
        i.documents = vec![hit("manual.pdf", 12, 100)];
        let out = assemble(&db(), i);
        assert!(out.system.unwrap().contains("] manual.pdf, p. 12\n"));
        let s = out.report.sections.iter().find(|s| s.kind == Kind::Documents).unwrap();
        assert!(s.included && s.dropped_reason.is_none());
    }

    #[test]
    fn when_passages_do_not_all_fit_the_weakest_go_first() {
        // 2000-token window: 1500 budget, 750 kept for the chat. Each passage
        // is about 260 tokens, so two fit with the header and the third does not.
        let mut i = base(2000);
        i.documents = vec![hit("a.pdf", 1, 900), hit("b.pdf", 2, 900), hit("c.pdf", 3, 900)];
        let out = assemble(&db(), i);
        let system = out.system.unwrap();
        assert!(system.contains("a.pdf, p. 1") && system.contains("b.pdf, p. 2"));
        assert!(!system.contains("c.pdf"), "the lowest-ranked passage is the one cut");
        assert_eq!(out.documents_kept, 2, "the run keeps only the numbers the model saw");
        let s = out.report.sections.iter().find(|s| s.kind == Kind::Documents).unwrap();
        assert!(s.included);
        assert_eq!(s.dropped_reason.as_deref(), Some("1 weaker passage left out to fit"));
    }

    #[test]
    fn a_failed_document_search_is_reported_not_hidden() {
        let mut i = base(32768);
        i.documents_error = Some("model not found".into());
        let out = assemble(&db(), i);
        let s = out.report.sections.iter().find(|s| s.kind == Kind::Documents).unwrap();
        assert!(!s.included);
        assert!(s.dropped_reason.as_deref().unwrap().contains("model not found"));
        // The model is told too, so it does not claim it cannot see the files.
        let system = out.system.unwrap();
        assert!(system.contains("could not be searched") && system.contains("model not found"));
    }

    #[test]
    fn chars_for_tokens_is_the_inverse_of_the_estimate() {
        let chars = crate::core::chars_for_tokens(1000);
        let back = tokens_for(&"x".repeat(chars), crate::core::CHARS_PER_TOKEN);
        assert!(back.abs_diff(1000) <= 1);
    }
}
