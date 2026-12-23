//! The two tools that let the agent edit its own memory.
//!
//! These are the first tools in this app that **write** anything. They are
//! safe to ship ahead of `edit_file` and `run_command` because what they can
//! touch is tiny and fixed: three rows, each with a hard character cap, in the
//! app's own database. There is no path, no shell, and nothing outside the
//! app to damage.

use super::{arg_str, ToolContext};
use crate::core::blocks;
use crate::db::Database;
use serde_json::{json, Value};

pub const APPEND: &str = "memory_append";
pub const REPLACE: &str = "memory_replace";
pub const NAMES: &[&str] = &[APPEND, REPLACE];

pub fn definitions() -> Vec<Value> {
    let labels = blocks::labels().join(", ");
    let purposes = blocks::offered()
        .map(|b| format!("{} ({})", b.label, b.purpose))
        .collect::<Vec<_>>()
        .join(" ");

    vec![
        json!({
            "type": "function",
            "function": {
                "name": APPEND,
                "description": format!(
                    "Add a line to one of your memory blocks, so it is still there in a later \
                     chat. Blocks: {} Write short, true statements. user_facts is about \
                     the person; the others are about this piece of work. If a block is full it is \
                     shortened first; use {} to correct or remove a line.",
                    purposes, REPLACE
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "block": { "type": "string", "description": format!("One of: {}.", labels) },
                        "text": { "type": "string", "description": "The line to add." }
                    },
                    "required": ["block", "text"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": REPLACE,
                "description": format!(
                    "Change or delete text already in a memory block. \"old\" must appear exactly \
                     once in the block, copied exactly. Leave \"new\" empty to delete the text. \
                     Blocks: {}.",
                    labels
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "block": { "type": "string", "description": format!("One of: {}.", labels) },
                        "old": { "type": "string", "description": "The exact text to replace." },
                        "new": { "type": "string", "description": "What to put in its place. Empty deletes it." }
                    },
                    "required": ["block", "old", "new"]
                }
            }
        }),
    ]
}

/// Would this text fail to fit as it stands?
fn too_full(db: &Database, ctx: &ToolContext, label: &str, text: &str) -> bool {
    blocks::get(db, &ctx.scope, label)
        .map(|b| text.trim().chars().count() + 1 > b.room())
        .unwrap_or(false)
}

pub async fn run(name: &str, args: &Value, ctx: &ToolContext, db: &Database) -> Value {
    let mut compacted = false;
    let Some(label) = arg_str(args, "block") else {
        return json!({ "error": format!("Say which block, one of: {}.", blocks::labels().join(", ")) });
    };
    if !blocks::labels().contains(&label) {
        return json!({
            "error": format!("There is no block called \"{}\". Use one of: {}.", label, blocks::labels().join(", "))
        });
    }

    let result = match name {
        APPEND => {
            let Some(text) = arg_str(args, "text") else {
                return json!({ "error": "Give the text to add." });
            };
            let first = blocks::append(db, &ctx.scope, label, text);
            // A full block must not stop the work (decided 2026-12-10). Shorten
            // it with the model, keeping the old text for undo, and try once
            // more. If compaction fails its checks, the original refusal
            // stands, with the reason added.
            if first.is_err() && too_full(db, ctx, label, text) && !ctx.endpoint.is_empty() {
                match blocks::compact(db, &ctx.endpoint, &ctx.helper_model, &ctx.scope, label).await {
                    Ok(_) => {
                        compacted = true;
                        blocks::append(db, &ctx.scope, label, text)
                    }
                    Err(e) => first.map_err(|orig| format!("{} {}", orig, e)),
                }
            } else {
                first
            }
        }
        REPLACE => {
            let Some(old) = arg_str(args, "old") else {
                return json!({ "error": "Give the exact text to replace." });
            };
            // A model that means "delete" often omits "new" rather than
            // sending "", so a missing value is read as empty.
            let new = arg_str(args, "new").unwrap_or("");
            blocks::replace(db, &ctx.scope, label, old, new)
        }
        _ => return json!({ "error": format!("Unknown memory tool: {}.", name) }),
    };

    match result {
        Ok(b) => {
            let mut out = json!({
                "block": b.label,
                "content": b.content,
                "used": b.used(),
                "free": b.room(),
                "cap": b.char_cap,
            });
            if compacted {
                out["note"] = json!(
                    "The block was full, so it was shortened before adding this. \
                     The user can restore the earlier version."
                );
            }
            out
        }
        Err(e) => json!({ "error": e }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (Database, ToolContext) {
        (Database::new(":memory:").unwrap(), ToolContext::default())
    }

    #[tokio::test]
    async fn append_writes_and_reports_the_room_left() {
        let (db, ctx) = setup();
        let out = run(APPEND, &json!({"block": "user_facts", "text": "Likes short answers."}), &ctx, &db).await;
        assert_eq!(out["content"], "Likes short answers.");
        assert_eq!(out["used"], 20);
        assert_eq!(out["cap"], 2500);
        assert!(out.get("error").is_none());
    }

    #[tokio::test]
    async fn the_write_survives_for_the_next_read() {
        let (db, ctx) = setup();
        run(APPEND, &json!({"block": "task_state", "text": "Phase 2 under way."}), &ctx, &db).await;
        let b = blocks::get(&db, &ctx.scope, "task_state").unwrap();
        assert_eq!(b.content, "Phase 2 under way.");
    }

    #[tokio::test]
    async fn replace_edits_in_place() {
        let (db, ctx) = setup();
        run(APPEND, &json!({"block": "task_state", "text": "You are terse."}), &ctx, &db).await;
        let out = run(
            REPLACE,
            &json!({"block": "task_state", "old": "terse", "new": "warm"}),
            &ctx,
            &db,
        )
        .await;
        assert_eq!(out["content"], "You are warm.");
    }

    #[tokio::test]
    async fn replace_with_new_missing_means_delete() {
        let (db, ctx) = setup();
        run(APPEND, &json!({"block": "task_state", "text": "Keep. Drop."}), &ctx, &db).await;
        let out = run(REPLACE, &json!({"block": "task_state", "old": " Drop."}), &ctx, &db).await;
        assert_eq!(out["content"], "Keep.");
    }

    #[tokio::test]
    async fn a_bad_block_name_is_an_error_the_model_can_read() {
        let (db, ctx) = setup();
        let out = run(APPEND, &json!({"block": "diary", "text": "x"}), &ctx, &db).await;
        let msg = out["error"].as_str().unwrap();
        assert!(msg.contains("no block called"));
        assert!(msg.contains("user_facts"), "the error must list the real blocks: {}", msg);
    }

    #[tokio::test]
    async fn the_retired_block_is_refused() {
        let (db, ctx) = setup();
        let out = run(APPEND, &json!({"block": "persona", "text": "x"}), &ctx, &db).await;
        assert!(out["error"].as_str().unwrap().contains("no block called"));
    }

    #[tokio::test]
    async fn a_failed_edit_is_an_error_not_a_panic() {
        let (db, ctx) = setup();
        let out = run(
            REPLACE,
            &json!({"block": "user_facts", "old": "not there", "new": "x"}),
            &ctx,
            &db,
        )
        .await;
        assert!(out["error"].as_str().unwrap().contains("does not contain"));
    }

    #[tokio::test]
    async fn a_full_block_with_no_model_to_compact_refuses_and_keeps_its_text() {
        // With no endpoint there is nothing to compact with. The refusal must
        // still be a readable error, and nothing may be lost or cut.
        let (db, ctx) = setup();
        let cap = blocks::spec("task_state").unwrap().cap;
        run(APPEND, &json!({"block": "task_state", "text": "a".repeat(cap - 5)}), &ctx, &db).await;
        let out = run(APPEND, &json!({"block": "task_state", "text": "b".repeat(50)}), &ctx, &db).await;
        assert!(out["error"].as_str().unwrap().contains("does not fit"));
        assert_eq!(blocks::get(&db, "", "task_state").unwrap().used(), cap - 5);
    }

    #[tokio::test]
    async fn missing_arguments_are_reported() {
        let (db, ctx) = setup();
        assert!(run(APPEND, &json!({}), &ctx, &db).await["error"].is_string());
        assert!(run(APPEND, &json!({"block": "task_state"}), &ctx, &db).await["error"].is_string());
        assert!(run(REPLACE, &json!({"block": "task_state"}), &ctx, &db).await["error"].is_string());
    }

    #[tokio::test]
    async fn memory_tools_are_offered_even_without_a_project_folder() {
        // They touch the database, never the disk, so a workspace is irrelevant.
        let defs = super::definitions();
        assert_eq!(defs.len(), 2);
        assert_eq!(defs[0]["function"]["name"], APPEND);
    }
}
