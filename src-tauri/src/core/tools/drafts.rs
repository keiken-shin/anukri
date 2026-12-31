//! `write_draft` and `edit_draft`: the model makes and changes drafts.
//!
//! They replace `create_file` and the old guess that a long code block was an
//! artifact (T7.10). Every call that succeeds writes exactly one new version;
//! a call that fails writes nothing. The model may only touch drafts linked
//! to its own chat, so it cannot change one the person did not bring in.

use super::{arg_str, ToolContext};
use crate::core::cite;
use crate::core::diagram;
use crate::core::docs::Hit;
use crate::core::drafts::{self, NewVersion, KINDS};
use crate::db::Database;
use serde_json::{json, Value};

pub const WRITE: &str = "write_draft";
pub const EDIT: &str = "edit_draft";
pub const NAMES: &[&str] = &[WRITE, EDIT];

/// The longest a draft may be. A draft goes whole into the prompt while it is
/// open, and the window is 32768 tokens at about 3.2 characters each.
pub const MAX_DRAFT_CHARS: usize = 60_000;

const NOTE: &str = "The person sees the draft beside the chat. Do not repeat it; say in one or two sentences what you did, and leave the draft_id out.";

pub fn definitions() -> Vec<Value> {
    vec![
        json!({
            "type": "function",
            "function": {
                "name": WRITE,
                "description": "Write a draft for the person: a document, report, procedure, email, diagram, page or script they will keep, save or run. Use it for anything longer than a short answer. Without draft_id it makes a new draft; with draft_id it replaces that draft's whole text as a new version. The person sees the draft beside the chat, so do not repeat it in your reply.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "title": { "type": "string", "description": "A short title, also used as the file name." },
                        "kind": { "type": "string", "enum": KINDS, "description": "document for writing meant to be read (Markdown, starting with a # heading); code for a program or a web page; diagram for anything to draw, such as steps, a process, a mind map or a timeline (Mermaid text only, starting with flowchart TD, mindmap, sequenceDiagram or timeline, and nothing above that line; a timeline has one line for each event: January : Pump installed; put every flowchart label in double quotes: A[\"Check the oil\"]; no source numbers, and no colors unless the person asks)." },
                        "language": { "type": "string", "description": "For code only: html, python, javascript, typescript, rust, css, json, ..." },
                        "content": { "type": "string", "description": "The complete text of the draft." },
                        "change": { "type": "string", "description": "One short line saying what this version changed, such as 'First draft' or 'Step 3 made shorter'." },
                        "draft_id": { "type": "string", "description": "To write a new version of a draft in this chat. Leave out to make a new draft." }
                    },
                    "required": ["title", "kind", "content", "change"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": EDIT,
                "description": "Change part of a draft in this chat, as a new version. Each edit replaces text that must appear exactly once in the draft, copied exactly. Cheaper than write_draft for a small change to a long draft.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "draft_id": { "type": "string" },
                        "edits": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "properties": { "old": { "type": "string" }, "new": { "type": "string" } },
                                "required": ["old", "new"]
                            }
                        },
                        "change": { "type": "string", "description": "One short line saying what this version changed." }
                    },
                    "required": ["draft_id", "edits", "change"]
                }
            }
        }),
    ]
}

/// The whole diagram that this call would write, to try it first. None: the
/// call is not about a diagram, or it fails by itself.
pub fn diagram_in(name: &str, args: &Value, ctx: &ToolContext, db: &Database) -> Option<String> {
    let old = own_draft(args, ctx, db).ok().and_then(|id| drafts::get(db, &id).ok());
    let kind = old.map(|d| d.kind).or_else(|| kind_of(args).ok())?;
    if kind != diagram::KIND {
        return None;
    }
    let text = if name == EDIT { edited(args, ctx, db).ok()?.1 } else { text_of(args, &kind).to_string() };
    (!text.trim().is_empty()).then_some(text)
}

/// What the model reads when its diagram has a mistake in it.
pub fn not_drawn(why: &str, args: &Value) -> Value {
    // Small models forget the id on the second try, and start a new draft.
    let id = arg_str(args, "draft_id").map(str::trim).filter(|id| !id.is_empty());
    let again = id.map(|id| format!(" with draft_id {}", id)).unwrap_or_default();
    json!({ "error": format!(
        "Nothing was saved, because this diagram cannot be drawn.\n{}\n\
         In a flowchart, a box is one short name without spaces, and then its words in brackets and quotes: Tell[\"Tell Sam (on call)\"]. \
         A color has a line of its own at the end: style Tell fill:#f3c5bd\n\
         Correct that line and call the tool again{}.",
        why, again
    ) })
}

/// What `write` keeps of the content.
fn text_of<'a>(args: &'a Value, kind: &str) -> &'a str {
    let content = arg_str(args, "content").unwrap_or("");
    if kind == diagram::KIND { diagram::bare(content) } else { content }
}

fn kind_of(args: &Value) -> Result<String, String> {
    let kind = arg_str(args, "kind").map(|k| k.trim().to_ascii_lowercase()).unwrap_or_default();
    if !KINDS.contains(&kind.as_str()) {
        return Err(format!("kind must be one of: {}.", KINDS.join(", ")));
    }
    Ok(kind)
}

pub fn run(name: &str, args: &Value, ctx: &ToolContext, db: &Database) -> Value {
    let out = match name {
        WRITE => write(args, ctx, db),
        EDIT => edit(args, ctx, db),
        _ => Err(format!("Unknown draft tool: {}.", name)),
    };
    out.unwrap_or_else(|e| json!({ "error": e }))
}

/// The draft named by `draft_id`, if it is linked to this chat.
fn own_draft(args: &Value, ctx: &ToolContext, db: &Database) -> Result<String, String> {
    let id = arg_str(args, "draft_id").map(str::trim).unwrap_or("");
    if id.is_empty() || !drafts::is_linked(db, &ctx.session_id, id)? {
        return Err(format!(
            "{} is not one of this chat's drafts. Use an id from the list of drafts in this chat, or leave draft_id out to make a new draft.",
            if id.is_empty() { "That draft" } else { id }
        ));
    }
    Ok(id.to_string())
}

fn new_version<'a>(content: &'a str, change: &'a str, sources: Option<&'a str>, ctx: &'a ToolContext) -> NewVersion<'a> {
    NewVersion {
        content,
        change,
        made_by: "model",
        session_id: Some(&ctx.session_id),
        message_id: ctx.message_id.as_deref(),
        sources,
    }
}

/// A document with the marks that the model forgot (T11.17).
fn named(content: &str, kind: &str, ctx: &ToolContext) -> String {
    if kind != "document" {
        return content.to_string();
    }
    crate::core::cite::name_sources(content, &ctx.sources.all())
}

/// The passages behind the marks in `content`. `before` is the version that it
/// replaces: a mark from there still stands for the passage it had there.
fn sources_for(content: &str, before: Option<&drafts::Version>, ctx: &ToolContext) -> Option<String> {
    let mut kept: Vec<Hit> = ctx.sources.to_json(content, true).and_then(|j| serde_json::from_str(&j).ok()).unwrap_or_default();
    if let Some(before) = before {
        let (now, then) = (cite::numbers(content), cite::numbers(&before.content));
        for old in before.passages().into_iter().filter(|h| now.contains(&h.n) && then.contains(&h.n)) {
            match kept.iter().position(|h| h.n == old.n) {
                None => kept.push(old),
                // The draft is from another chat, and both chats have a source
                // with this number. Nobody knows which one is meant, and a
                // mark that leads to the wrong page is worse than none.
                Some(i) if (&kept[i].object_id, kept[i].page, &kept[i].text) != (&old.object_id, old.page, &old.text) => {
                    kept.remove(i);
                }
                Some(_) => {}
            }
        }
    }
    (!kept.is_empty()).then(|| serde_json::to_string(&kept).unwrap_or_default())
}

fn check_size(content: &str) -> Result<(), String> {
    if content.trim().is_empty() {
        return Err("content is empty. Write the whole draft.".into());
    }
    if content.chars().count() > MAX_DRAFT_CHARS {
        return Err(format!("The draft is longer than {} characters. Make it shorter, or split it into two drafts.", MAX_DRAFT_CHARS));
    }
    Ok(())
}

fn change_line(args: &Value, fallback: &str) -> String {
    arg_str(args, "change").map(str::trim).filter(|c| !c.is_empty()).unwrap_or(fallback).chars().take(200).collect()
}

fn ok(draft_id: &str, n: i64) -> Value {
    json!({ "draft_id": draft_id, "version": n, "note": NOTE })
}

fn write(args: &Value, ctx: &ToolContext, db: &Database) -> Result<Value, String> {
    check_size(arg_str(args, "content").unwrap_or(""))?;
    if args.get("draft_id").and_then(Value::as_str).is_some_and(|s| !s.trim().is_empty()) {
        let id = own_draft(args, ctx, db)?;
        let kind = drafts::get(db, &id)?.kind;
        let content = named(text_of(args, &kind), &kind, ctx);
        let (change, sources) = (change_line(args, "New version"), sources_for(&content, Some(&drafts::latest(db, &id)?), ctx));
        let v = drafts::add_version(db, &id, new_version(&content, &change, sources.as_deref(), ctx))?;
        return Ok(ok(&id, v.n));
    }
    let title = arg_str(args, "title").map(str::trim).unwrap_or("");
    if title.is_empty() {
        return Err("Give the draft a title.".into());
    }
    let kind = kind_of(args)?;
    let content = named(text_of(args, &kind), &kind, ctx);
    let language = arg_str(args, "language").map(|l| l.trim().to_ascii_lowercase()).filter(|l| !l.is_empty());
    if kind == "code" && language.is_none() {
        return Err("A code draft needs its language, such as html or python.".into());
    }
    let (change, sources) = (change_line(args, "First version"), sources_for(&content, None, ctx));
    let (d, v) = drafts::create(
        db,
        &ctx.session_id,
        &kind,
        title,
        if kind == "code" { language.as_deref() } else { None },
        new_version(&content, &change, sources.as_deref(), ctx),
    )?;
    Ok(ok(&d.id, v.n))
}

/// The draft and its text with the edits in it. Writes nothing.
fn edited(args: &Value, ctx: &ToolContext, db: &Database) -> Result<(String, String), String> {
    let id = own_draft(args, ctx, db)?;
    let edits = args.get("edits").and_then(Value::as_array).filter(|e| !e.is_empty()).ok_or("edits must be a list of { old, new }.")?;
    let kind = drafts::get(db, &id)?.kind;
    let mut body = drafts::latest(db, &id)?.content;
    // Every edit is checked against the text as the earlier edits left it,
    // and nothing is written unless all of them apply.
    for (i, e) in edits.iter().enumerate() {
        let (Some(old), Some(new)) = (arg_str(e, "old"), arg_str(e, "new")) else {
            return Err(format!("edit {} needs both old and new text.", i + 1));
        };
        if old.is_empty() {
            return Err(format!("edit {} has empty old text. Copy the exact text to replace.", i + 1));
        }
        match body.matches(old).count() {
            0 => return Err(format!("edit {}: that text was not found in the draft. Copy it exactly from the draft.", i + 1)),
            // Only the new words: a mark that the person took out stays out.
            1 => body = body.replacen(old, &named(new, &kind, ctx), 1),
            n => return Err(format!("edit {}: that text appears {} times in the draft. Include more of the text around it so it matches once only.", i + 1, n)),
        }
    }
    check_size(&body)?;
    Ok((id, body))
}

fn edit(args: &Value, ctx: &ToolContext, db: &Database) -> Result<Value, String> {
    let (id, body) = edited(args, ctx, db)?;
    let (change, sources) = (change_line(args, "Edited"), sources_for(&body, Some(&drafts::latest(db, &id)?), ctx));
    let v = drafts::add_version(db, &id, new_version(&body, &change, sources.as_deref(), ctx))?;
    Ok(ok(&id, v.n))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::drafts;

    fn db() -> Database {
        let db = Database::new(":memory:").unwrap();
        {
            let conn = db.conn.lock().unwrap();
            for s in ["s", "other"] {
                conn.execute("INSERT INTO sessions (id, title, created_at, updated_at) VALUES (?1, 't', 'now', 'now')", [s])
                    .unwrap();
            }
        }
        db
    }

    fn ctx() -> ToolContext {
        ToolContext { session_id: "s".into(), ..Default::default() }
    }

    fn id_of(out: &Value) -> String {
        out["draft_id"].as_str().unwrap_or_else(|| panic!("no draft_id in {}", out)).to_string()
    }

    fn write(db: &Database, ctx: &ToolContext, content: &str) -> Value {
        run(WRITE, &json!({"title": "Plan", "kind": "document", "content": content, "change": "First draft"}), ctx, db)
    }

    #[test]
    fn write_draft_makes_a_draft() {
        let db = db();
        let out = write(&db, &ctx(), "# Plan\nText");
        assert_eq!(out["version"], 1);
        assert!(out["note"].as_str().unwrap().contains("Do not repeat"));
        assert_eq!(drafts::latest(&db, &id_of(&out)).unwrap().content, "# Plan\nText");
    }

    #[test]
    fn a_diagram_is_tried_as_it_will_be_kept() {
        let (db, ctx) = (db(), ctx());
        let new = json!({"title": "Pump", "kind": "diagram", "content": "```mermaid\nflowchart TD\n  A --> B\n```", "change": "c"});
        assert_eq!(diagram_in(WRITE, &new, &ctx, &db).as_deref(), Some("flowchart TD\n  A --> B"));
        let id = id_of(&run(WRITE, &new, &ctx, &db));
        assert_eq!(drafts::latest(&db, &id).unwrap().content, "flowchart TD\n  A --> B");
        let change = json!({"draft_id": id, "edits": [{"old": "A --> B", "new": "A --> C"}], "change": "c"});
        assert_eq!(diagram_in(EDIT, &change, &ctx, &db).as_deref(), Some("flowchart TD\n  A --> C"));
        assert_eq!(drafts::latest(&db, &id).unwrap().n, 1, "trying it writes nothing");
        assert!(not_drawn("Line 2", &change)["error"].as_str().unwrap().contains(&id));
        let doc = json!({"title": "Plan", "kind": "document", "content": "x", "change": "c"});
        assert_eq!(diagram_in(WRITE, &doc, &ctx, &db), None);
    }

    #[test]
    fn write_draft_with_an_id_adds_a_version() {
        let db = db();
        let id = id_of(&write(&db, &ctx(), "one"));
        let out = run(WRITE, &json!({"draft_id": id, "title": "Plan", "kind": "document", "content": "two", "change": "Shorter"}), &ctx(), &db);
        assert_eq!(out["version"], 2, "{}", out);
        let v = drafts::latest(&db, &id).unwrap();
        assert_eq!((v.content.as_str(), v.change.as_str(), v.made_by.as_str()), ("two", "Shorter", "model"));
    }

    #[test]
    fn a_draft_from_another_chat_is_refused() {
        let db = db();
        let other = ToolContext { session_id: "other".into(), ..Default::default() };
        let id = id_of(&write(&db, &other, "theirs"));
        let w = run(WRITE, &json!({"draft_id": id, "title": "x", "kind": "document", "content": "mine", "change": "c"}), &ctx(), &db);
        let e = run(EDIT, &json!({"draft_id": id, "edits": [{"old": "theirs", "new": "mine"}], "change": "c"}), &ctx(), &db);
        let made_up = run(EDIT, &json!({"draft_id": "nope", "edits": [{"old": "a", "new": "b"}], "change": "c"}), &ctx(), &db);
        for out in [&w, &e, &made_up] {
            assert!(out["error"].as_str().unwrap().contains("not one of this chat's drafts"), "{}", out);
        }
        assert_eq!(drafts::versions(&db, &id).unwrap().len(), 1);
    }

    #[test]
    fn edit_draft_replaces_exact_text() {
        let db = db();
        let id = id_of(&write(&db, &ctx(), "one two three"));
        let out = run(EDIT, &json!({"draft_id": id, "edits": [{"old": "two", "new": "2"}, {"old": "three", "new": "3"}], "change": "Digits"}), &ctx(), &db);
        assert_eq!(out["version"], 2, "{}", out);
        assert_eq!(drafts::latest(&db, &id).unwrap().content, "one 2 3");
    }

    #[test]
    fn edit_draft_writes_nothing_when_text_is_missing_or_repeated() {
        let db = db();
        let id = id_of(&write(&db, &ctx(), "a a b"));
        let twice = run(EDIT, &json!({"draft_id": id, "edits": [{"old": "b", "new": "c"}, {"old": "a", "new": "x"}], "change": "c"}), &ctx(), &db);
        let e = twice["error"].as_str().unwrap();
        assert!(e.contains("edit 2") && e.contains("2 times"), "{}", e);
        let missing = run(EDIT, &json!({"draft_id": id, "edits": [{"old": "zzz", "new": "y"}], "change": "c"}), &ctx(), &db);
        let e = missing["error"].as_str().unwrap();
        assert!(e.contains("edit 1") && e.contains("not found"), "{}", e);
        assert_eq!(drafts::versions(&db, &id).unwrap().len(), 1);
    }

    #[test]
    fn a_document_names_the_source_the_model_forgot() {
        let db = db();
        let hit = |file: &str, text: &str| Hit { n: 0, object_id: file.into(), file: file.into(), page: 1, heading: None, text: text.into() };
        let c = ctx();
        c.sources.add(hit("contract.pdf", "The rent is 820 euros a month."));
        let id = id_of(&write(&db, &c, "The rent is 820 euros a month.\n\nThe end."));
        let v = drafts::latest(&db, &id).unwrap();
        assert_eq!(v.content, "The rent is 820 euros a month [1].\n\nThe end.");
        assert_eq!(v.passages()[0].file, "contract.pdf");
        let code = run(WRITE, &json!({"title": "P", "kind": "code", "language": "python", "content": "rent is 820 euros a month", "change": "c"}), &c, &db);
        assert_eq!(drafts::latest(&db, &id_of(&code)).unwrap().content, "rent is 820 euros a month");

        // Another chat, where source 1 is something else: [1] must not lead there.
        drafts::link(&db, "other", &id).unwrap();
        let o = ToolContext { session_id: "other".into(), ..Default::default() };
        o.sources.add(hit("cats.pdf", "A cat sleeps 15 hours."));
        run(EDIT, &json!({"draft_id": id, "edits": [{"old": "The end.", "new": "Bye."}], "change": "c"}), &o, &db);
        assert!(drafts::latest(&db, &id).unwrap().passages().iter().all(|h| h.n != 1));

        // Where the numbers go on from the draft, both lead to their page.
        let n = ToolContext { session_id: "s".into(), ..Default::default() };
        n.sources.go_on_from(vec![v.passages()]);
        n.sources.add(hit("cats.pdf", "A cat sleeps 15 hours."));
        drafts::revert(&db, &id, 1, None).unwrap();
        run(EDIT, &json!({"draft_id": id, "edits": [{"old": "The end.", "new": "The cat sleeps 15 hours."}], "change": "c"}), &n, &db);
        let v = drafts::latest(&db, &id).unwrap();
        assert_eq!(v.content, "The rent is 820 euros a month [1].\n\nThe cat sleeps 15 hours [2].");
        let files: Vec<String> = v.passages().into_iter().map(|h| format!("{} {}", h.n, h.file)).collect();
        assert!(files.contains(&"1 contract.pdf".into()) && files.contains(&"2 cats.pdf".into()), "{files:?}");
    }

    #[test]
    fn code_needs_a_language() {
        let out = run(WRITE, &json!({"title": "Page", "kind": "code", "content": "<p>", "change": "c"}), &ctx(), &db());
        assert!(out["error"].as_str().unwrap().contains("language"), "{}", out);
        let ok = run(WRITE, &json!({"title": "Page", "kind": "code", "language": "HTML", "content": "<p>", "change": "c"}), &ctx(), &db());
        assert_eq!(ok["version"], 1, "{}", ok);
    }

    #[test]
    fn empty_content_or_title_is_refused() {
        let db = db();
        for args in [
            json!({"title": "", "kind": "document", "content": "x", "change": "c"}),
            json!({"title": "T", "kind": "document", "content": "  ", "change": "c"}),
            json!({"title": "T", "kind": "poem", "content": "x", "change": "c"}),
        ] {
            assert!(run(WRITE, &args, &ctx(), &db)["error"].is_string(), "{}", args);
        }
        assert!(drafts::list(&db, None, None, None).unwrap().is_empty());
    }

    #[test]
    fn a_missing_change_line_gets_a_plain_one() {
        let db = db();
        let out = run(WRITE, &json!({"title": "T", "kind": "document", "content": "x"}), &ctx(), &db);
        assert_eq!(drafts::latest(&db, &id_of(&out)).unwrap().change, "First version");
    }

    #[test]
    fn sources_and_message_are_recorded() {
        let db = db();
        let ctx = ToolContext { session_id: "s".into(), message_id: Some("m1".into()), ..Default::default() };
        ctx.sources.add(crate::core::docs::Hit {
            n: 0,
            object_id: "o".into(),
            file: "manual.pdf".into(),
            page: 4,
            heading: None,
            text: "Flush for 10 minutes.".into(),
        });
        let v = drafts::latest(&db, &id_of(&write(&db, &ctx, "Flush [1]"))).unwrap();
        assert_eq!(v.message_id.as_deref(), Some("m1"));
        assert!(v.sources.unwrap().contains("manual.pdf"));
    }
}
