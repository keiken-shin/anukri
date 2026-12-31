//! The document tools: how the model works through long documents the way a
//! person would, instead of answering from whatever the first search found.
//!
//! - `search_documents`: passages by meaning and key words. Before every
//!   answer the run already searches with the user's message; this is for
//!   follow-ups (a section the first passages point to, a term defined
//!   elsewhere) and for files kept out of automatic search.
//! - `read_document`: whole pages, to read a passage in its context, or a
//!   table that a search cut in half.
//! - `find_in_documents`: an exact term, such as a part number or a code,
//!   which search by meaning is weak at.
//!
//! Every passage a tool returns is numbered in the run's `Sources`, so the
//! answer cites it as [n] and the app can check that number afterwards.

use super::{arg_str, arg_usize, ToolContext};
use crate::core::docs::{self, Hit};
use crate::core::work;
use crate::db::Database;
use serde_json::{json, Value};

pub const SEARCH: &str = "search_documents";
pub const READ: &str = "read_document";
pub const FIND: &str = "find_in_documents";
pub const NAMES: &[&str] = &[SEARCH, READ, FIND];

/// Passages per search: about 3,500 tokens at most, a tenth of the window.
const K: usize = 6;
/// Pages per read: a manual page is up to about 3,000 characters.
const MAX_PAGES: usize = 4;
/// Characters per read, whatever the page count.
const MAX_READ_CHARS: usize = 12_000;
/// Places per exact search.
const MAX_FOUND: usize = 15;

pub fn definitions(ctx: &ToolContext) -> Vec<Value> {
    let docs = docs::names_for_prompt(&ctx.documents);
    vec![
        json!({
            "type": "function",
            "function": {
                "name": SEARCH,
                "description": format!(
                    "Search the documents of this chat and project for passages about a topic, by \
                     meaning and key words. Returns numbered passages with file and page. {} \
                     Documents: {}.",
                    docs::CITE_RULE, docs
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "What to look for, as a question or a few key words." }
                    },
                    "required": ["query"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": READ,
                "description": format!(
                    "Read whole pages of one document, to see a passage in its context or a table in \
                     full. Up to {} pages per call. A document without pages (Word, text) is read in \
                     parts instead, and `from_page` counts parts. The pages of a video or a recording \
                     are its minutes: page 1 is the first minute. Each page comes back numbered as a \
                     source. {}",
                    MAX_PAGES, docs::CITE_RULE
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "file": { "type": "string", "description": "The document's name, as listed." },
                        "from_page": { "type": "integer", "description": "First page (or part) to read, from 1." },
                        "to_page": { "type": "integer", "description": "Optional last page (or part). Without it you get one page, or the next few when you go on from the page before." }
                    },
                    "required": ["file", "from_page"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": FIND,
                "description": format!(
                    "Find every page where an exact word or term occurs, in any case: a part number, \
                     a code, a name, a figure. Better than search for exact terms. Returns numbered \
                     places with the text around each. {}",
                    docs::CITE_RULE
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "text": { "type": "string", "description": "The exact text to find." }
                    },
                    "required": ["text"]
                }
            }
        }),
    ]
}

/// A numbered passage as a tool returns it.
fn passage(ctx: &ToolContext, h: Hit) -> Value {
    let place = docs::place(&h);
    let text = docs::words_for_model(&h);
    let n = ctx.sources.add(h);
    json!({ "source": n, "from": place, "text": text })
}

pub async fn run(name: &str, args: &Value, ctx: &ToolContext, db: &Database) -> Value {
    match name {
        SEARCH => search(args, ctx, db).await,
        READ => read(args, ctx, db),
        _ => find(args, ctx, db),
    }
}

async fn search(args: &Value, ctx: &ToolContext, db: &Database) -> Value {
    let Some(query) = arg_str(args, "query").filter(|q| !q.trim().is_empty()) else {
        return json!({ "error": "Give a query: what to look for in the documents." });
    };
    match docs::retrieve(db, &ctx.endpoint, &ctx.session_id, query, false, K).await.map(Option::unwrap_or_default) {
        Ok(hits) if hits.is_empty() => json!({
            "passages": [],
            "note": "Nothing in the documents matches that. Try other words, find_in_documents for an exact term, or tell the user it is not there."
        }),
        Ok(hits) => json!({ "passages": hits.into_iter().map(|h| passage(ctx, h)).collect::<Vec<_>>() }),
        Err(e) => json!({ "error": e }),
    }
}

/// The pages of this document that were read before this call.
fn read_before(ctx: &ToolContext, db: &Database, file: &str) -> Vec<usize> {
    let reads = work::reads(db, &ctx.session_id, &ctx.work_runs);
    reads.into_iter().find(|r| r.name == file).map(|r| r.numbers).unwrap_or_default()
}

/// The pages that this read left out: those that were passed over on the way to
/// it, and those that were asked for and did not fit. A small model asked for
/// pages 1 to 37, got 4, went on at page 38, and was sure that it had them all.
fn left_out(before: &[usize], from: usize, end: usize, asked: usize) -> Option<String> {
    let passed = if before.is_empty() { 1..1 } else { 1..from };
    let missing: Vec<usize> = passed.chain(end + 1..asked + 1).filter(|n| !before.contains(n)).collect();
    (!missing.is_empty()).then(|| work::ranges(&missing))
}

fn read(args: &Value, ctx: &ToolContext, db: &Database) -> Value {
    let Some(file) = arg_str(args, "file").filter(|f| !f.trim().is_empty()) else {
        return json!({ "error": "Give the document's name in `file`." });
    };
    let owners = docs::owners_for_session(db, &ctx.session_id);
    let Some((d, text)) = docs::find_document(db, &owners, file) else {
        return json!({ "error": format!("No ready document is called \"{}\". Documents: {}.", file, docs::names_for_prompt(&ctx.documents)) });
    };
    let pages = docs::pages_of(&text);
    let paged = pages.first().is_some_and(|p| p.number > 0);
    // (page number for the source, label, text), one per page or part.
    let units: Vec<(usize, Option<String>, String)> = if paged {
        pages.into_iter().map(|p| (p.number, None, p.text)).collect()
    } else {
        let parts = docs::parts_of(&text);
        let n = parts.len();
        parts.into_iter().enumerate().map(|(i, t)| (0, (n > 1).then(|| format!("part {} of {}", i + 1, n)), t)).collect()
    };
    let last = if paged { units.last().map_or(0, |u| u.0) } else { units.len() };
    let from = arg_usize(args, "from_page").unwrap_or(1).max(1);
    let most = from + MAX_PAGES - 1;
    let before = read_before(ctx, db, &d.name);
    // A small model never says how far to read, and went through 240 pages one
    // by one, with two steps for each.
    let goes_on = before.contains(&(from - 1));
    let to = arg_usize(args, "to_page").unwrap_or(if goes_on { most } else { from }).clamp(from, most);
    if from > last {
        let what = if paged { "pages" } else { "parts" };
        return json!({ "error": format!("\"{}\" has {} {}.", d.name, last, what) });
    }
    let mut out = Vec::new();
    let (mut used, mut end) = (0, from);
    for (i, (page, label, body)) in units.into_iter().enumerate() {
        let number = if paged { page } else { i + 1 };
        if number < from || number > to {
            continue;
        }
        if used > 0 && used + body.chars().count() > MAX_READ_CHARS {
            break;
        }
        used += body.chars().count();
        end = number;
        let hit = Hit { n: 0, object_id: d.object_id.clone(), file: d.name.clone(), page, heading: label, text: body };
        out.push(passage(ctx, hit));
    }
    let mut out = json!({
        "file": d.name,
        "of": if paged { format!("{} pages", last) } else { format!("{} parts", last) },
        "first": from,
        "last": end,
        "total": last,
        "pages": out,
    });
    let asked = arg_usize(args, "to_page").unwrap_or(end).min(last);
    if let Some(missing) = left_out(&before, from, end, asked) {
        out["not_read_yet"] = json!(missing);
    }
    out
}

fn find(args: &Value, ctx: &ToolContext, db: &Database) -> Value {
    let Some(text) = arg_str(args, "text").filter(|t| t.trim().chars().count() >= 2) else {
        return json!({ "error": "Give the exact text to find, at least 2 characters." });
    };
    let owners = docs::owners_for_session(db, &ctx.session_id);
    let (hits, total) = docs::find_exact(db, &owners, text, MAX_FOUND);
    if hits.is_empty() {
        return json!({ "places": [], "note": format!("\"{}\" does not occur in the documents.", text.trim()) });
    }
    let shown = hits.len();
    let mut out = json!({ "places": hits.into_iter().map(|h| passage(ctx, h)).collect::<Vec<_>>() });
    if total > shown {
        out["note"] = json!(format!("{} places in all; the first {} are shown. Narrow the text to see others.", total, shown));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_knows_what_was_read_and_what_was_passed_over() {
        let db = Database::new(":memory:").unwrap();
        db.conn.lock().unwrap().execute("INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('s', 'S', '', '')", []).unwrap();
        work::add_read(&db, "s", "r", READ, &json!({}), &json!({ "file": "M.pdf", "of": "9 pages", "first": 1, "last": 2, "total": 9 }));
        let ctx = ToolContext { session_id: "s".into(), work_runs: ["r".to_string()].into(), ..Default::default() };
        let before = read_before(&ctx, &db, "M.pdf");
        assert_eq!((before.as_slice(), read_before(&ctx, &db, "Other.pdf").len()), (&[1, 2][..], 0));
        assert_eq!((left_out(&before, 3, 6, 6), left_out(&before, 7, 8, 8).as_deref()), (None, Some("3-6")));
        assert_eq!(left_out(&[], 7, 7, 7), None, "a first look into a document");
        assert_eq!(left_out(&[], 1, 4, 37).as_deref(), Some("5-37"), "asked for more than it gets");
    }
}
