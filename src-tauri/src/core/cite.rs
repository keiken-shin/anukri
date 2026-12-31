//! Does an answer's `[n]` lead anywhere, and is what stands before it there?
//!
//! T9.22, T11.12, T11.13. Mechanical on purpose: no model, no I/O. It names
//! what it cannot find, and never refuses or changes an answer. The only thing
//! it writes over is a mark that is a time (`times_to_numbers`).
//!
//! It compares source numbers, quotations and values. It cannot tell if a
//! sentence in other words means the same as its source, so nobody may say
//! that it does. A person reads that, on the page the mark opens.

use crate::core::docs::{is_recording, place, Hit};
use serde::Serialize;
use std::collections::HashSet;

/// Shorter ones are names, or a word that somebody marks, and not quotations.
const QUOTATION: usize = 12;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// A source number that was never given.
    Source,
    /// Words in quotation marks that are not in the source, word for word.
    Quotation,
    /// A value that is not in the source.
    Number,
}

/// One thing in an answer that is not in the sources named for it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Doubt {
    pub kind: Kind,
    /// As the answer writes it.
    pub what: String,
    /// The source numbers that stand behind it.
    pub sources: Vec<usize>,
    /// The sources that do have it: often the model wrote the number of a neighbour.
    pub instead: Vec<usize>,
}

/// What the check says about one text.
#[derive(Debug, Default, Serialize)]
pub struct Check {
    /// How many values and quotations are in the source named for them.
    pub found: usize,
    pub doubts: Vec<Doubt>,
    /// How many values and quotations name no source.
    pub unnamed: usize,
    /// Those of them that are in none of the sources that were given.
    pub nowhere: Vec<String>,
    /// How many sentences say something, and the ones that have no mark.
    pub sentences: usize,
    pub silent: Vec<String>,
}

/// The check for an answer or a draft on the screen. It is made anew each time,
/// so it is also right for old answers, and for a draft somebody changed by hand.
#[tauri::command(async)]
pub fn check_sources(text: String, sources: Vec<Hit>) -> Check {
    check(&text, &sources)
}

/// What a text says with a source number, and that source does not have.
///
/// A mark stands for the text before it in its paragraph, up to the mark
/// before. What has no mark behind it is looked for in all sources.
pub fn check(answer: &str, sources: &[Hit]) -> Check {
    let mut out = Check::default();
    let everything = known(sources.iter());
    let passages: Vec<Passage> = sources.iter().map(Passage::new).collect();
    let mut in_code = false;
    for line in answer.lines() {
        if line.trim_start().starts_with("```") {
            in_code = !in_code;
            continue;
        }
        if in_code {
            continue;
        }
        let line = without_code(without_ordinal(line));
        // Sentences before the first mark lean on it. After a mark, a new
        // sentence starts from nothing.
        let mut waiting = String::new();
        for sentence in sentences(&line) {
            let (claims, after) = claims(sentence);
            if claims.is_empty() {
                waiting.push_str(sentence);
                waiting.push(' ');
                continue;
            }
            let mut compared = false;
            let mut earlier: &[usize] = &[];
            for (words, cited) in &claims {
                let said = std::mem::take(&mut waiting) + words;
                compared |= compare(&said, cited, earlier, &passages, &everything, &mut out);
                earlier = cited;
            }
            // "According to [1], it is 330 bar": the mark came first.
            if compared || !compare(&after, earlier, &[], &passages, &everything, &mut out) {
                unnamed(&after, sources, &everything, &mut out);
            }
        }
        unnamed(&without_marks(&waiting), sources, &everything, &mut out);
    }
    each_sentence(answer, |s, _| {
        if words(s).len() > 2 {
            out.sentences += 1;
            if numbers(s).is_empty() {
                out.silent.push(without_ordinal(s).trim().to_string());
            }
        }
        Vec::new()
    });
    out
}

/// Look up what `said` states in the sources that are `cited` for it. In "The
/// new one [1] has 330 bar and the old one [2] 300", the words between two
/// marks can belong to the `earlier` one too. False when there is nothing to
/// look up.
fn compare(said: &str, cited: &[usize], earlier: &[usize], passages: &[Passage], everything: &HashSet<String>, out: &mut Check) -> bool {
    let mut look = |found: bool, kind, what: String, sources: &[usize], instead: Vec<usize>| {
        if found {
            out.found += 1;
        } else if !out.doubts.iter().any(|d| d.kind == kind && d.what == what && d.sources == sources) {
            out.doubts.push(Doubt { kind, what, sources: sources.to_vec(), instead });
        }
    };
    let there = |n: &usize| passages.iter().any(|p| p.hit.n == *n);
    for n in cited.iter().filter(|n| !there(n)) {
        look(false, Kind::Source, n.to_string(), &[*n], Vec::new());
    }
    let said = &without_missing(said, passages.iter().map(|p| p.hit));
    let (quotes, values) = (quotes(said), values(said));
    if !cited.iter().any(there) || (quotes.is_empty() && values.is_empty()) {
        return false;
    }
    let given: Vec<&Hit> = passages.iter().map(|p| p.hit).filter(|s| cited.contains(&s.n) || earlier.contains(&s.n)).collect();
    for q in quotes {
        let found = given.iter().any(|s| holds(s, &q));
        let instead = if found { None } else { passages.iter().find(|p| holds(p.hit, &q)).map(|p| p.hit.n) };
        look(found, Kind::Quotation, q, cited, instead.into_iter().collect());
    }
    let known = known(given.iter().copied());
    for v in values {
        let found = v.is_in(&known);
        // "Under section 8, ..." says where, and the heading can be on the page before.
        if !found && v.is_in(everything) && is_place(said, &v.written) {
            continue;
        }
        let instead = if found { Vec::new() } else { passages_for(said, passages, false) };
        look(found, Kind::Number, v.written, cited, instead.into_iter().filter(|n| !cited.contains(n)).collect());
    }
    true
}

/// "Section 8", "clauses 4.1 and 4.2": a number that says where something is.
fn is_place(text: &str, written: &str) -> bool {
    const PLACES: &[&str] = &["section", "clause", "article", "paragraph", "schedule", "exhibit", "chapter", "page", "table", "figure", "item", "\u{a7}"];
    text.match_indices(written).any(|(at, _)| {
        let before = text[..at].to_lowercase();
        before.split_whitespace().rev().take(3).any(|w| {
            let w = w.trim_matches(|c: char| !c.is_alphanumeric() && c != '\u{a7}');
            PLACES.contains(&w.strip_suffix('s').unwrap_or(w)) || PLACES.contains(&w)
        })
    })
}

/// Count what `said` states without a mark, and look for it everywhere. That
/// says less than a named source: the value may belong to something else there.
fn unnamed(said: &str, sources: &[Hit], everything: &HashSet<String>, out: &mut Check) {
    let mut look = |found: bool, what: String| {
        out.unnamed += 1;
        if !found && !out.nowhere.contains(&what) {
            out.nowhere.push(what);
        }
    };
    let said = &without_missing(said, sources.iter());
    for q in quotes(said) {
        look(sources.iter().any(|s| holds(s, &q)), q);
    }
    // A number in a name, "qwen3.5:4b", says nothing by itself. A name that is
    // on no page is still worth a word.
    let names: Vec<&str> = said.split_whitespace().filter_map(name).collect();
    for v in values(said) {
        if names.iter().any(|n| n.contains(&v.written)) && v.is_in(everything) {
            continue;
        }
        look(v.is_in(everything), v.written);
    }
}

/// Every value of these sources, and of where they are: the file and the page.
fn known<'a>(sources: impl Iterator<Item = &'a Hit>) -> HashSet<String> {
    sources.flat_map(|s| known_values(&format!("{}\n{}", place(s), s.text))).collect()
}

/// A sentence as the words before each group of marks, with the numbers of
/// that group, and the words after the last one.
fn claims(sentence: &str) -> (Vec<(String, Vec<usize>)>, String) {
    let mut out: Vec<(String, Vec<usize>)> = Vec::new();
    let mut words = String::new();
    let mut rest = sentence;
    while let Some(at) = rest.find('[') {
        words.push_str(&rest[..at]);
        rest = &rest[at..];
        let end = rest.find(']').map_or(1, |e| e + 1);
        // One mark at a time, so `numbers` alone decides what a mark is.
        let next = rest[end..].chars().next().map_or(0, char::len_utf8);
        match numbers(&rest[..end + next])[..] {
            [n] => match out.last_mut() {
                Some((_, group)) if !words.contains(char::is_alphanumeric) => group.push(n),
                _ => out.push((std::mem::take(&mut words), vec![n])),
            },
            _ => words.push_str(&rest[..end]),
        }
        rest = &rest[end..];
    }
    words.push_str(rest);
    (out.into_iter().map(|(w, n)| (without_marks(&w), n)).collect(), without_marks(&words))
}

/// The line without the number of its list item, or of its table row: "3. ",
/// "## 3) ", "| 3 | ". That one counts, and says nothing.
fn without_ordinal(line: &str) -> &str {
    let text = line.trim_start_matches(|c: char| c.is_whitespace() || matches!(c, '#' | '>' | '-' | '*' | '|'));
    let rest = text.trim_start_matches(|c: char| c.is_ascii_digit());
    let counts = rest.len() < text.len()
        && (rest.starts_with(". ") || rest.starts_with(") ") || (line.trim_start().starts_with('|') && rest.trim_start_matches(['*', ' ']).starts_with('|')));
    if counts { rest } else { line }
}

/// The line without its `code`.
fn without_code(line: &str) -> String {
    line.split('`').step_by(2).collect::<Vec<_>>().join(" ")
}

/// The text without its marks and links, whose numbers are no values.
fn without_marks(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some((before, after)) = rest.split_once('[') {
        out.push_str(before);
        match after.split_once(']') {
            Some((mark, next)) if !mark.is_empty() && mark.chars().all(|c| c.is_ascii_digit() || c == ':') => {
                // Nor is the room before it: "820 euros [7]."
                if out.ends_with(' ') && next.chars().next().is_none_or(|c| c.is_whitespace() || ".,;:!?)".contains(c)) {
                    out.pop();
                }
                rest = match next.strip_prefix('(').and_then(|link| link.split_once(')')) {
                    Some((_, after_link)) => after_link,
                    None => next,
                };
            }
            _ => {
                out.push('[');
                rest = after;
            }
        }
    }
    out + rest
}

/// Split after `. `, but keep a `[n]` written after the full stop with the
/// sentence it belongs to, and "p. 7" in one piece: a mark once stood in it.
pub fn sentences(line: &str) -> Vec<&str> {
    const SHORT: &[&str] = &["p", "pp", "no", "nos", "nr", "fig", "figs", "sec", "art", "cl", "ch", "vol", "para", "eq"];
    let is_short = |before: &str| {
        let word = before.rsplit(|c: char| !c.is_alphanumeric()).next().unwrap_or_default();
        SHORT.contains(&word.to_lowercase().as_str())
    };
    let mut out = Vec::new();
    let mut start = 0;
    for (i, _) in line.match_indices(". ") {
        let rest = &line[i + 2..];
        let one_piece = rest.starts_with(|c: char| c.is_ascii_digit()) && is_short(&line[start..i]);
        if !rest.starts_with('[') && !one_piece {
            out.push(&line[start..i + 1]);
            start = i + 2;
        }
    }
    out.push(&line[start..]);
    out
}

/// The source numbers a text points to.
pub fn numbers(text: &str) -> Vec<usize> {
    let mut out: Vec<usize> = text
        .split('[')
        .skip(1)
        .filter_map(|p| p.split_once(']'))
        .filter(|(n, rest)| (1..=3).contains(&n.len()) && !rest.starts_with('('))
        .filter_map(|(n, _)| n.parse().ok())
        .collect();
    out.sort_unstable();
    out.dedup();
    out
}

/// The answer with each time it uses as a mark, `[0:40]`, as the number of the
/// source that was said in. A small model still writes one now and then, and it
/// led nowhere (T9.101). Only a time that starts a line of exactly one given
/// recording is changed; anything else stays as the model wrote it.
pub fn times_to_numbers(answer: &str, sources: &[Hit]) -> String {
    let source_at = |mark: &str| {
        // "0:37-0:40" starts at its first time.
        let at = mark.split(['-', '\u{2013}']).next()?.trim();
        if !at.contains(':') || !at.chars().all(|c| c.is_ascii_digit() || c == ':') {
            return None;
        }
        let line = format!("[{}]", at);
        let mut said = sources.iter().filter(|s| is_recording(&s.file) && s.text.lines().any(|l| l.starts_with(&line)));
        let first = said.next()?;
        said.all(|s| s.object_id == first.object_id).then_some(first.n)
    };
    let mut out = String::with_capacity(answer.len());
    let mut in_code = false;
    for line in answer.split_inclusive('\n') {
        if line.trim_start().starts_with("```") {
            in_code = !in_code;
        }
        let mut rest = line;
        while let Some((before, after)) = rest.split_once('[').filter(|_| !in_code) {
            out.push_str(before);
            let found = after.split_once(']').filter(|(_, next)| !next.starts_with('('));
            match found.and_then(|(mark, next)| Some((source_at(mark)?, next))) {
                Some((n, next)) => {
                    let mark = format!("[{}]", n);
                    if !(before.is_empty() && out.ends_with(&mark)) {
                        out.push_str(&mark);
                    }
                    rest = next;
                }
                None => {
                    out.push('[');
                    rest = after;
                }
            }
        }
        out.push_str(rest);
    }
    out
}

/// The answer with a mark behind each sentence that states a value and names
/// no source, where a passage has the same values and the same words (T11.17).
/// Small models forget the mark, most of all in tables. No model is asked, and
/// where no passage fits, the sentence stays as it is.
pub fn name_sources(answer: &str, sources: &[Hit]) -> String {
    let passages: Vec<Passage> = sources.iter().map(Passage::new).collect();
    // What stands before a mark leans on it already.
    let named = each_sentence(answer, |s, leans| if leans { Vec::new() } else { passages_for(s, &passages, false) });
    // A mark also speaks for what stands before it in its paragraph. Where that
    // would cause a warning, the line stays as the model wrote it.
    let doubts = |line: &str| check(line, sources).doubts.len();
    let lines = answer.split_inclusive('\n').zip(named.split_inclusive('\n'));
    lines.map(|(was, is)| if was != is && doubts(is) > doubts(was) { was } else { is }).collect()
}

/// The same for a text from somewhere else (T11.14). Here every sentence gets
/// the passage that is about the same thing, also when a value differs, so that
/// the check can name the difference. The sources get their numbers in the
/// order in which the text needs them.
pub fn name_closest(text: &str, sources: &mut [Hit]) -> String {
    for (i, s) in sources.iter_mut().enumerate() {
        s.n = i;
    }
    let mut order: Vec<usize> = Vec::new();
    let out = {
        let passages: Vec<Passage> = sources.iter().map(Passage::new).collect();
        each_sentence(&without_marks(text), |s, _| {
            let mut marks: Vec<usize> = passages_for(s, &passages, true)
                .into_iter()
                .map(|i| order.iter().position(|o| *o == i).unwrap_or_else(|| {
                    order.push(i);
                    order.len() - 1
                }) + 1)
                .collect();
            marks.sort_unstable();
            marks
        })
    };
    let unused: Vec<usize> = (0..sources.len()).filter(|i| !order.contains(i)).collect();
    order.extend(unused);
    for (n, i) in order.into_iter().enumerate() {
        sources[i].n = n + 1;
    }
    sources.sort_by_key(|s| s.n);
    out
}

/// The sentences of a text that say something: what to search for.
pub fn statements(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    each_sentence(&without_marks(text), |s, _| {
        if words(s).len() > 2 {
            out.push(s.trim().to_string());
        }
        Vec::new()
    });
    out
}

/// Go through the sentences and the table rows, without headings and code. The
/// marks that `marks_for` gives back are written behind each. It is told if
/// the sentence has a mark, or stands before one in its paragraph.
fn each_sentence(answer: &str, mut marks_for: impl FnMut(&str, bool) -> Vec<usize>) -> String {
    // What a model thinks to itself is not the answer.
    let at = answer.rfind("</think>").map_or(0, |i| i + "</think>".len());
    // Stopped in the middle of its thoughts.
    if answer[at..].contains("<think>") {
        return answer.to_string();
    }
    let mut out = answer[..at].to_string();
    let lines: Vec<&str> = answer[at..].split_inclusive('\n').collect();
    let rule = |l: &&str| l.contains("--") && l.trim().starts_with('|') && l.chars().all(|c| "|-: \r\n".contains(c));
    let mut in_code = false;
    for (i, full) in lines.iter().enumerate() {
        let line = full.trim_end();
        let text = line.trim_start();
        let fence = text.starts_with("```");
        in_code ^= fence;
        let head = text.starts_with('#') || text.trim_end_matches('*').ends_with(':') || rule(full) || lines.get(i + 1).is_some_and(rule);
        if fence || in_code || head || text.is_empty() {
            out.push_str(full);
            continue;
        }
        let parts = if text.starts_with('|') { vec![line] } else { sentences(line) };
        let open = parts.iter().rposition(|p| !numbers(p).is_empty()).map_or(0, |n| n + 1);
        let named: Vec<String> = parts.iter().enumerate().map(|(n, p)| with_marks(p, &marks_for(p, n < open))).collect();
        out.push_str(&named.join(" "));
        out.push_str(&full[line.len()..]);
    }
    out
}

/// The marks go before the full stop, and into the last cell of a table row.
fn with_marks(sentence: &str, marks: &[usize]) -> String {
    if marks.is_empty() {
        return sentence.to_string();
    }
    let marks: String = marks.iter().map(|n| format!("[{n}]")).collect();
    let text = sentence.trim_end();
    if let Some(cells) = text.strip_suffix('|').filter(|_| text.trim_start().starts_with('|')) {
        return format!("{} {} |", cells.trim_end(), marks);
    }
    let body = text.trim_end_matches(['.', ':', ';', '!', '?']);
    format!("{} {}{}", body, marks, &text[body.len()..])
}

/// A source, ready to be compared with many sentences.
struct Passage<'a> {
    hit: &'a Hit,
    parts: Vec<Part>,
}

/// A sentence of a passage.
struct Part {
    values: HashSet<String>,
    words: HashSet<String>,
    /// Each value with the word right behind it: "20 minute".
    pairs: HashSet<String>,
}

impl Part {
    fn new(text: &str) -> Self {
        let tokens: Vec<&str> = text.split_whitespace().collect();
        let pairs = tokens.windows(2).flat_map(|t| {
            let next = words(t[1]);
            known_values(t[0]).into_iter().flat_map(move |v| next.iter().map(|w| format!("{v} {w}")).collect::<Vec<_>>())
        });
        Part { values: known_values(text).into_iter().collect(), words: words(text), pairs: pairs.collect() }
    }

    fn has(&self, v: &Value, unit: Option<&String>) -> bool {
        match unit {
            Some(u) => v.readings.iter().any(|r| self.pairs.contains(&format!("{r} {u}"))),
            None => v.is_in(&self.values),
        }
    }
}

impl<'a> Passage<'a> {
    fn new(hit: &'a Hit) -> Self {
        let text = without_marks(&hit.text);
        let mut parts: Vec<String> = vec![String::new()];
        for line in text.lines() {
            let l = line.trim_start();
            let item = l.trim_start_matches(|c: char| c.is_ascii_digit());
            // A blank line, a list item and a table row begin something new.
            // Any other line break is only the edge of the page.
            if l.is_empty() || l.starts_with(['-', '*', '|', '\u{2022}']) || (item.len() < l.len() && item.starts_with(['.', ')'])) {
                parts.push(String::new());
            }
            for (i, s) in sentences(l).into_iter().enumerate() {
                if i > 0 {
                    parts.push(String::new());
                }
                let last = parts.last_mut().expect("there is always one");
                last.push_str(s);
                last.push(' ');
            }
        }
        let parts = parts.iter().filter(|p| !p.trim().is_empty()).map(|p| Part::new(p)).collect();
        Passage { hit, parts }
    }

    /// What each three sentences in a row, or fewer, have of these words and
    /// values: one bit for each.
    fn windows(&self, about: &[&String], values: &[(&Value, Option<String>)]) -> Vec<(u64, u64)> {
        let bits = |has: &mut dyn Iterator<Item = bool>| has.enumerate().fold(0u64, |m, (i, h)| m | (u64::from(h) << i));
        let parts: Vec<(u64, u64)> = self
            .parts
            .iter()
            .map(|p| (bits(&mut about.iter().map(|w| p.words.contains(*w))), bits(&mut values.iter().map(|(v, unit)| p.has(v, unit.as_ref())))))
            .collect();
        let mut out = Vec::with_capacity(parts.len() * 3);
        for i in 0..parts.len() {
            let mut sum = (0, 0);
            for p in &parts[i..(i + 3).min(parts.len())] {
                sum = (sum.0 | p.0, sum.1 | p.1);
                out.push(sum);
            }
        }
        out
    }
}

/// The words that say what a sentence is about. As in `proof.ts`: "phone" and
/// "phones" are one word, and the words of every sentence do not count.
fn words(text: &str) -> HashSet<String> {
    const COMMON: &[&str] = &[
        "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "has", "have", "had", "its", "not", "but", "you", "your", "can",
        "must", "will", "all", "any", "into", "per", "each", "when", "then", "than", "there", "them", "they", "which", "also",
    ];
    let text = text.to_lowercase();
    let plain = text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() > 2 && !w.contains(|c: char| c.is_ascii_digit()) && !COMMON.contains(w))
        .map(|w| if w.chars().count() > 3 { w.strip_suffix('s').unwrap_or(w).to_string() } else { w.to_string() });
    plain.chain(text.split_whitespace().filter_map(name).map(String::from)).collect()
}

/// "HK-7731", "qwen3.5:4b": a number behind a letter is part of a name.
fn name(word: &str) -> Option<&str> {
    let word = word.trim_matches(|c: char| !c.is_alphanumeric());
    let digit = word.find(|c: char| c.is_ascii_digit())?;
    word[..digit].contains(char::is_alphabetic).then_some(word)
}

/// The sources that a sentence without a mark can name, in the order of their
/// numbers. None unless together they have all its values and quotations.
fn passages_for(sentence: &str, passages: &[Passage], closest: bool) -> Vec<usize> {
    let said = without_marks(&without_code(without_ordinal(sentence)));
    let (quotes, about) = (quotes(&said), words(&said));
    let only = |keep: &dyn Fn(&str) -> bool| said.split_whitespace().filter(|w| name(w).is_none_or(keep)).collect::<Vec<_>>().join(" ");
    let plain = only(&|_| false);
    // With no other number, "HK-7731" will do, but not the 2 of "Power2Ship".
    let values = Some(values(&plain)).filter(|v| !v.is_empty()).unwrap_or_else(|| values(&only(&|n| n.chars().filter(char::is_ascii_digit).count() > 1)));
    // Nothing to look up: most sentences of an answer.
    if !closest && quotes.is_empty() && values.is_empty() {
        return Vec::new();
    }
    // A wrong mark is worse than none. A small number is on every page, so it
    // needs more words beside it.
    let small = |v: &Value| v.written.chars().filter(char::is_ascii_digit).count() < 3;
    let telling = values.len() > 2 || !values.iter().all(small);
    let need = (about.len() * 3).div_ceil(10).max(if telling { 1 } else { 2 });
    // One bit for each. A sentence with more than 64 words is looked up by its first ones.
    let about: Vec<&String> = about.iter().take(64).collect();
    // "10 times": a small number also needs the word behind it, beside it.
    let values: Vec<(&Value, Option<String>)> = values.iter().take(64).map(|v| (v, if small(v) { unit(&plain, &v.written) } else { None })).collect();
    let near: Vec<(usize, Vec<(u64, u64)>)> = passages.iter().map(|p| (p.hit.n, p.windows(&about, &values))).collect();

    let mut out: Vec<usize> = Vec::new();
    let mut open = values.iter().enumerate().fold(0u64, |m, (i, _)| m | (1 << i));
    let mut quoted = true;
    for q in &quotes {
        // Word for word: that needs nothing beside it.
        match passages.iter().find(|p| holds(p.hit, q)) {
            Some(p) => out.push(p.hit.n),
            None => quoted = false,
        }
        for (i, (v, _)) in values.iter().enumerate() {
            if values_in(q, v) {
                open &= !(1 << i);
            }
        }
    }
    // The place with the most of the values, then with the most of the words.
    // The first of equals: the search puts the best passage first.
    while quoted && open != 0 && out.len() < 4 {
        let mut best = (0, 0, 0, 0);
        for (n, windows) in &near {
            for (words, has) in windows {
                let (count, shared) = ((has & open).count_ones(), words.count_ones() as usize);
                if shared >= need && (count, shared) > (best.0, best.1) && count > 0 {
                    best = (count, shared, *n, has & open);
                }
            }
        }
        if best.0 == 0 {
            break;
        }
        open &= !best.3;
        out.push(best.2);
    }
    if quoted && open == 0 && !out.is_empty() {
        out.sort_unstable();
        out.dedup();
        return out;
    }
    if !closest {
        return Vec::new();
    }
    // About the same thing: half of its words, and not only one or two.
    let mut best = (about.len().div_ceil(2).max(3) - 1, None);
    for (n, windows) in &near {
        let most = windows.iter().map(|(words, _)| words.count_ones() as usize).max().unwrap_or(0);
        if most > best.0 {
            best = (most, Some(*n));
        }
    }
    best.1.into_iter().collect()
}

/// The word right behind a number, as `words` has it. Not a month: "3 March"
/// is also "March 3".
fn unit(text: &str, written: &str) -> Option<String> {
    let rest = text[text.find(written)? + written.len()..].trim_start_matches(['*', ' ', '-']);
    let word: String = rest.chars().take_while(|c| c.is_alphabetic()).collect();
    let month = known_values(&format!("1 {word}")).len() > 1;
    words(&word).into_iter().next().filter(|_| !month)
}

/// The value is a part of this quotation, and so looked up with it.
fn values_in(quote: &str, v: &Value) -> bool {
    values(quote).iter().any(|q| q.written == v.written)
}

/// The quoted spans long enough to look up.
fn quotes(text: &str) -> Vec<String> {
    spans(text).into_iter().map(|q| text[q].trim_matches(is_quote).trim().to_string()).filter(|q| letters(q).chars().count() >= QUOTATION).collect()
}

fn is_quote(c: char) -> bool {
    matches!(c, '"' | '\u{201c}' | '\u{201d}' | '\u{201e}' | '\u{ab}' | '\u{bb}')
}

/// Where the quoted spans are, with their quotation marks. A mark opens only
/// before a word and not behind one, so the 2" of a pipe opens nothing.
fn spans(text: &str) -> Vec<std::ops::Range<usize>> {
    let mut out = Vec::new();
    let mut open: Option<usize> = None;
    let mut before = ' ';
    for (i, c) in text.char_indices() {
        if is_quote(c) {
            let after = i + c.len_utf8();
            match open.take() {
                Some(from) => out.push(from..after),
                None if !before.is_alphanumeric() && !text[after..].starts_with(char::is_whitespace) => open = Some(i),
                None => {}
            }
        }
        before = c;
    }
    out
}

/// The text without the quoted words of which it says that they are missing:
/// "There is no 'warranty period' clause". They stay when a source has them.
fn without_missing<'a>(text: &str, sources: impl Iterator<Item = &'a Hit> + Clone) -> String {
    let (mut out, mut plain, mut last) = (String::new(), String::new(), 0);
    for q in spans(text) {
        out.push_str(&text[last..q.start]);
        plain.push_str(&text[last..q.start]);
        let words = text[q.clone()].trim_matches(is_quote);
        if !says_missing(&plain) || sources.clone().any(|s| holds(s, words)) {
            out.push_str(&text[q.clone()]);
        }
        last = q.end;
    }
    out + &text[last..]
}

/// The words before a quotation say that it is not there: "no specific ...",
/// "does not contain any ...". Only words from a list may stand between, so
/// "you may not ..." and "there is no doubt that ..." are not meant.
// ponytail: English only. Another language keeps the needless warning.
fn says_missing(before: &str) -> bool {
    const BETWEEN: &[&str] = &[
        "a", "an", "any", "such", "specific", "explicit", "express", "general", "fixed", "single", "separate", "standalone", "formal", "clear", "direct", "minimum", "maximum",
        "provision", "provisions", "clause", "clauses", "term", "terms", "wording", "language", "word", "words", "phrase", "mention", "like", "for", "of", "called", "named",
    ];
    const HAS: &[&str] = &["contain", "include", "have", "mention", "state", "set", "specify", "define", "provide", "say", "use", "list"];
    let (mut article, mut has, mut choice, mut free) = (false, false, false, 0);
    let mut words = before.split_whitespace().rev().peekable();
    while let Some(raw) = words.next() {
        let raw = raw.trim_matches(|c| c == '*' || c == '_').replace('\u{2019}', "'").to_lowercase();
        if raw.ends_with(['.', ';', ':', '!', '?', ')', '\u{2013}', '\u{2014}']) || raw == "-" {
            return false;
        }
        let w = raw.trim_matches(|c: char| !c.is_alphanumeric());
        match w {
            "" => choice |= raw == "/",
            "no" => return !raw.ends_with(','),
            "not" | "isn't" | "aren't" => return has || (article && (w != "not" || words.peek().is_some_and(|b| ["is", "are"].contains(&b.trim_matches('*'))))),
            _ if w.ends_with("n't") => return has,
            "or" => choice = true,
            _ if HAS.contains(&w) => has = true,
            _ if BETWEEN.contains(&w) => article |= ["a", "an", "any"].contains(&w),
            // "no dollar limit or ...": what is before the "or" is missing too.
            _ if choice && free < 3 && !raw.ends_with(',') => free += 1,
            _ => return false,
        }
    }
    false
}

/// Only the letters and digits, in lower case. So a line break, a word that is
/// parted at the end of a line, and bold text do not matter.
fn letters(text: &str) -> String {
    text.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// The quotation is in the passage, word for word. Between "..." words may be
/// left out, but what is there must come in the same order. "remain[s]" is a
/// change that the writer shows, so it counts as words left out.
fn holds(source: &Hit, quote: &str) -> bool {
    let page = without_marks(&source.text);
    let quote = quote.replace('\u{2026}', "...");
    let shown = without_brackets(&quote);
    // A page can end in the middle of a sentence, and then its number stands there.
    let no_numbers: String = page.lines().filter(|l| l.trim().is_empty() || l.chars().any(char::is_alphabetic)).collect::<Vec<_>>().join("\n");
    [letters(&page), letters(&no_numbers)].iter().any(|p| in_order(p, &quote) || (shown != quote && in_order(p, &shown)))
}

fn in_order(passage: &str, quote: &str) -> bool {
    let mut rest = passage;
    quote.split("...").map(letters).all(|part| match rest.find(&part) {
        Some(at) => {
            rest = &rest[at + part.len()..];
            true
        }
        None => false,
    })
}

/// "remain[s] in force" is "remain... in force".
fn without_brackets(quote: &str) -> String {
    let mut out = String::new();
    let mut rest = quote;
    while let Some((before, after)) = rest.split_once('[') {
        let Some((_, end)) = after.split_once(']') else { break };
        out.push_str(before);
        out.push_str("...");
        rest = end;
    }
    out + rest
}

/// A number as it is written, and what it can mean: "1,200" is 1200, or 1.2
/// where a comma is the decimal sign.
struct Value {
    written: String,
    readings: Vec<String>,
    /// The parts of a date such as 05.03.2026, or of numbers in a row.
    parts: Vec<String>,
    /// "1,287,500" is one number, and its parts mean nothing.
    whole: bool,
}

impl Value {
    fn is_in(&self, known: &HashSet<String>) -> bool {
        self.readings.iter().any(|r| known.contains(r)) || (!self.whole && self.parts.len() > 2 && self.parts.iter().all(|p| known.contains(p)))
    }
}

/// "007" is 7.
fn bare(digits: &str) -> String {
    let short = digits.trim_start_matches('0');
    if short.is_empty() { "0".into() } else { short.into() }
}

/// "2" and "50" are 2.5.
fn decimal(whole: &str, part: &str) -> String {
    match part.trim_end_matches('0') {
        "" => bare(whole),
        part => format!("{}.{}", bare(whole), part),
    }
}

fn values(text: &str) -> Vec<Value> {
    let chars: Vec<char> = text.chars().collect();
    let digits = |from: usize| chars[from.min(chars.len())..].iter().take_while(|c| c.is_ascii_digit()).count();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let first = digits(i);
        if first == 0 {
            i += 1;
            continue;
        }
        let from = i;
        let mut groups = vec![chars[i..i + first].iter().collect::<String>()];
        let mut signs = Vec::new();
        i += first;
        while let Some(&sign) = chars.get(i) {
            // "$30, 000", from a scan. No number in a row starts with 000.
            if sign == ',' && chars.get(i + 1) == Some(&' ') && digits(i + 2) == 3 && chars[i + 2..i + 5].iter().all(|c| *c == '0') {
                i += 1;
            }
            let n = digits(i + 1);
            let joins = match sign {
                '.' | ',' => n > 0,
                '\'' | '\u{2019}' | ' ' | '\u{a0}' | '\u{2009}' | '\u{202f}' => n == 3 && groups[0].len() <= 3 && signs.iter().all(|s| *s == sign),
                _ => false,
            };
            if !joins {
                break;
            }
            groups.push(chars[i + 1..i + 1 + n].iter().collect());
            signs.push(sign);
            i += 1 + n;
        }
        // "#3" is a place in a list.
        if from > 0 && chars[from - 1] == '#' {
            continue;
        }
        let thousands = |g: &[String]| g.len() > 1 && g[0].len() <= 3 && !g[0].starts_with('0') && g[1..].iter().all(|x| x.len() == 3);
        let mut readings = Vec::new();
        let last = groups.len() - 1;
        if last == 0 {
            readings.push(bare(&groups[0]));
        }
        let whole = thousands(&groups) && signs.iter().all(|s| *s == signs[0]);
        if whole {
            readings.push(groups.concat());
        }
        if matches!(signs.last(), Some('.' | ',')) {
            if last == 1 {
                // 1,250 can be 1.25. But nobody writes 12.000 for 12.
                if groups[1] != "000" || !thousands(&groups) {
                    readings.push(decimal(&groups[0], &groups[1]));
                }
            } else if thousands(&groups[..last]) && !signs[..last - 1].contains(&signs[last - 1]) {
                readings.push(decimal(&groups[..last].concat(), &groups[last]));
            } else {
                readings.push(groups.join("."));
            }
        }
        out.push(Value { written: chars[from..i].iter().collect(), readings, parts: groups.iter().map(|g| bare(g)).collect(), whole });
    }
    out
}

/// Every value a passage has, also the ones in words: "twenty minutes", and the
/// month in "5 March".
// ponytail: English words only. A passage in another language that writes a
// number as a word gives a warning too many. Add its words when somebody asks.
fn known_values(text: &str) -> Vec<String> {
    const ONES: [&str; 20] = [
        "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen",
        "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
    ];
    const TENS: [&str; 8] = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
    const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

    let mut out = Vec::new();
    for v in values(text) {
        // "Table 4 120 mm" is also a 4 and a 120, and a date is also its year.
        if (!v.whole && v.parts.len() > 2) || v.written.contains(' ') {
            out.extend(v.parts);
        }
        out.extend(v.readings);
    }
    let lower = text.to_lowercase();
    let words: Vec<&str> = lower.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    for (i, w) in words.iter().enumerate() {
        let number = |w: &str| w.starts_with(|c: char| c.is_ascii_digit());
        if let Some(n) = ONES.iter().position(|x| x == w) {
            out.push(n.to_string());
        } else if let Some(t) = TENS.iter().position(|x| x == w) {
            let one = words.get(i + 1).and_then(|w| ONES[1..10].iter().position(|x| x == w)).map_or(0, |n| n + 1);
            out.push(((t + 2) * 10 + one).to_string());
        } else if let Some(m) = MONTHS.iter().position(|m| w.starts_with(m)) {
            // "may" is a month only beside a number.
            if (i > 0 && number(words[i - 1])) || words.get(i + 1).is_some_and(|w| number(w)) {
                out.push((m + 1).to_string());
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hit(n: usize, text: &str) -> Hit {
        Hit { n, object_id: "o".into(), file: "m.pdf".into(), page: 1, heading: None, text: text.into() }
    }

    #[test]
    fn a_page_number_is_not_the_start_of_a_sentence() {
        assert_eq!(sentences("The list is needed (p. 7). It is on pp. 8 and 9, see Fig. 2. 3 are red."), ["The list is needed (p. 7).", "It is on pp. 8 and 9, see Fig. 2.", "3 are red."]);
        assert_eq!(sentences("The mass is 5 kg. 3 are red. [1] Yes"), ["The mass is 5 kg.", "3 are red. [1] Yes"]);
    }

    #[test]
    fn a_time_used_as_a_mark_becomes_its_source() {
        let said = |n, object_id: &str, text: &str| Hit { object_id: object_id.into(), file: "talk.m4a".into(), ..hit(n, text) };
        let s = [hit(1, "[0:40] is not a time here."), said(2, "a", "[0:37] Hello.\n[0:40] A pencil."), said(3, "a", "[1:02:07] The room.")];
        let now = |answer: &str| times_to_numbers(answer, &s);
        assert_eq!(now("A pencil [0:40]. The room [1:02:07]."), "A pencil [2]. The room [3].");
        assert_eq!(now("All of it [0:37][0:40][1:02:07]"), "All of it [2][3]", "one mark for one source");
        assert_eq!(now("From there on ([0:37-0:40])."), "From there on ([2]).");
        // A time nobody said, code, a link and other brackets stay.
        for same in ["At [0:41].", "```\n[0:40]\n```", "See [0:40](http://a).", "- [x] done [2] [", "At 0:40."] {
            assert_eq!(now(same), same);
        }
        // Two recordings with the same time: nobody knows which one is meant.
        let two = [said(1, "a", "[0:40] One."), said(2, "b", "[0:40] Two.")];
        assert_eq!(times_to_numbers("So [0:40].", &two), "So [0:40].");
    }

    /// What the check says about one answer, short enough to compare.
    fn said(answer: &str, sources: &[Hit]) -> Vec<String> {
        check(answer, sources).doubts.into_iter().map(|d| format!("{:?} {} {:?}", d.kind, d.what, d.sources)).collect()
    }

    const VALVE: &str = "The main relief valve is set to 330 bar and sealed\nby the manufac-\nturer. The tenant may keep one cat.";

    #[test]
    fn a_quotation_must_be_there_word_for_word() {
        let s = [hit(1, VALVE)];
        for real in [
            "It says \"The main relief valve is set to 330 bar\" [1].",
            "It says \u{201c}sealed by the manufacturer\u{201d} [1].",
            // The number may stand after the full stop.
            "It says \"sealed by the manufacturer.\" [1]",
            // Words left out, and said so.
            "It says \"The main relief valve ... sealed by the manufacturer\" [1].",
            // Too short to be a quotation: a name, or a word somebody marks.
            "The \"main\" valve [1].",
        ] {
            assert_eq!(said(real, &s), Vec::<String>::new(), "{real}");
        }
        // T11.12: half of the pieces were enough, so a wrong number and a
        // word that turns the meaning around went through.
        let wrong = said("It says \"The main relief valve is set to 930 bar and sealed by the manufacturer\" [1].", &s);
        assert!(wrong.iter().any(|d| d.starts_with("Quotation ")), "{wrong:?}");
        assert_eq!(said("It says \"The tenant may never keep one cat\" [1].", &s), ["Quotation The tenant may never keep one cat [1]"]);
        assert_eq!(said("It says \"replace the filter every two weeks\" [1].", &s), ["Quotation replace the filter every two weeks [1]"]);
    }

    #[test]
    fn a_number_must_be_in_the_source_that_is_named_for_it() {
        let s = [hit(1, VALVE), hit(2, "Change the oil after 1,200 hours, or on 2026-03-05. Use 2.50 l. Wait twenty minutes.")];
        for real in [
            "The valve is set to **330 bar** [1].",
            "Change the oil after 1200 h [2], or 1 200 h [2], or 1.200 h [2].",
            "By 5 March 2026 [2], with 2.5 l [2].",
            "Wait 20 minutes [2].",
            // Where the passage is counts as said by it: m.pdf, page 1.
            "Page 1 has it [1].",
            // Two marks: one of the two has it.
            "330 bar and 1,200 hours [1][2].",
            // The number of a list is not a value.
            "7. Change the oil [2].",
            // Nothing is named for it, so there is nothing to compare with.
            "The valve is set to 930 bar.",
        ] {
            assert_eq!(said(real, &s), Vec::<String>::new(), "{real}");
        }
        assert_eq!(said("The valve is set to 930 bar [1].", &s), ["Number 930 [1]"]);
        assert_eq!(said("The valve is set to 930 bar. [1]", &s), ["Number 930 [1]"]);
        // The right number, and the wrong source for it.
        assert_eq!(said("The valve is set to 330 bar [2].", &s), ["Number 330 [2]"]);
        // Each value once, also when it is said two times in a sentence.
        assert_eq!(said("930 bar, yes, 930 bar [1].", &s), ["Number 930 [1]"]);
        // A sentence before the marked one, in the same paragraph, leans on the same mark.
        assert_eq!(said("The valve is set to 930 bar. The maker sealed it [1].", &s), ["Number 930 [1]"]);
        // A row of a table is one claim.
        assert_eq!(said("| Valve | 930 bar | [1] |", &s), ["Number 930 [1]"]);
    }

    /// Seen in real answers, 2026-12-28: a true sentence after a mark was held
    /// against that mark.
    #[test]
    fn a_mark_stands_for_the_words_before_it() {
        let s = [hit(1, VALVE), hit(2, "The old one was set to 300 bar.")];
        for real in [
            "The old valve was set to 300 bar [2], so 330 bar is the new value.",
            "It says \"The old one was set to 300 bar.\" [2] Since the newer one counts, use 330 bar.",
            "| Valve | 300 bar [2] | 330 bar, and 10 minutes |",
            // Marks that come first: the words after them are theirs.
            "The new valve [1] is set to 330 bar and the old one [2] to 300 bar.",
            "According to [1], it is 330 bar.",
        ] {
            assert_eq!(said(real, &s), Vec::<String>::new(), "{real}");
        }
        assert_eq!(said("According to [1], it is 930 bar.", &s), ["Number 930 [1]"]);
        assert_eq!(said("It is 930 bar [1], and it was 300 bar [2].", &s), ["Number 930 [1]"]);
        assert_eq!(said("It is 330 bar [1], and it was 310 bar [2].", &s), ["Number 310 [2]"]);
        assert_eq!(said("Different: | 930 bar | [1] |", &s), ["Number 930 [1]"]);
    }

    #[test]
    fn it_counts_what_it_found() {
        let s = [hit(1, VALVE)];
        assert_eq!(check("330 bar, and \"sealed by the manufacturer\" [1]. No, 930 bar [1].", &s).found, 2);
        assert_eq!(check("The maker sealed it [1]. It is 330 bar.", &s).found, 0, "nothing to compare");
    }

    /// Seen in real answers, 2026-12-28: a small model named no source in many
    /// of its answers, and the app said nothing about it.
    #[test]
    fn it_counts_what_has_no_source() {
        let s = [hit(1, VALVE)];
        let none = |t: &str| check(t, &s).unnamed;
        assert_eq!(none("It is 330 bar, and \"sealed by the manufacturer\".\n\n| Valve | 930 bar |"), 3);
        assert_eq!(none("It is 330 bar [1]. Then wait 20 minutes."), 1);
        assert_eq!(none("It is 330 bar [1], and after that 20 minutes."), 1);
        assert_eq!(none("According to [1], it is 330 bar."), 0);
        assert_eq!(none("1. The maker sealed it.\n```\nx = 930\n```"), 0);

        // Without a mark, all that was given is searched.
        let nowhere = |t: &str| check(t, &s).nowhere;
        assert_eq!(nowhere("It is 330 bar, or 930 bar, or 930 bar."), ["930"]);
        assert_eq!(nowhere("It is \"sealed by the manufacturer\", or \"sealed by the customer\"."), ["sealed by the customer"]);
        assert_eq!(nowhere("It is 330 bar [1], and 930 bar."), ["930"]);
        assert_eq!(nowhere("It is 930 bar [1]."), Vec::<String>::new(), "that one is a doubt already");
    }

    #[test]
    fn a_source_that_was_never_given_is_named() {
        let s = [hit(1, VALVE)];
        assert_eq!(said("Use 330 bar [1]. Then wait [4].", &s), ["Source 4 [4]"]);
        // Code and links are not claims.
        assert_eq!(said("Do it firmly [1].\n```\nx[9] = 930\n```\nSee [2](http://a), and `x[9]`.", &s), Vec::<String>::new());
    }

    const RENT: &str = "2.1 The rent is 820 euros a month. It is due on the first day.\n\n2.2 Heating and water cost 110 euros a month.\n\n3.1 The Tenant pays a deposit of 1,640 euros before the first day.\n\n3.2 The Landlord pays it back within six weeks after the Tenant leaves.";

    /// T11.17: 354 of 404 numbers in real answers of small models named no source.
    #[test]
    fn a_number_without_a_source_gets_the_passage_that_has_it() {
        let s = [hit(1, VALVE), hit(2, RENT), hit(3, "The old main relief valve was set to 300 bar."), hit(4, "The press ran 9 minutes a day in ten tests.")];
        let now = |t: &str| name_sources(t, &s);
        assert_eq!(now("The rent is **820 euros** a month."), "The rent is **820 euros** a month [2].");
        assert_eq!(now("- Deposit: 1640 euros, paid before the first day"), "- Deposit: 1640 euros, paid before the first day [2]");
        assert_eq!(now("| What | Cost |\n|---|---|\n| Heating and water | 110 euros |\n"), "| What | Cost |\n|---|---|\n| Heating and water | 110 euros [2] |\n");
        assert_eq!(now("It says \"sealed by the manufacturer\"."), "It says \"sealed by the manufacturer\" [1].");
        // One value from here, and one from there.
        assert_eq!(now("The main relief valve was set to 300 bar, and now it is 330 bar."), "The main relief valve was set to 300 bar, and now it is 330 bar [1][3].");
        // Many values in one row need only its name.
        let t = [hit(1, "| | Clear | Quick |\n|---|---|---|\n| qwen3.5:4b | 1% | 3% |"), hit(2, "| Model | Clear | Faint | Quick |\n|---|---|---|---|\n| qwen3.5:4b | 1% | 3% | 2% |")];
        assert_eq!(name_sources("| qwen3.5:4b | **1%** | 3% | 2% |", &t), "| qwen3.5:4b | **1%** | 3% | 2% [2] |");
        // Only the sentence that has nothing yet.
        assert_eq!(now("The valve is set to 330 bar [1]. The rent is 820 euros."), "The valve is set to 330 bar [1]. The rent is 820 euros [2].");
        for same in [
            // A sum of the model, on no page.
            "Rent and heating cost 930 euros a month.",
            // The number is there, but as something else.
            "The film has 820 scenes.",
            "There are 6 of them.",
            "The tenant pays the rent 6 times.",
            // Both are in that sentence, but not together.
            "The press has 9 tests of ten minutes a day.",
            // It has a source, or leans on the next one.
            "The rent is 820 euros a month [2].",
            "The rent is 820 euros. It is due on the first day [2].",
            "The rent [2] is 820 euros a month.",
            // Nothing to look up.
            "The Tenant pays the rent.",
            "## The rent is 820 euros",
            "```\nrent = 820 euros a month\n```",
            "<think>The rent is 820 euros a month.</think>",
        ] {
            assert_eq!(now(same), same);
        }
        // What it adds is always found.
        let c = check(&now("The rent is 820 euros a month."), &s);
        assert_eq!((c.found, c.unnamed, c.doubts.len()), (1, 0, 0));
    }

    /// T11.14: in a text from somewhere else, the closest page is shown also
    /// when its number is another one, and for a sentence without a number.
    #[test]
    fn a_text_from_elsewhere_gets_its_closest_passage() {
        let now = |t: &str| name_closest(t, &mut [hit(0, VALVE), hit(0, RENT)]);
        // Numbered as the text needs them, and its own marks are gone.
        let mut s = [hit(0, "Nothing."), hit(0, VALVE), hit(0, RENT)];
        let text = name_closest("The tenant pays a deposit of 1,460 euros [7]. The main relief valve is set to 330 bar.", &mut s);
        assert_eq!(text, "The tenant pays a deposit of 1,460 euros [1]. The main relief valve is set to 330 bar [2].");
        assert_eq!(s.each_ref().map(|h| (h.n, h.text.as_str())), [(1, RENT), (2, VALVE), (3, "Nothing.")]);
        assert_eq!(said(&text, &s), ["Number 1,460 [1]"]);
        assert_eq!(now("The landlord pays it back within six weeks."), "The landlord pays it back within six weeks [1].");
        for same in ["The kitchen is new and very bright.", "Dear Mia,", "Total: 930 euros", "See [the page](http://a) and [this]."] {
            assert_eq!(now(same), same);
        }
        let c = check("Dear Mia,\n\nThe kitchen is new and bright. The rent is 820 euros a month [1].", &s);
        assert_eq!((c.sentences, c.silent), (2, vec!["The kitchen is new and bright.".to_string()]));
    }

    /// The contract exam: most wrong marks were the number of a neighbour.
    #[test]
    fn a_doubt_says_where_it_is_instead() {
        let s = [hit(1, VALVE), hit(2, RENT), hit(3, "8. Limits. Nobody pays more than 200 euros. The rent grows.")];
        let instead = |t: &str| check(t, &s).doubts.into_iter().map(|d| (d.what, d.instead)).collect::<Vec<_>>();
        assert_eq!(instead("The rent is 820 euros a month [1]."), [("820".to_string(), vec![2])]);
        assert_eq!(instead("It says \"sealed by the manufacturer\" [2]."), [("sealed by the manufacturer".to_string(), vec![1])]);
        // The number alone is not enough.
        assert_eq!(instead("The film has 820 scenes [1]."), [("820".to_string(), vec![])]);
        // The number of a section says where, and that can be on another page.
        assert_eq!(said("Under Section 8 the valve is set to 330 bar [1].", &s), Vec::<String>::new());
        assert_eq!(said("Under section 9.4 the valve is set to 330 bar [1].", &s), ["Number 9.4 [1]"]);
    }

    /// Both from the contract exam: a page ends in the middle of the sentence,
    /// and "remain[s]" is how a writer shows that they changed a word.
    #[test]
    fn a_page_number_or_a_marked_change_does_not_break_a_quotation() {
        let s = [hit(1, "It shall remain effective throughout the term until terminated\n\n-2-\n\nby either party with one year of notice, provided that nobody owes money.")];
        assert_eq!(said("It \"remain[s] effective throughout the term\" [1].", &s), Vec::<String>::new());
        assert_eq!(said("It runs \"until terminated by either party with one year of notice\" [1].", &s), Vec::<String>::new());
        assert_eq!(said("It runs \"until terminated by either party, provided that nobody owes money\" [1].", &s).len(), 1);
    }

    /// A mark at the end of a paragraph speaks for all of it. So the app adds
    /// none that it would have to warn about itself.
    #[test]
    fn an_added_mark_causes_no_warning() {
        let s = [hit(1, "Upon termination the parties lose the rights to use each other's marks (see Section 5.3). A party may end this agreement upon prior written notice.")];
        for answer in [
            "The term begins on March 3, 2000 and ends 15 months later. Upon termination under Section 5.3, the parties lose the rights to use each other's marks.",
            "It says \"upon prior written notice\", but not how long a party may wait to end this agreement, such as 30 days.",
        ] {
            let named = name_sources(answer, &s);
            assert_eq!(said(&named, &s), Vec::<String>::new(), "{named}");
        }
        assert_eq!(numbers(&name_sources("Upon termination under Section 5.3, the parties lose the rights to use each other's marks.", &s)), [1]);
    }

    /// 12,000 can be 12.000, but nobody means 12 by it, and 12 is on many pages.
    #[test]
    fn whole_thousands_are_not_a_small_number() {
        let s = [hit(1, "The fee is due on sales above $11,000 a month, for 12 months. The bolt is 1.25 mm thick.")];
        assert_eq!(said("The fee is due on sales above $12,000 a month [1].", &s), ["Number 12,000 [1]"]);
        assert_eq!(said("Die Gebühr gilt ab 11.000 Dollar im Monat [1].", &s), Vec::<String>::new());
        assert_eq!(said("The bolt is 1,250 mm thick [1].", &s), Vec::<String>::new());
        // Printed with a space, in a real contract.
        let s = [hit(1, "The fee is thirty thousand dollars ($30, 000). It needs rooms 12, 100 and 200.")];
        assert_eq!(said("The fee is $30,000 [1].", &s), Vec::<String>::new());
        assert_eq!(said("The fee is $12,100 [1].", &s), ["Number 12,100 [1]"]);
    }

    /// Only a date or a number in a row may be compared part by part.
    #[test]
    fn a_million_is_one_number() {
        let s = [hit(1, "The guarantee grows to $1,287,500 in year 2, from 5 March 2026 on.")];
        assert_eq!(said("The guarantee is $1,287,500 [1].", &s), Vec::<String>::new());
        assert_eq!(said("The guarantee is $2,287,500 [1].", &s), ["Number 2,287,500 [1]"]);
        assert_eq!(said("The guarantee is 2.287.500 dollars [1].", &s), ["Number 2.287.500 [1]"]);
        assert_eq!(said("The guarantee is 2 287 500 dollars [1].", &s), ["Number 2 287 500 [1]"]);
        assert_eq!(said("It starts on 5.3.2026 [1].", &s), Vec::<String>::new());
    }

    /// "There is no 'warranty period'" says itself that the words are not there.
    #[test]
    fn words_that_are_said_to_be_missing_are_no_quotation() {
        let s = [hit(1, "The seller mends defects. The rent is 900 euros. There is a cap on all damages.")];
        for t in [
            "There is no \"termination for convenience\" clause",
            "There isn't a separate, specific \"warranty period of 12 months\" defined",
            "The contract does **not** contain an explicit \"income sharing deal\" clause",
            "It doesn\u{2019}t include any \u{201c}right to audit books\u{201d}",
            "There is no provision like \"liability shall not exceed $500\"",
            "There is no dollar limit or \"shall not be liable\" clause",
            "There is no \"minimum royalty paid,\" \"minimum net sales,\" or \"minimum purchase commitment\"",
        ] {
            assert_eq!(said(&format!("{t} [1]."), &s), Vec::<String>::new(), "{t}");
            assert_eq!(check(&format!("{t}."), &s).nowhere, Vec::<String>::new(), "{t}");
        }
        // These say that the words are there, or they are there after all.
        for t in [
            "You may not \"sublet the flat to anyone\"",
            "There is no doubt that \"the rent is 800 euros\"",
            "There is no deposit, and \"the rent is 800 euros\"",
            "There is no deposit and \"the rent is 800 euros\"",
            "No, it says \"the rent is 800 euros\"",
            "It does not contain a cap. It says \"the rent is 800 euros\"",
            "You pay no later than \"the tenth day of a month\"",
            "The contract does not allow \"pets of any kind\"",
        ] {
            assert!(!said(&format!("{t} [1]."), &s).is_empty(), "{t}");
            assert!(!check(&format!("{t}."), &s).nowhere.is_empty(), "{t}");
        }
        assert_eq!(check("There is no \"cap on all damages\" [1].", &s).found, 1, "a person should see that it is there");
    }

    /// "Power2Ship" is a company. Its 2 is on every page that names it.
    #[test]
    fn a_digit_in_a_name_is_no_number() {
        let s = [hit(1, "Power2Ship sells the products of WLI to its customers and keeps the margin."), hit(2, "The kit HK-7731 holds the seal of the main valve.")];
        assert_eq!(numbers(&name_sources("Power2Ship keeps the margin of the products.", &s)), Vec::<usize>::new());
        assert_eq!(numbers(&name_sources("The kit HK-7731 holds the main seal.", &s)), [2]);
    }

    /// A person waits for this. Fifteen pages against six hundred passages
    /// take twelve times as long: 16 s in a debug build.
    #[test]
    fn a_long_text_is_named_quickly() {
        let page = |i: usize| (0..12).map(|k| format!("Part {i} of machine {k} needs {} litres of oil after {} hours of work.", i + k, i * 7 + k)).collect::<Vec<_>>().join("\n\n");
        let mut s: Vec<Hit> = (0..200).map(|i| hit(0, &page(i))).collect();
        let text = (0..100).map(|i| format!("In our workshop the machine 3 needs {} litres of oil after {} hours of work.", i + 3, i * 7 + 3)).collect::<Vec<_>>().join("\n");
        let start = std::time::Instant::now();
        let out = name_closest(&text, &mut s);
        assert_eq!(numbers(&out).len(), 100);
        assert!(start.elapsed().as_secs() < 10, "{:?} in a debug build", start.elapsed());
    }

    /// Not a test: what the check does to saved answers. ANUKRI_ANSWERS is a
    /// JSON list of { raw, sources }. Each row gets `named`, `check` and
    /// `before` (the check without the added marks), in ANUKRI_OUT. Run with
    /// `cargo test --lib real_answers -- --ignored`.
    #[test]
    #[ignore]
    fn real_answers() {
        let file = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("{name} is a file"));
        let mut rows: Vec<serde_json::Value> = serde_json::from_str(&std::fs::read_to_string(file("ANUKRI_ANSWERS")).unwrap()).unwrap();
        for r in rows.iter_mut() {
            let sources: Vec<Hit> = serde_json::from_value(r["sources"].clone()).unwrap();
            let raw = r["raw"].as_str().unwrap().to_string();
            let named = name_sources(&raw, &sources);
            r["before"] = serde_json::to_value(check(&raw, &sources)).unwrap();
            r["check"] = serde_json::to_value(check(&named, &sources)).unwrap();
            r["named"] = named.into();
        }
        std::fs::write(file("ANUKRI_OUT"), serde_json::to_string(&rows).unwrap()).unwrap();
    }
}
