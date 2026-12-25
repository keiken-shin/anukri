//! Does an answer's `[n]` lead anywhere, and is what it quotes really there?
//!
//! T9.22. Mechanical on purpose: no model, no I/O. It counts what cannot be
//! found and reports it; it never refuses an answer, and changes only a mark
//! written as a time (`times_to_numbers`).
//!
//! Only quoted spans are looked up in a passage. People paraphrase, and a
//! check on every sentence would cry wolf until somebody turned it off.

use crate::core::docs::{is_recording, Hit};

/// How many characters of a quotation are compared at a time. A quotation is
/// found when at least half of these windows occur in the passage, so a line
/// break or one changed word does not count against it.
const WINDOW: usize = 12;

/// Source numbers no passage carries, plus quotations their passage does not
/// contain.
pub fn unfound(answer: &str, sources: &[Hit]) -> usize {
    let mut count = 0;
    let mut in_code = false;
    for line in answer.lines() {
        if line.trim_start().starts_with("```") {
            in_code = !in_code;
            continue;
        }
        if in_code {
            continue;
        }
        for sentence in sentences(line) {
            let cited = numbers(sentence);
            count += cited.iter().filter(|n| !sources.iter().any(|s| s.n == **n)).count();
            let passages: Vec<String> =
                sources.iter().filter(|s| cited.contains(&s.n)).map(|s| plain(&s.text)).collect();
            if !passages.is_empty() {
                count += quotes(sentence).iter().filter(|q| !passages.iter().any(|p| contains(p, q))).count();
            }
        }
    }
    count
}

/// Split after `. `, but keep a `[n]` written after the full stop with the
/// sentence it belongs to.
fn sentences(line: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0;
    for (i, _) in line.match_indices(". ") {
        let rest = &line[i + 2..];
        if !rest.starts_with('[') {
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

/// The quoted spans long enough to look up.
fn quotes(text: &str) -> Vec<String> {
    let straight = text.replace(['\u{201c}', '\u{201d}'], "\"");
    straight
        .split('"')
        .skip(1)
        .step_by(2)
        .map(plain)
        .filter(|q| q.chars().count() >= WINDOW)
        .collect()
}

/// Lower case letters and digits with single spaces, so punctuation, Markdown
/// and line breaks do not matter.
fn plain(text: &str) -> String {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn contains(passage: &str, quote: &str) -> bool {
    let q: Vec<char> = quote.chars().collect();
    let windows: Vec<String> = q.windows(WINDOW).map(|w| w.iter().collect()).collect();
    let found = windows.iter().filter(|w| passage.contains(w.as_str())).count();
    found * 2 >= windows.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hit(n: usize, text: &str) -> Hit {
        Hit { n, object_id: "o".into(), file: "m.pdf".into(), page: 1, heading: None, text: text.into() }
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

    #[test]
    fn counts_numbers_and_quotations_nobody_can_find() {
        let s = [hit(1, "Tighten the coupling bolts\nto 85 Nm in a cross pattern.")];
        // Right number, right words.
        assert_eq!(unfound("Use 85 Nm [1]. It says \"tighten the coupling bolts to 85 Nm\" [1].", &s), 0);
        // A source that was never given.
        assert_eq!(unfound("Use 85 Nm [1]. Then wait [4].", &s), 1);
        // A quotation the passage does not hold.
        assert_eq!(unfound("It says \"replace the filter every 500 hours\" [1].", &s), 1);
        // The number may stand after the full stop.
        assert_eq!(unfound("It says \"replace the filter every 500 hours\". [1]", &s), 1);
        // Paraphrase is never counted, and neither is code or a link.
        assert_eq!(unfound("Do the bolts up firmly [1].\n```\nx[9]\n```\nSee [2](http://a).", &s), 0);
    }
}
