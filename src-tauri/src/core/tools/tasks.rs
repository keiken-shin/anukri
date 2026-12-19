//! `set_tasks`: the model's one way to write its plan down.
//!
//! Phase 5, T5.2. The whole list goes in every call. See `core::tasks` for
//! why that is cheaper than it looks and safer than indexes.

use super::ToolContext;
use crate::core::tasks::{self, TaskInput, MAX_TASKS, STATUSES};
use crate::db::Database;
use serde_json::{json, Value};

pub const NAME: &str = "set_tasks";
pub const NAMES: &[&str] = &[NAME];

pub fn definition() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": NAME,
            "description": format!(
                "Write down your plan for this chat, or update it. Send the whole list \
                 every time, in order, with the status of each task. Use it when a request \
                 needs more than one step: plan first, then do one task at a time and send \
                 the list back with that task marked done. The person can see and edit this \
                 list. At most {} tasks.",
                MAX_TASKS
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "tasks": {
                        "type": "array",
                        "description": "The whole list, in order. An empty list clears it.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "text": {
                                    "type": "string",
                                    "description": "One short line saying what to do."
                                },
                                "status": {
                                    "type": "string",
                                    "enum": STATUSES,
                                    "description": "todo, doing, done, or dropped. Defaults to todo."
                                }
                            },
                            "required": ["text"]
                        }
                    }
                },
                "required": ["tasks"]
            }
        }
    })
}

pub fn run(args: &Value, ctx: &ToolContext, db: &Database) -> Value {
    if ctx.session_id.is_empty() {
        return json!({ "error": "This run has no chat to keep a task list for." });
    }

    let Some(raw) = args.get("tasks") else {
        return json!({ "error": "Give the whole list as \"tasks\"." });
    };
    // A model that means "clear the list" sometimes sends null rather than [].
    let raw = if raw.is_null() { &Value::Array(vec![]) } else { raw };

    let parsed: Vec<TaskInput> = match serde_json::from_value(raw.clone()) {
        Ok(v) => v,
        Err(e) => {
            return json!({
                "error": format!(
                    "That is not a list of tasks ({}). Each one is {{\"text\": \"...\", \"status\": \"todo\"}}.",
                    e
                )
            })
        }
    };

    match tasks::replace(db, &ctx.session_id, &parsed) {
        Ok(saved) => json!({
            "ok": true,
            "tasks": saved.iter().map(|t| json!({ "text": t.text, "status": t.status })).collect::<Vec<_>>(),
            "note": "The person can see this list and may change it. Read it again before you assume it is as you left it."
        }),
        Err(e) => json!({ "error": e }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx() -> ToolContext {
        ToolContext {
            session_id: "s".into(),
            ..Default::default()
        }
    }

    fn db() -> Database {
        let db = Database::new(":memory:").unwrap();
        {
            let conn = db.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('s', 't', 'now', 'now')",
                [],
            )
            .unwrap();
        }
        db
    }

    #[test]
    fn a_plan_is_saved() {
        let db = db();
        let out = run(
            &json!({ "tasks": [{ "text": "Read it" }, { "text": "Fix it", "status": "doing" }] }),
            &ctx(),
            &db,
        );
        assert_eq!(out["ok"], json!(true));
        assert_eq!(tasks::list(&db, "s").unwrap().len(), 2);
    }

    #[test]
    fn null_clears_the_list_rather_than_failing() {
        let db = db();
        run(&json!({ "tasks": [{ "text": "Read it" }] }), &ctx(), &db);
        let out = run(&json!({ "tasks": null }), &ctx(), &db);
        assert_eq!(out["ok"], json!(true));
        assert!(tasks::list(&db, "s").unwrap().is_empty());
    }

    #[test]
    fn bad_input_is_an_error_the_model_can_read_not_a_panic() {
        let db = db();
        for bad in [json!({}), json!({ "tasks": "read it" }), json!({ "tasks": [1, 2] })] {
            let out = run(&bad, &ctx(), &db);
            assert!(out.get("error").is_some(), "{bad} should be an error");
        }
    }

    #[test]
    fn a_run_with_no_chat_says_so() {
        let db = db();
        let out = run(&json!({ "tasks": [] }), &ToolContext::default(), &db);
        assert!(out["error"].as_str().unwrap().contains("no chat"));
    }
}
