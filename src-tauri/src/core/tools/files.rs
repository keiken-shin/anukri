//! The read-only file tools.
//!
//! These four are the whole point of Phase 1. In the Phase 0 gate the model
//! scored 0 out of 5 on a task that asked it to name real files, because it
//! could only guess. With one `list_dir` it scored 5 out of 5. These are that
//! lesson, generalised: look, do not guess.
//!
//! Every result is capped, because the usable window is 32768 tokens and a
//! single uncapped file read can swallow all of it. When a cap bites, the
//! result says so and says how much there was, so the model knows to ask for a
//! narrower range rather than silently working from a truncated view.

use super::{
    arg_bool, arg_str, arg_usize, display_path, is_skipped, resolve_in_root, ToolContext,
};
use crate::core::chars_for_tokens;
use glob::Pattern;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const NAMES: &[&str] = &["list_dir", "read_file", "glob_files", "grep_files"];

/// Roughly 7.5k tokens, about a quarter of the usable window. Generous enough
/// to read a real source file whole, small enough that two reads plus the
/// conversation still fit.
fn read_char_cap() -> usize {
    chars_for_tokens(7_500)
}

const MAX_READ_LINES: usize = 400;
const MAX_DIR_ENTRIES: usize = 300;
const MAX_GLOB_RESULTS: usize = 200;
const MAX_GREP_MATCHES: usize = 100;
const MAX_GREP_LINE_CHARS: usize = 300;
/// A guard against a pathological tree, not a product limit.
const MAX_WALK_FILES: usize = 20_000;

pub fn definitions() -> Vec<Value> {
    vec![
        json!({
            "type": "function",
            "function": {
                "name": "list_dir",
                "description": "List the files and folders directly inside a folder of the project. \
                    Use it to find out what really exists before naming a path. \
                    Folders are returned with a trailing slash.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": {
                            "type": "string",
                            "description": "Folder path relative to the project root. Use \".\" for the root itself."
                        }
                    },
                    "required": ["path"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "read_file",
                "description": "Read a text file from the project. Returns numbered lines. \
                    Long files are truncated, and the result then tells you the real line count \
                    so you can re-read a specific range.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": {
                            "type": "string",
                            "description": "File path relative to the project root."
                        },
                        "start_line": {
                            "type": "integer",
                            "description": "Optional 1-based line to start at."
                        },
                        "line_count": {
                            "type": "integer",
                            "description": "Optional number of lines to return."
                        }
                    },
                    "required": ["path"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "glob_files",
                "description": "Find files in the project whose path matches a glob pattern, \
                    for example \"src/**/*.ts\" or \"**/Cargo.toml\". Use it to locate a file \
                    when you know roughly what it is called.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "pattern": {
                            "type": "string",
                            "description": "Glob pattern, relative to the project root. ** matches across folders."
                        }
                    },
                    "required": ["pattern"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "grep_files",
                "description": "Search the text of the project's files for a piece of text and \
                    return the matching lines with their file and line number. \
                    This is a plain text search, not a regular expression, so the query is \
                    matched exactly as written.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": {
                            "type": "string",
                            "description": "The exact text to look for."
                        },
                        "path": {
                            "type": "string",
                            "description": "Optional folder to search in, relative to the project root."
                        },
                        "pattern": {
                            "type": "string",
                            "description": "Optional glob to limit which files are searched, for example \"**/*.rs\"."
                        },
                        "case_sensitive": {
                            "type": "boolean",
                            "description": "Optional, defaults to false."
                        }
                    },
                    "required": ["query"]
                }
            }
        }),
    ]
}

pub fn run(name: &str, args: &Value, ctx: &ToolContext) -> Value {
    match name {
        "list_dir" => list_dir(args, ctx),
        "read_file" => read_file(args, ctx),
        "glob_files" => glob_files(args, ctx),
        "grep_files" => grep_files(args, ctx),
        _ => json!({ "error": format!("Unknown file tool: {}", name) }),
    }
}

fn err(msg: impl Into<String>) -> Value {
    json!({ "error": msg.into() })
}

// ── list_dir ──────────────────────────────────────────────────────────────────

fn list_dir(args: &Value, ctx: &ToolContext) -> Value {
    // A model that calls list_dir with no argument almost always means the root.
    let raw = arg_str(args, "path").unwrap_or(".");

    let dir = match resolve_in_root(ctx, raw) {
        Ok(p) => p,
        Err(e) => return err(e.message()),
    };
    if !dir.is_dir() {
        return err(format!("{} is a file, not a folder.", display_path(ctx, &dir)));
    }

    let read = match std::fs::read_dir(&dir) {
        Ok(r) => r,
        Err(e) => return err(format!("Could not read that folder: {}", e)),
    };

    let mut entries: Vec<String> = Vec::new();
    let mut skipped = 0usize;
    for item in read.flatten() {
        let name = item.file_name().to_string_lossy().to_string();
        if is_skipped(&name) {
            skipped += 1;
            continue;
        }
        let is_dir = item.file_type().map(|t| t.is_dir()).unwrap_or(false);
        entries.push(if is_dir { format!("{}/", name) } else { name });
    }
    entries.sort();

    let total = entries.len();
    let truncated = total > MAX_DIR_ENTRIES;
    entries.truncate(MAX_DIR_ENTRIES);

    let mut out = json!({
        "path": display_path(ctx, &dir),
        "entries": entries,
        "total": total,
    });
    if truncated {
        out["truncated"] = json!(format!(
            "Showing the first {} of {} entries.",
            MAX_DIR_ENTRIES, total
        ));
    }
    if skipped > 0 {
        out["note"] = json!(format!(
            "{} build or dependency folders were hidden.",
            skipped
        ));
    }
    out
}

// ── read_file ─────────────────────────────────────────────────────────────────

fn read_file(args: &Value, ctx: &ToolContext) -> Value {
    let Some(raw) = arg_str(args, "path") else {
        return err("read_file needs a \"path\".");
    };

    let path = match resolve_in_root(ctx, raw) {
        Ok(p) => p,
        Err(e) => return err(e.message()),
    };
    if path.is_dir() {
        return err(format!(
            "{} is a folder. Use list_dir on it instead.",
            display_path(ctx, &path)
        ));
    }

    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(e) => return err(format!("Could not read that file: {}", e)),
    };

    // A NUL byte in the first chunk is the usual sign of a binary file. Sending
    // a model a megabyte of mangled bytes wastes the whole context window.
    if bytes.iter().take(8_000).any(|b| *b == 0) {
        return err(format!(
            "{} looks like a binary file, so it was not read.",
            display_path(ctx, &path)
        ));
    }

    let text = String::from_utf8_lossy(&bytes);
    let all: Vec<&str> = text.lines().collect();
    let total_lines = all.len();

    let start = arg_usize(args, "start_line").unwrap_or(1).max(1);
    if start > total_lines && total_lines > 0 {
        return err(format!(
            "{} has only {} lines, so line {} does not exist.",
            display_path(ctx, &path),
            total_lines,
            start
        ));
    }

    let want = arg_usize(args, "line_count").unwrap_or(MAX_READ_LINES);
    let take = want.min(MAX_READ_LINES);

    let mut shown = String::new();
    let mut last = start - 1;
    let mut hit_char_cap = false;
    let cap = read_char_cap();

    for (offset, line) in all.iter().skip(start - 1).take(take).enumerate() {
        let numbered = format!("{}\t{}\n", start + offset, line);
        if shown.len() + numbered.len() > cap {
            hit_char_cap = true;
            break;
        }
        shown.push_str(&numbered);
        last = start + offset;
    }

    let mut out = json!({
        "path": display_path(ctx, &path),
        "total_lines": total_lines,
        "shown_lines": format!("{}-{}", start, last),
        "content": shown,
    });

    if last < total_lines {
        out["truncated"] = json!(format!(
            "Stopped at line {} of {}{}. Call read_file again with start_line {} to continue.",
            last,
            total_lines,
            if hit_char_cap { " because the size limit was reached" } else { "" },
            last + 1
        ));
    }
    out
}

// ── glob_files ────────────────────────────────────────────────────────────────

fn glob_files(args: &Value, ctx: &ToolContext) -> Value {
    let Some(raw) = arg_str(args, "pattern") else {
        return err("glob_files needs a \"pattern\".");
    };
    let Some(root) = ctx.root.clone() else {
        return err(super::PathError::NoWorkspace.message());
    };

    let pattern = match compile_pattern(raw) {
        Ok(p) => p,
        Err(e) => return err(e),
    };

    let mut hits: Vec<String> = Vec::new();
    let mut visited = 0usize;
    walk(&root, &mut visited, &mut |file| {
        let rel = display_path(ctx, file);
        if pattern.matches(&rel) {
            hits.push(rel);
        }
        hits.len() < MAX_GLOB_RESULTS
    });
    hits.sort();

    let mut out = json!({
        "pattern": raw,
        "matches": hits,
        "count": hits.len(),
    });
    if hits.len() >= MAX_GLOB_RESULTS {
        out["truncated"] = json!(format!(
            "Stopped at {} matches. Narrow the pattern.",
            MAX_GLOB_RESULTS
        ));
    }
    if hits.is_empty() {
        out["note"] = json!(
            "Nothing matched. Remember the pattern is matched against the path \
             relative to the project root, for example \"src/**/*.ts\"."
        );
    }
    out
}

/// A model writes `*.rs` when it means "any .rs file anywhere". Treat a bare
/// pattern with no slash as recursive, which is what was meant.
fn compile_pattern(raw: &str) -> Result<Pattern, String> {
    let cleaned = raw.trim().replace('\\', "/");
    let cleaned = cleaned.trim_start_matches("./").to_string();
    let effective = if cleaned.contains('/') {
        cleaned
    } else {
        format!("**/{}", cleaned)
    };
    Pattern::new(&effective).map_err(|e| format!("That is not a valid glob pattern: {}", e))
}

// ── grep_files ────────────────────────────────────────────────────────────────

fn grep_files(args: &Value, ctx: &ToolContext) -> Value {
    let Some(query) = arg_str(args, "query").map(str::to_string) else {
        return err("grep_files needs a \"query\".");
    };
    if query.trim().is_empty() {
        return err("grep_files needs a non-empty \"query\".");
    }

    let base = match arg_str(args, "path") {
        Some(p) => match resolve_in_root(ctx, p) {
            Ok(p) => p,
            Err(e) => return err(e.message()),
        },
        None => match ctx.root.clone() {
            Some(r) => r,
            None => return err(super::PathError::NoWorkspace.message()),
        },
    };

    let pattern = match arg_str(args, "pattern") {
        Some(p) => match compile_pattern(p) {
            Ok(p) => Some(p),
            Err(e) => return err(e),
        },
        None => None,
    };

    let case_sensitive = arg_bool(args, "case_sensitive").unwrap_or(false);
    let needle = if case_sensitive {
        query.clone()
    } else {
        query.to_lowercase()
    };

    let mut matches: Vec<Value> = Vec::new();
    let mut files_searched = 0usize;
    let mut visited = 0usize;

    walk(&base, &mut visited, &mut |file| {
        let rel = display_path(ctx, file);
        if let Some(p) = &pattern {
            if !p.matches(&rel) {
                return true;
            }
        }

        let Ok(bytes) = std::fs::read(file) else {
            return true;
        };
        if bytes.iter().take(8_000).any(|b| *b == 0) {
            return true; // binary
        }
        files_searched += 1;

        let text = String::from_utf8_lossy(&bytes);
        for (i, line) in text.lines().enumerate() {
            let hay = if case_sensitive {
                line.to_string()
            } else {
                line.to_lowercase()
            };
            if hay.contains(&needle) {
                let mut shown: String = line.trim_end().chars().take(MAX_GREP_LINE_CHARS).collect();
                if line.trim_end().chars().count() > MAX_GREP_LINE_CHARS {
                    shown.push('…');
                }
                matches.push(json!({
                    "path": rel,
                    "line": i + 1,
                    "text": shown,
                }));
                if matches.len() >= MAX_GREP_MATCHES {
                    return false;
                }
            }
        }
        true
    });

    let mut out = json!({
        "query": query,
        "matches": matches,
        "count": matches.len(),
        "files_searched": files_searched,
    });
    if matches.len() >= MAX_GREP_MATCHES {
        out["truncated"] = json!(format!(
            "Stopped at {} matches. Narrow the query, the path, or the pattern.",
            MAX_GREP_MATCHES
        ));
    }
    if matches.is_empty() {
        out["note"] = json!("No line contained that text. This is an exact text search, not a regular expression.");
    }
    out
}

// ── the shared walker ─────────────────────────────────────────────────────────

/// Walk every file under `base`, skipping build and dependency folders.
///
/// `visit` returns false to stop the walk early, which is how the result caps
/// are enforced without reading the whole tree first.
fn walk(base: &Path, visited: &mut usize, visit: &mut impl FnMut(&PathBuf) -> bool) -> bool {
    if base.is_file() {
        *visited += 1;
        return visit(&base.to_path_buf());
    }

    let Ok(read) = std::fs::read_dir(base) else {
        return true;
    };

    let mut entries: Vec<_> = read.flatten().collect();
    entries.sort_by_key(|e| e.file_name());

    for item in entries {
        if *visited >= MAX_WALK_FILES {
            return false;
        }
        let name = item.file_name().to_string_lossy().to_string();
        if is_skipped(&name) {
            continue;
        }
        let path = item.path();
        // Do not follow symlinked folders: that is both an escape route and an
        // easy way to walk in a circle.
        let Ok(meta) = item.metadata() else { continue };
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            if !walk(&path, visited, visit) {
                return false;
            }
        } else {
            *visited += 1;
            if !visit(&path) {
                return false;
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(tag: &str) -> Self {
            let p = std::env::temp_dir()
                .join(format!("verdant-files-{}-{}", tag, uuid::Uuid::new_v4()));
            fs::create_dir_all(&p).unwrap();
            TempDir(fs::canonicalize(&p).unwrap())
        }
        fn path(&self) -> &Path {
            &self.0
        }
        fn write(&self, rel: &str, body: &str) {
            let p = self.0.join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, body).unwrap();
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn fixture(tag: &str) -> (TempDir, ToolContext) {
        let d = TempDir::new(tag);
        d.write("src/main.rs", "fn main() {\n    println!(\"hi\");\n}\n");
        d.write("src/lib.rs", "pub fn helper() -> u8 { 7 }\n");
        d.write("src/ui/app.tsx", "export const App = () => null;\n");
        d.write("README.md", "# Title\nSome text about helper.\n");
        d.write("node_modules/junk/index.js", "module.exports = 1;\n");
        let ctx = ToolContext::with_root(Some(d.path().to_string_lossy().to_string()));
        (d, ctx)
    }

    #[test]
    fn list_dir_lists_and_marks_folders() {
        let (_d, ctx) = fixture("list");
        let out = run("list_dir", &json!({"path": "."}), &ctx);
        let entries: Vec<String> = out["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect();
        assert!(entries.contains(&"src/".to_string()));
        assert!(entries.contains(&"README.md".to_string()));
        // The dependency folder is hidden and the hiding is reported.
        assert!(!entries.contains(&"node_modules/".to_string()));
        assert!(out["note"].as_str().unwrap().contains("hidden"));
    }

    #[test]
    fn list_dir_defaults_to_the_root() {
        let (_d, ctx) = fixture("list-default");
        let out = run("list_dir", &json!({}), &ctx);
        assert_eq!(out["path"], ".");
        assert!(out["error"].is_null());
    }

    #[test]
    fn read_file_numbers_lines() {
        let (_d, ctx) = fixture("read");
        let out = run("read_file", &json!({"path": "src/main.rs"}), &ctx);
        assert_eq!(out["total_lines"], 3);
        let content = out["content"].as_str().unwrap();
        assert!(content.starts_with("1\tfn main() {"));
        assert!(out["truncated"].is_null());
    }

    #[test]
    fn read_file_honours_a_line_range() {
        let (_d, ctx) = fixture("read-range");
        let out = run(
            "read_file",
            &json!({"path": "src/main.rs", "start_line": 2, "line_count": 1}),
            &ctx,
        );
        assert_eq!(out["shown_lines"], "2-2");
        assert!(out["content"].as_str().unwrap().contains("println!"));
        // There is more after line 2, so the model is told how to continue.
        assert!(out["truncated"].as_str().unwrap().contains("start_line 3"));
    }

    #[test]
    fn read_file_truncates_a_long_file_and_says_so() {
        let d = TempDir::new("read-long");
        let body: String = (1..=1000).map(|i| format!("line {}\n", i)).collect();
        d.write("big.txt", &body);
        let ctx = ToolContext::with_root(Some(d.path().to_string_lossy().to_string()));

        let out = run("read_file", &json!({"path": "big.txt"}), &ctx);
        assert_eq!(out["total_lines"], 1000);
        let note = out["truncated"].as_str().unwrap();
        assert!(note.contains("of 1000"));
        // The cap really bit: far fewer than 1000 lines came back.
        assert!(out["content"].as_str().unwrap().lines().count() <= MAX_READ_LINES);
    }

    #[test]
    fn read_file_refuses_a_folder_and_a_binary() {
        let d = TempDir::new("read-bad");
        d.write("src/x.rs", "fn x() {}");
        fs::write(d.path().join("blob.bin"), [0u8, 1, 2, 3, 0]).unwrap();
        let ctx = ToolContext::with_root(Some(d.path().to_string_lossy().to_string()));

        assert!(run("read_file", &json!({"path": "src"}), &ctx)["error"]
            .as_str()
            .unwrap()
            .contains("folder"));
        assert!(run("read_file", &json!({"path": "blob.bin"}), &ctx)["error"]
            .as_str()
            .unwrap()
            .contains("binary"));
    }

    #[test]
    fn read_file_reports_a_line_past_the_end() {
        let (_d, ctx) = fixture("read-past");
        let out = run("read_file", &json!({"path": "src/main.rs", "start_line": 99}), &ctx);
        assert!(out["error"].as_str().unwrap().contains("only 3 lines"));
    }

    #[test]
    fn glob_matches_across_folders() {
        let (_d, ctx) = fixture("glob");
        let out = run("glob_files", &json!({"pattern": "src/**/*.rs"}), &ctx);
        let hits: Vec<String> = out["matches"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect();
        assert!(hits.contains(&"src/main.rs".to_string()));
        assert!(hits.contains(&"src/lib.rs".to_string()));
        assert!(!hits.contains(&"src/ui/app.tsx".to_string()));
    }

    #[test]
    fn a_bare_glob_is_treated_as_recursive() {
        let (_d, ctx) = fixture("glob-bare");
        // A model writes "*.tsx" meaning "anywhere". Honour that.
        let out = run("glob_files", &json!({"pattern": "*.tsx"}), &ctx);
        let hits = out["matches"].as_array().unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0], "src/ui/app.tsx");
    }

    #[test]
    fn glob_never_reaches_into_node_modules() {
        let (_d, ctx) = fixture("glob-skip");
        let out = run("glob_files", &json!({"pattern": "**/*.js"}), &ctx);
        assert_eq!(out["matches"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn a_bad_glob_is_an_error_not_a_panic() {
        let (_d, ctx) = fixture("glob-bad");
        let out = run("glob_files", &json!({"pattern": "src/[unclosed"}), &ctx);
        assert!(out["error"].as_str().unwrap().contains("not a valid glob"));
    }

    #[test]
    fn grep_finds_text_with_file_and_line() {
        let (_d, ctx) = fixture("grep");
        let out = run("grep_files", &json!({"query": "helper"}), &ctx);
        let hits = out["matches"].as_array().unwrap();
        assert!(hits.len() >= 2);
        let paths: Vec<&str> = hits.iter().map(|h| h["path"].as_str().unwrap()).collect();
        assert!(paths.contains(&"src/lib.rs"));
        assert!(paths.contains(&"README.md"));
        assert!(hits.iter().all(|h| h["line"].as_u64().unwrap() >= 1));
    }

    #[test]
    fn grep_is_case_insensitive_by_default() {
        let (_d, ctx) = fixture("grep-case");
        assert!(
            !run("grep_files", &json!({"query": "HELPER"}), &ctx)["matches"]
                .as_array()
                .unwrap()
                .is_empty()
        );
        assert!(
            run(
                "grep_files",
                &json!({"query": "HELPER", "case_sensitive": true}),
                &ctx
            )["matches"]
                .as_array()
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn grep_can_be_limited_by_path_and_pattern() {
        let (_d, ctx) = fixture("grep-limit");
        let out = run(
            "grep_files",
            &json!({"query": "helper", "pattern": "**/*.rs"}),
            &ctx,
        );
        let paths: Vec<&str> = out["matches"]
            .as_array()
            .unwrap()
            .iter()
            .map(|h| h["path"].as_str().unwrap())
            .collect();
        assert!(paths.contains(&"src/lib.rs"));
        assert!(!paths.contains(&"README.md"));

        let out = run("grep_files", &json!({"query": "Title", "path": "src"}), &ctx);
        assert_eq!(out["matches"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn grep_says_so_when_it_finds_nothing() {
        let (_d, ctx) = fixture("grep-none");
        let out = run("grep_files", &json!({"query": "zzzznothing"}), &ctx);
        assert_eq!(out["count"], 0);
        assert!(out["note"].as_str().unwrap().contains("exact text search"));
    }

    #[test]
    fn every_file_tool_refuses_to_escape_the_project() {
        let (_d, ctx) = fixture("escape");
        for (tool, args) in [
            ("list_dir", json!({"path": "../"})),
            ("read_file", json!({"path": "../../secrets.txt"})),
            ("grep_files", json!({"query": "x", "path": "../"})),
        ] {
            let out = run(tool, &args, &ctx);
            assert!(
                out["error"].is_string(),
                "{} should have refused, got {}",
                tool,
                out
            );
        }
    }

    #[test]
    fn missing_required_arguments_are_reported_not_guessed() {
        let (_d, ctx) = fixture("args");
        assert!(run("read_file", &json!({}), &ctx)["error"]
            .as_str()
            .unwrap()
            .contains("path"));
        assert!(run("glob_files", &json!({}), &ctx)["error"]
            .as_str()
            .unwrap()
            .contains("pattern"));
        assert!(run("grep_files", &json!({}), &ctx)["error"]
            .as_str()
            .unwrap()
            .contains("query"));
        assert!(run("grep_files", &json!({"query": "  "}), &ctx)["error"].is_string());
    }
}
