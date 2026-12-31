//! Making room in the middle of the work (T11.31).
//!
//! When the conversation of a run gets too long, what its older steps say is
//! written into the work notes, and only then do these steps go. Old results
//! used to be thrown out without a word, and between two questions a summary
//! saw only the start of each page.
//!
//! Nothing here knows which program runs the model.

use crate::core::learn::visible_text;
use crate::core::provider::ChatMessage;
use crate::core::{cite, context, jobs, tools, work};
use crate::db::Database;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::future::Future;

/// Room is made when the conversation takes more than this part of its room.
const FULL: f64 = 0.7;

/// The part of the prompt that the notes may take in a small window.
const NOTES: f64 = 0.25;

/// Tokens that stay free for the rules, the tools and the next pages when the
/// notes take more than that part.
const BESIDE_NOTES: usize = 12_000;

/// A single page or result that is longer than this is cut in parts.
const PART: usize = 10_000;
/// Results are put together up to this many characters, about one page. From 4
/// pages at once a 9B model copied every line but the one that mattered. The
/// larger models do as well page by page, in the same time.
const TOGETHER: usize = 3_000;
/// A page with more notes than this was copied, and not noted.
const LINES: usize = 4;
/// The most that the notes of one such page may be: a little more than that.
const NOTE_TOKENS: usize = 300;

/// What stands in for one result of a step that itself stays, up to the last
/// bracket.
const IN_THE_NOTES: &str = r#"{"note":"What this said is in the work notes now.""#;

fn is_noted(m: &ChatMessage) -> bool {
    m.content.starts_with(IN_THE_NOTES)
}

/// It still says which pages it was. Without that a model that had not seen them
/// yet asked for the same ones again.
fn in_the_notes(result: &str) -> String {
    let v: Value = serde_json::from_str(result).unwrap_or_default();
    let kept = ["file", "first", "last", "total"].iter().filter(|k| !v[**k].is_null()).map(|k| format!(",\"{k}\":{}", v[*k]));
    format!("{IN_THE_NOTES}{}}}", kept.collect::<String>())
}

/// Tools whose results the prompt shows by itself, always as they are now.
const SHOWN_ANYWAY: [&[&str]; 3] = [tools::tasks::NAMES, tools::memory::NAMES, tools::drafts::NAMES];

/// The notes of 240 pages must fit beside the next pages. Without the limit a
/// model copied every line, and with one for all pages together it used it up on
/// the first two.
const NOTE_DOWN: &str = "You keep the work notes of a long job. The pages and results below go away now, and only your notes stay.\n\
Go through them one after the other, at most 2 lines a page. Read each page to its end: one sentence that is different from \
the rest of the page is often the one that matters. Write that sentence down, short, with its exact names: a rule, a fact, a number, \
or what this page or part is said to be. You do not know yet what the other pages say, so write it down also when you are not sure \
that it matters. Lines that come again and again in other words are not worth a note, and neither are headings and item numbers alone. \
Each line starts with \"- \" and is one finding. \
Keep names, numbers and dates exactly, and put the source number behind each finding, like [12]. \
Do not write the document or the page: they are added for you from the source number.\n\
Write only what they say. Use a name such as R-01 only when it stands on that page, and never because the question has it. Do not judge, do not compare, and never write that something is missing, not mentioned or not found: \
other pages are not read yet. Do not write which pages you read or how far you are: that is kept for you. \
If there is nothing to note at all, write only: (none)\n\
Write in the language of the question. Reply with the notes only.";

/// The history without what the model thought. `keep_last` leaves the newest
/// thought: some models need it to go on after a tool.
pub fn without_thoughts(history: &mut [ChatMessage], keep_last: bool) {
    let newest = history.iter().rposition(|m| m.role == "assistant");
    for (i, m) in history.iter_mut().enumerate().filter(|(_, m)| m.role == "assistant") {
        if (keep_last && Some(i) == newest) || !m.content.contains("<think>") {
            continue;
        }
        // Stopped in the middle of a thought: the end mark never came.
        m.content = if m.content.contains("</think>") { visible_text(&m.content).to_string() } else { String::new() };
        // Some servers refuse a message with nothing in it.
        if m.content.is_empty() && !calls_tools(m) {
            m.content = "(This answer was stopped.)".into();
        }
    }
}

pub fn calls_tools(m: &ChatMessage) -> bool {
    m.role == "assistant" && m.tool_calls.as_ref().and_then(Value::as_array).is_some_and(|c| !c.is_empty())
}

/// Take out the steps that are in the notes since an earlier question.
pub fn drop_noted(history: &mut Vec<ChatMessage>, noted: &HashSet<String>) {
    let is = |m: &ChatMessage| m.id.as_ref().is_some_and(|id| noted.contains(id));
    let mut whole_step = false;
    history.retain_mut(|m| {
        if m.role == "assistant" {
            whole_step = is(m);
        }
        if m.role != "tool" {
            return !is(m);
        }
        // The call is still there, so it keeps a result.
        if is(m) && !whole_step {
            m.content = in_the_notes(&m.content);
        }
        !(is(m) && whole_step)
    });
}

/// What can give way: whole steps, and single results of the newest step.
#[derive(Debug, Default, PartialEq)]
struct Going {
    steps: Vec<usize>,
    results: Vec<usize>,
}

/// `live`: the last step is the newest, and the model has not seen it yet. It
/// stays, unless it is too much by itself.
fn going(history: &[ChatMessage], room: usize, cpt: f64, live: bool) -> Going {
    let mut steps: Vec<Vec<usize>> = Vec::new();
    for (i, m) in history.iter().enumerate() {
        if calls_tools(m) {
            steps.push(vec![i]);
        } else if m.role == "tool" {
            match steps.last_mut() {
                Some(s) if s.last() == Some(&(i - 1)) => s.push(i),
                // Its call was cut off the start of the chat.
                _ => steps.push(vec![i]),
            }
        }
    }
    let newest = if live { steps.pop() } else { None };
    let mut out = Going { steps: steps.concat(), results: vec![] };
    let cost = |i: usize| context::message_tokens(&history[i], cpt);
    let mut left: usize = (0..history.len()).filter(|i| !out.steps.contains(i)).map(cost).sum();
    let results: Vec<usize> = newest.into_iter().flatten().filter(|&i| history[i].role == "tool" && !is_noted(&history[i])).collect();
    for (n, &i) in results.iter().enumerate() {
        let last = n + 1 == results.len();
        if left <= if last { room } else { (room as f64 * FULL) as usize } {
            break;
        }
        left = left.saturating_sub(cost(i));
        out.results.push(i);
    }
    out
}

/// One page or result, whole, and the run it belongs to.
#[derive(Debug, Clone, PartialEq)]
struct Piece {
    run: Option<String>,
    text: String,
}

fn pieces(history: &[ChatMessage], going: &Going, run_of: &BTreeMap<String, String>) -> Vec<Piece> {
    let mut out = Vec::new();
    let mut calls: VecDeque<(String, String)> = VecDeque::new();
    for (i, m) in history.iter().enumerate() {
        let goes = going.steps.contains(&i) || going.results.contains(&i);
        let run = m.id.as_ref().and_then(|id| run_of.get(id)).cloned();
        let mut put = |text: String| {
            if goes {
                out.push(Piece { run: run.clone(), text });
            }
        };
        if m.role == "assistant" {
            calls = m
                .tool_calls
                .iter()
                .flat_map(|c| c.as_array().into_iter().flatten())
                .map(|c| {
                    let f = &c["function"];
                    let args = f["arguments"].as_str().map_or_else(|| f["arguments"].to_string(), String::from);
                    (f["name"].as_str().unwrap_or_default().to_string(), args)
                })
                .collect();
            // What it said itself is no finding: "Not met: R-01 to R-27" stood
            // in the notes after 17 of 240 pages.
            continue;
        }
        if m.role != "tool" {
            continue;
        }
        let (name, args) = calls.pop_front().unwrap_or_default();
        if SHOWN_ANYWAY.iter().any(|t| t.contains(&name.as_str())) || is_noted(m) {
            continue;
        }
        let result: Value = serde_json::from_str(&m.content).unwrap_or_default();
        let pages = ["pages", "passages", "places"].iter().find_map(|k| result[k].as_array());
        match pages {
            Some(pages) => pages.iter().for_each(|p| {
                put(format!("[{}] {}\n{}", p["source"], p["from"].as_str().unwrap_or_default(), p["text"].as_str().unwrap_or_default()))
            }),
            // Older notes that it had opened. They went without a word once, and
            // the model made up what they had said.
            None if name == tools::work::NAME => put(result["notes"].as_str().unwrap_or(&m.content).to_string()),
            None => put(format!("{name} {args}\n{}", m.content)),
        }
    }
    out
}

/// The source number of a page, which stands in front of it.
fn source_of(page: &str) -> Option<usize> {
    page.strip_prefix('[')?.split_once(']')?.0.parse().ok()
}

/// A page that was read twice for the same answer has its notes. For another
/// question it may need others.
fn already_noted(p: &Piece, notes: &[work::WorkNote]) -> bool {
    let source = source_of(&p.text);
    source.is_some_and(|s| notes.iter().any(|n| n.run_id == p.run && n.made_by == "model" && cite::numbers(&n.text).contains(&s)))
}

/// Ask for notes on every piece. A part that fails is asked again in halves,
/// and what fails even alone is noted with its first words, so that nothing
/// goes without a trace.
async fn take_notes<F, A>(ask: &F, asked: &str, pieces: &[Piece], size: usize, given: &HashSet<usize>) -> Vec<(Option<String>, Vec<String>)>
where
    F: Fn(String) -> A,
    A: Future<Output = Result<String, String>>,
{
    let mut parts: VecDeque<(Option<String>, Vec<String>, bool)> = VecDeque::new();
    for p in pieces {
        // A single result larger than a part is cut in parts, not cut off.
        let letters: Vec<char> = p.text.chars().collect();
        for text in letters.chunks(size.max(1)).map(|c| c.iter().collect::<String>()) {
            let len = letters.len().min(size);
            match parts.back_mut() {
                Some((run, texts, _)) if *run == p.run && texts.iter().map(|t| t.chars().count() + 2).sum::<usize>() + len <= size.min(TOGETHER) => texts.push(text),
                _ => parts.push_back((p.run.clone(), vec![text], true)),
            }
        }
    }
    let mut out: Vec<(Option<String>, Vec<String>)> = Vec::new();
    while let Some((run, texts, may_split)) = parts.pop_front() {
        let notes = match ask(texts.join("\n\n")).await {
            Ok(reply) if !reply.trim().is_empty() => {
                let pages = texts.join("\n");
                let notes = work::parse(&reply, given).iter().map(|n| with_right_source(&without_made_up_names(n, &pages), &texts)).collect();
                not_a_copy(notes, &texts, asked)
            }
            other => {
                eprintln!("[room] no notes from {} pieces: {:?}", texts.len(), other.err());
                if may_split && texts.len() > 1 {
                    let (a, b) = texts.split_at(texts.len() / 2);
                    parts.push_front((run.clone(), b.to_vec(), false));
                    parts.push_front((run, a.to_vec(), false));
                    continue;
                }
                texts.iter().map(|t| t.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(200).collect()).collect()
            }
        };
        match out.last_mut() {
            Some((r, all)) if *r == run => all.extend(notes),
            _ => out.push((run, notes)),
        }
    }
    out
}

/// A small model copied the lines of a page one by one, and left out the only
/// one that was different. Then Anukri looks for that one itself.
fn not_a_copy(mut notes: Vec<String>, pages: &[String], asked: &str) -> Vec<String> {
    if notes.len() <= LINES * pages.len() {
        return notes;
    }
    notes.truncate(pages.len());
    for p in pages {
        let source = source_of(p).map(|n| format!(" [{n}]")).unwrap_or_default();
        let body = p.split_once('\n').map_or(p.as_str(), |(_, body)| body);
        notes.extend(work::unlike(body, 2, asked).into_iter().map(|s| s + &source));
    }
    notes
}

/// The note without names such as R-01 that are not in the pages it is from. The
/// question had "R-01 and so on", and a model numbered the lines of page 1 so.
fn without_made_up_names(note: &str, pages: &str) -> String {
    let plain = |s: &str| s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_uppercase).collect::<String>();
    // Word by word, and "HS 0251" in two: in one long line, "for 25 minutes"
    // has an R25 in it.
    let words: Vec<String> = pages.split(|c: char| !c.is_alphanumeric() && c != '-').map(plain).filter(|w| !w.is_empty()).collect();
    let there: HashSet<String> = words.windows(2).map(|w| w.concat()).chain(words.iter().cloned()).collect();
    let made_up = |w: &str| {
        let name = w.trim_matches(|c: char| !c.is_alphanumeric());
        let letters = name.chars().take_while(|c| c.is_uppercase()).count();
        let rest: String = name.chars().skip(letters).collect();
        let digits = rest.trim_start_matches('-');
        letters > 0 && !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()) && !there.contains(&plain(name))
    };
    let kept: Vec<&str> = note.split_whitespace().filter(|w| !made_up(w)).collect();
    kept.join(" ").trim_start_matches([':', ',', '-', ' ']).to_string()
}

/// The note with the number of the page that it is from. A small model writes
/// the page number as the source: "[7]" for page 7, which was source 8. A page of
/// this part that has clearly more of the words is the right one.
fn with_right_source(note: &str, pieces: &[String]) -> String {
    let words = |t: &str| t.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_lowercase).collect::<HashSet<String>>();
    let &[said] = &cite::numbers(note)[..] else { return note.to_string() };
    let of_note = words(&note.replace(&format!("[{said}]"), ""));
    let score = |body: &str| words(body).intersection(&of_note).count();
    let pages = pieces.iter().filter_map(|p| p.split_once('\n')).filter_map(|(head, body)| Some((source_of(head)?, score(body))));
    let pages: Vec<(usize, usize)> = pages.collect();
    let now = pages.iter().filter(|(n, _)| *n == said).map(|(_, s)| *s).max().unwrap_or(0);
    match pages.iter().max_by_key(|(_, s)| *s) {
        Some((right, best)) if *best >= now + 2 => note.replace(&format!("[{said}]"), &format!("[{right}]")),
        _ => note.to_string(),
    }
}

/// The note with its document and page in front. The app knows them: a model
/// left them out of half of its notes, and guessed them in the answer.
fn with_place(note: &str, given: &HashMap<usize, String>) -> String {
    let places: Vec<&str> = cite::numbers(note).iter().filter_map(|n| given.get(n)).map(String::as_str).collect();
    // A note that stands for many pages is not about one place.
    if places.is_empty() || places.len() > 3 {
        return note.to_string();
    }
    format!("{}: {note}", places.join("; "))
}

/// Everything that making room needs to know about the run.
pub struct Job<'a> {
    pub db: &'a Database,
    pub session_id: &'a str,
    pub endpoint: &'a str,
    pub model: &'a str,
    pub num_ctx: usize,
    pub cpt: f64,
    /// What the person asked for in this chat.
    pub asked: String,
    /// The source numbers that were given out, with the document and page of each.
    pub given: HashMap<usize, String>,
}

/// How many characters of the prompt the notes may take at most. Half of it, in
/// a window that is large enough.
pub fn most_notes(num_ctx: usize, cpt: f64) -> usize {
    let budget = context::budget_of(num_ctx);
    let half = (budget / 2).min(budget.saturating_sub(BESIDE_NOTES));
    ((budget as f64 * NOTES).max(half as f64) * cpt) as usize
}

/// Does the conversation need room now?
pub fn full(history: &[ChatMessage], room: usize, cpt: f64) -> bool {
    context::chat_tokens(history, cpt) as f64 > room as f64 * FULL
}

impl Job<'_> {
    /// Write the older steps down and take them out. Gives back how many notes
    /// there are now that were not there before. `None`: no step had to go.
    pub async fn make(&self, history: &mut Vec<ChatMessage>, room: usize, live: bool) -> Result<Option<usize>, String> {
        without_thoughts(history, live);
        if !full(history, room, self.cpt) {
            return Ok(None);
        }
        let going = going(history, room, self.cpt, live);
        if going == Going::default() {
            return Ok(None);
        }
        let run_of = work::run_of_message(self.db, self.session_id);
        // Without the notes that are there already: a model then wrote more of the
        // same kind, and went past the one line on the page that was different.
        let ask = |material: String| {
            let user = format!("The question:\n{}\n\nThe pages and results:\n\n{material}\n\nFirst find the sentence on each page that is unlike the others there, and write that one down. Then at most 1 more line for the page.", self.asked);
            async move { jobs::first_lines(self.endpoint, self.model, self.num_ctx, NOTE_TOKENS, NOTE_DOWN, &user).await }
        };
        // Never more than half of the window: the rest is for the rules and the notes.
        let size = PART.min((self.num_ctx as f64 * 0.5 * self.cpt) as usize);
        let mut pages = pieces(history, &going, &run_of);
        let there = work::notes(self.db, self.session_id, &run_of.values().cloned().collect());
        pages.retain(|p| !already_noted(p, &there));
        let taken = take_notes(&ask, &self.asked, &pages, size, &self.given.keys().copied().collect()).await;

        let gone: Vec<usize> = going.steps.iter().chain(&going.results).copied().collect();
        let last_of = |run: &Option<String>| {
            let of_run = |i: &&usize| history[**i].id.as_ref().is_some_and(|id| run_of.get(id) == run.as_ref());
            gone.iter().filter(of_run).max().and_then(|&i| history[i].id.clone())
        };
        let mut count = 0;
        for (run, notes) in &taken {
            let notes: Vec<String> = notes.iter().map(|n| with_place(n, &self.given)).collect();
            count += work::add(self.db, self.session_id, run.as_deref(), last_of(run).as_deref(), &notes)?;
        }
        // Saved first, and only then does anything go.
        let ids: Vec<String> = gone.iter().filter_map(|&i| history[i].id.clone()).collect();
        work::mark_noted(self.db, &ids)?;
        for &i in &going.results {
            history[i].content = in_the_notes(&history[i].content);
        }
        let mut i = 0;
        history.retain(|_| {
            i += 1;
            !going.steps.contains(&(i - 1))
        });
        Ok(Some(count))
    }
}

/// What the person asked for in this chat: a "continue" alone says nothing.
/// The last messages count most, so the oldest give way.
pub fn asked(history: &[ChatMessage]) -> String {
    const MOST: usize = 2000;
    let mut out: Vec<String> = Vec::new();
    let mut left = MOST;
    for m in history.iter().rev().filter(|m| m.role == "user") {
        let said: String = m.content.split("\n\n--- Attachment:").next().unwrap_or_default().trim().chars().take(MOST / 2).collect();
        if said.is_empty() || said.chars().count() > left {
            break;
        }
        left -= said.chars().count();
        out.push(said);
    }
    out.reverse();
    out.join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::RefCell;

    fn msg(role: &str, content: &str) -> ChatMessage {
        ChatMessage::new(role, content)
    }

    fn call(id: &str, names: &[&str]) -> ChatMessage {
        let calls: Vec<Value> = names.iter().map(|n| json!({ "function": { "name": n, "arguments": { "file": "M.pdf" } } })).collect();
        ChatMessage { id: Some(id.into()), tool_calls: Some(json!(calls)), ..msg("assistant", "") }
    }

    fn page(id: &str, n: usize, words: usize) -> ChatMessage {
        let result = json!({ "pages": [{ "source": n, "from": format!("M.pdf, p. {n}"), "text": format!("start {} end{n}", "word ".repeat(words)) }] });
        ChatMessage { id: Some(id.into()), ..msg("tool", &result.to_string()) }
    }

    fn chat() -> Vec<ChatMessage> {
        vec![
            msg("user", "Read it"),
            call("a1", &["read_document"]),
            page("t1", 1, 200),
            call("a2", &["read_document", "set_tasks"]),
            page("t2", 2, 200),
            msg("tool", r#"{"ok":true}"#),
            call("a3", &["read_document", "read_document"]),
            page("t3", 3, 200),
            page("t4", 4, 200),
        ]
    }

    #[test]
    fn a_copied_page_still_gives_the_line_that_matters() {
        let same: Vec<String> = (1..12).map(|n| format!("Tighten the bolts to table {n}.")).collect();
        let page = format!("[7] M.pdf, p. 5\n{} This part is the safety summary. {}", same.join(" "), same.join(" "));
        let copy: Vec<String> = same.iter().map(|s| format!("{s} [7]")).collect();
        let got = not_a_copy(copy.clone(), std::slice::from_ref(&page), "");
        assert!(got.len() == 3 && got.contains(&"This part is the safety summary. [7]".to_string()), "{got:?}");
        assert_eq!(not_a_copy(copy[..4].to_vec(), &[page], ""), copy[..4], "notes that are short stay as they are");
    }

    #[test]
    fn a_page_is_noted_once_for_each_answer() {
        let db = work::tests::db();
        work::add(&db, "s", Some("a"), None, &["The list is needed [3]".into()]).unwrap();
        let there = work::notes(&db, "s", &HashSet::from(["a".to_string(), "b".to_string()]));
        let page = |run: &str, n: usize| Piece { run: Some(run.into()), text: format!("[{n}] A.pdf, p. 7\ntext") };
        assert!(already_noted(&page("a", 3), &there));
        assert!(!already_noted(&page("a", 4), &there) && !already_noted(&page("b", 3), &there), "another page, and another question");
    }

    #[test]
    fn a_page_number_is_not_a_source_number() {
        let pages = ["[7] A.pdf, p. 6\n6.1 Tighten the bolts of the pump. 6.2 Clean the plate.".to_string(), "[8] A.pdf, p. 7\n7.1 Clean the plate. REQUIREMENT R-01. The handbook shall contain a list of effective pages.".to_string()];
        let right = |n: &str| with_right_source(n, &pages);
        assert_eq!(right("R-01: Handbook shall contain a list of effective pages [7]"), "R-01: Handbook shall contain a list of effective pages [8]");
        for same in ["Clean the plate [7]", "Clean the plate [8]", "The pump [7][8]", "No source"] {
            assert_eq!(right(same), same);
        }
    }

    #[test]
    fn a_name_from_the_question_is_not_a_name_on_the_page() {
        let page = "7.7 REQUIREMENT R-01. The handbook (HS 0251) shall contain a list. Use M8 bolts for 25 minutes.";
        assert_eq!(without_made_up_names("R-25: Clean the plate [1]", page), "Clean the plate [1]", "\"for 25\" is not R-25");
        let clean = |n: &str| without_made_up_names(n, page);
        assert_eq!(clean("R-02: Clean the plate [1]"), "Clean the plate [1]");
        assert_eq!(clean("Clause 7.8 (R-3) says: clean the plate [1]"), "Clause 7.8 says: clean the plate [1]");
        for same in ["R-01: a list is needed, says HS-0251 [1]", "R 01 and M8, 25min at 5kg [12]"] {
            assert_eq!(clean(same), same);
        }
    }

    #[test]
    fn the_app_writes_the_page() {
        let given = HashMap::from([(1, "A.pdf, p. 7".to_string()), (2, "A.pdf, p. 8".to_string())]);
        assert_eq!(with_place("The list is needed [1]", &given), "A.pdf, p. 7: The list is needed [1]");
        assert_eq!(with_place("Two pages say it [1][2]", &given), "A.pdf, p. 7; A.pdf, p. 8: Two pages say it [1][2]");
        assert_eq!(with_place("No source", &given), "No source");
    }

    #[test]
    fn whole_steps_go_and_the_question_stays() {
        let h = chat();
        // About 1,000 characters a page, and four of them.
        let g = going(&h, 1000, 4.0, true);
        assert_eq!((g.steps.as_slice(), g.results.as_slice()), (&[1, 2, 3, 4, 5][..], &[][..]));
        assert_eq!(going(&h, 1000, 4.0, false).steps, [1, 2, 3, 4, 5, 6, 7, 8], "a new question: every old step may go");
    }

    #[test]
    fn a_batch_larger_than_the_room_is_noted_too() {
        let h = chat();
        assert_eq!(going(&h, 500, 4.0, true).results, [7], "the last result was not seen yet, and fits");
        assert_eq!(going(&h, 100, 4.0, true).results, [7, 8], "not even one of them fits");
    }

    #[test]
    fn a_small_window_ends() {
        let mut h = chat();
        h[7].content = in_the_notes("");
        h[8].content = in_the_notes("");
        h.drain(1..6);
        assert_eq!(going(&h, 1, 4.0, true), Going::default(), "there is nothing left to take, so it does not try again");
    }

    #[tokio::test]
    async fn every_page_reaches_the_notes_whole() {
        let h = chat();
        let g = going(&h, 1000, 4.0, false);
        let run_of = BTreeMap::from([("t1".to_string(), "x".to_string())]);
        let p = pieces(&h, &g, &run_of);
        assert_eq!(p.len(), 4, "the plan is not a page: {p:?}");
        assert!(p[0].text.starts_with("[1] M.pdf, p. 1\nstart") && p[0].run.as_deref() == Some("x"));
        let seen = RefCell::new(String::new());
        let ask = |m: String| {
            seen.borrow_mut().push_str(&m);
            async { Ok("- found [1]\n- made up [99]".to_string()) }
        };
        // Smaller than a page: the end of each one must be there all the same.
        let got = take_notes(&ask, "", &p, 700, &HashSet::from([1])).await;
        for n in 1..=4 {
            assert!(seen.borrow().replace("\n\n", "").contains(&format!("end{n}")), "page {n} was cut off");
        }
        assert_eq!((got.len(), got[0].0.as_deref()), (2, Some("x")), "the notes stay apart by run");
        assert_eq!(got[0].1[..2], ["found [1]", "made up"]);
    }

    #[tokio::test]
    async fn a_part_that_fails_is_asked_in_halves_and_then_kept_short() {
        let p: Vec<Piece> = (1..=4).map(|n| Piece { run: None, text: format!("[{n}] page {n}") }).collect();
        let asked = RefCell::new(0);
        let ask = |m: String| {
            *asked.borrow_mut() += 1;
            async move {
                match m {
                    m if m.contains("[1]") && m.contains("[4]") => Err("ran out of room".to_string()),
                    m if m.contains("[1]") => Ok("- one and two [1][2]".into()),
                    _ => Ok("  ".into()),
                }
            }
        };
        let got = take_notes(&ask, "", &p, 10_000, &HashSet::from([1, 2, 3, 4])).await;
        assert_eq!(*asked.borrow(), 3);
        assert_eq!(got, [(None, vec!["one and two [1][2]".to_string(), "[3] page 3".into(), "[4] page 4".into()])]);
    }

    #[test]
    fn thoughts_go_and_the_newest_can_stay() {
        let mut h = vec![msg("assistant", "<think>\na\n</think>\n\nOne"), msg("assistant", "<think>\nstopped"), msg("assistant", "<think>\nb\n</think>\nTwo")];
        without_thoughts(&mut h, true);
        assert_eq!(h.iter().map(|m| m.content.as_str()).collect::<Vec<_>>(), ["One", "(This answer was stopped.)", "<think>\nb\n</think>\nTwo"]);
        without_thoughts(&mut h, false);
        assert_eq!(h[2].content, "Two");
    }

    #[test]
    fn a_noted_result_still_says_which_pages_it_was() {
        assert_eq!(in_the_notes(r#"{"file":"M.pdf","first":5,"last":8,"total":9,"pages":[]}"#), format!(r#"{IN_THE_NOTES},"file":"M.pdf","first":5,"last":8,"total":9}}"#));
        assert!(serde_json::from_str::<Value>(&in_the_notes("plain text")).unwrap()["note"].is_string());
    }

    #[test]
    fn noted_steps_do_not_come_back() {
        let mut h = chat();
        drop_noted(&mut h, &["a1", "t1", "t3"].map(String::from).into());
        assert_eq!(h.len(), 7, "the first step is out");
        assert!(is_noted(&h[5]), "its call is still there, so a result is too");
        assert!(h[6].content.contains("end4"));
    }

    #[test]
    fn a_continue_alone_does_not_say_what_was_asked() {
        assert_eq!(asked(&[msg("user", "Compare them\n\n--- Attachment: a ---\nlong"), msg("assistant", "x"), msg("user", "continue")]), "Compare them\n\ncontinue");
    }
}
