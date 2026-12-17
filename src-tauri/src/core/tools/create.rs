//! `create_file`: the model writes a document the user asked for, such as
//! "put the findings in a PDF". Like an artifact: the chat shows a file card
//! that opens in the app and saves as a real PDF, Word or Markdown file.
//!
//! The document lives in the tool call's own arguments, which are saved with
//! the message, so nothing else is stored. The file itself is written only
//! when the user saves it, by the same code as "Save as" on an answer.

use super::arg_str;
use serde_json::{json, Value};

pub const NAME: &str = "create_file";

pub const FORMATS: &[&str] = &["pdf", "docx", "md"];

pub fn definition() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": NAME,
            "description": "Create a document file for the user, when they ask for a file, a PDF, a Word document, a report or a Markdown file. Write the whole document in Markdown: headings, lists and tables are kept in every format. The user sees a file card they can open and save; do not repeat the document in your reply, say in one or two sentences what is in it.",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "The document title, also used as the file name. No file extension." },
                    "format": { "type": "string", "enum": FORMATS, "description": "pdf, docx (Word) or md (Markdown). Use what the user asked for; pdf when they did not say." },
                    "content": { "type": "string", "description": "The complete document in Markdown, starting with a # heading." }
                },
                "required": ["title", "format", "content"]
            }
        }
    })
}

pub fn run(args: &Value) -> Value {
    let title = arg_str(args, "title").map(str::trim).unwrap_or("");
    let format = arg_str(args, "format").map(|f| f.trim().trim_start_matches('.').to_ascii_lowercase());
    let content = arg_str(args, "content").map(str::trim).unwrap_or("");
    if title.is_empty() {
        return json!({ "error": "Give the document a title." });
    }
    let Some(format) = format.filter(|f| FORMATS.contains(&f.as_str())) else {
        return json!({ "error": "format must be one of: pdf, docx, md." });
    };
    if content.is_empty() {
        return json!({ "error": "content is empty. Write the whole document in Markdown." });
    }
    json!({
        "created": format!("{}.{}", title, format),
        "note": "The user now sees the file card. Do not repeat the document; say briefly what it contains."
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makes_a_file_from_complete_arguments() {
        let r = run(&json!({"title": "Findings", "format": "PDF", "content": "# Findings\nText"}));
        assert_eq!(r["created"], "Findings.pdf");
    }

    #[test]
    fn reports_what_is_missing() {
        assert!(run(&json!({"format": "pdf", "content": "x"}))["error"].is_string());
        assert!(run(&json!({"title": "A", "format": "exe", "content": "x"}))["error"].is_string());
        assert!(run(&json!({"title": "A", "format": "md", "content": "  "}))["error"].is_string());
    }
}
