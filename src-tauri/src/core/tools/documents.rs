//! `search_documents`: look up passages in the documents of this chat and its
//! project.
//!
//! Before every answer the run already searches the documents with the
//! user's message. This tool is for the rest: a follow-up the model needs
//! (a section the first passages point to, a term they define elsewhere) or
//! a reference file the user kept out of automatic search.

use super::{arg_str, ToolContext};
use crate::core::docs;
use crate::db::Database;
use serde_json::{json, Value};

pub const NAME: &str = "search_documents";

/// Passages per call: about 3,500 tokens at most, a tenth of the window.
const K: usize = 6;

pub fn definition(ctx: &ToolContext) -> Value {
    json!({
        "type": "function",
        "function": {
            "name": NAME,
            "description": format!(
                "Search the documents of this chat and project for passages about a topic. \
                 Returns the best matching passages with their file and page. Cite them like \
                 (file, p. N). Documents: {}.",
                ctx.documents.join(", ")
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "What to look for, as a question or a few key words."
                    }
                },
                "required": ["query"]
            }
        }
    })
}

pub async fn run(args: &Value, ctx: &ToolContext, db: &Database) -> Value {
    let Some(query) = arg_str(args, "query").filter(|q| !q.trim().is_empty()) else {
        return json!({ "error": "Give a query: what to look for in the documents." });
    };
    match docs::retrieve(db, &ctx.endpoint, &ctx.session_id, query, false, K).await {
        Ok(hits) if hits.is_empty() => json!({
            "passages": [],
            "note": "Nothing in the documents matches that. Try other words, or tell the user it is not there."
        }),
        Ok(hits) => json!({
            "passages": hits.iter().map(|h| json!({
                "file": h.file,
                "page": h.page,
                "text": h.text,
            })).collect::<Vec<_>>()
        }),
        Err(e) => json!({ "error": e }),
    }
}
