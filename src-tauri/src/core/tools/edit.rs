//! The tools that change things: `edit_file`, `write_file` and `run_command`.
//!
//! These are the first tools that can alter anything. Three things hold them
//! in place, and none of them is optional:
//!
//! 1. **They write to a scratch copy, never to the project.** `ToolContext`
//!    points `root` at the run's worktree, so these tools, and the reading
//!    tools beside them, all see the same copy. The project folder is only
//!    touched when a person has read the diff and approved it.
//! 2. **Every path goes through `resolve_in_root`**, the same guard the
//!    reading tools use, so nothing can be written outside the scratch copy.
//! 3. **Every command goes through `core::permission`**, which decides and
//!    splits it, and then through `core::exec`, which spawns it with no shell.
//!
//! `edit_file` replaces an exact piece of text rather than applying a diff.
//! The gate measured a 27B model's output: it produces a correct unified diff
//! rarely and a correct exact-match replacement reliably, and a mechanical
//! "that text appears 3 times" is something it can act on, where "patch does
//! not apply at line 42" is not.

use super::{arg_str, display_path, resolve_in_root, ToolContext};
use crate::core::{exec, permission};
use serde_json::{json, Value};
use std::time::Duration;

pub const EDIT: &str = "edit_file";
pub const WRITE: &str = "write_file";
pub const COMMAND: &str = "run_command";
pub const NAMES: &[&str] = &[EDIT, WRITE, COMMAND];

/// Long enough for a cold `cargo build`, short enough to not hold a run open
/// all afternoon if something is waiting for input that will never come.
const COMMAND_TIMEOUT: Duration = Duration::from_secs(300);

/// Refuse to write a file so large it could not have been reviewed.
const MAX_WRITE_CHARS: usize = 400_000;

pub fn definitions() -> Vec<Value> {
    vec![
        json!({
            "type": "function",
            "function": {
                "name": EDIT,
                "description": "Replace an exact piece of text in a file. The old text must appear \
                                exactly once in the file. Read the file first so the old text is \
                                copied exactly, including its indentation.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Path relative to the workspace folder." },
                        "old_text": { "type": "string", "description": "The exact text to replace. Must appear exactly once." },
                        "new_text": { "type": "string", "description": "What to put in its place. Empty string deletes the old text." }
                    },
                    "required": ["path", "old_text", "new_text"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": WRITE,
                "description": "Create a new file, or replace a whole file's contents. For a change \
                                to part of an existing file, use edit_file instead.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Path relative to the workspace folder." },
                        "content": { "type": "string", "description": "The whole contents of the file." }
                    },
                    "required": ["path", "content"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": COMMAND,
                "description": "Run one command in the workspace folder, such as the tests or the \
                                build. One command only: pipes, redirection and chaining are not \
                                available, and no shell is used.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "command": { "type": "string", "description": "The command, for example \"cargo test\" or \"npm run build\"." }
                    },
                    "required": ["command"]
                }
            }
        }),
    ]
}

/// Resolve a path for writing.
///
/// `resolve_in_root` canonicalises, which needs the path to exist, and a file
/// being created does not exist yet. So the parent folder is resolved instead,
/// which is the part that could escape, and the file name is checked to be a
/// plain name with nothing clever in it.
fn resolve_for_write(ctx: &ToolContext, raw: &str) -> Result<std::path::PathBuf, String> {
    let cleaned = raw.trim().replace('\\', "/");
    let rel = cleaned.trim_start_matches("./");
    if rel.is_empty() {
        return Err("Give a path for the file.".into());
    }

    let (parent_rel, name) = match rel.rsplit_once('/') {
        Some((p, n)) => (p, n),
        None => ("", rel),
    };

    if name.is_empty() || name == "." || name == ".." {
        return Err("That is a folder, not a file.".into());
    }

    // A missing parent gets its own message. The shared guard says "no such
    // file or folder", which is right for reading and useless for writing:
    // what the model needs to know is that the *folder* is the problem, not
    // the file it is trying to create.
    let parent = resolve_in_root(ctx, parent_rel).map_err(|e| match e {
        super::PathError::Missing => format!(
            "The folder `{}` does not exist, so the file cannot be created there. \
             Write to a folder that exists.",
            parent_rel
        ),
        other => other.message().to_string(),
    })?;
    if !parent.is_dir() {
        return Err(format!("`{}` is a file, not a folder.", parent_rel));
    }
    Ok(parent.join(name))
}

pub async fn run(name: &str, args: &Value, ctx: &ToolContext) -> Value {
    match name {
        EDIT => edit_file(args, ctx),
        WRITE => write_file(args, ctx),
        COMMAND => run_command(args, ctx).await,
        _ => json!({ "error": format!("Unknown tool: {}", name) }),
    }
}

fn edit_file(args: &Value, ctx: &ToolContext) -> Value {
    let Some(path) = arg_str(args, "path") else {
        return json!({ "error": "edit_file needs a `path`." });
    };
    let Some(old) = arg_str(args, "old_text") else {
        return json!({ "error": "edit_file needs `old_text`." });
    };
    let new = arg_str(args, "new_text").unwrap_or("");

    if old.is_empty() {
        return json!({ "error": "`old_text` is empty. Give the exact text to replace." });
    }

    let resolved = match resolve_in_root(ctx, path) {
        Ok(p) => p,
        Err(e) => return json!({ "error": e.message() }),
    };
    if !resolved.is_file() {
        return json!({ "error": "That is a folder, not a file." });
    }

    let body = match std::fs::read_to_string(&resolved) {
        Ok(b) => b,
        Err(_) => {
            return json!({
                "error": "That file is not text, so it cannot be edited this way."
            })
        }
    };

    // Counting first means the model is told which of the two mistakes it
    // made, and both have a different fix.
    let hits = body.matches(old).count();
    match hits {
        0 => json!({
            "error": format!(
                "That text is not in {}. Read the file and copy the text exactly, including indentation.",
                display_path(ctx, &resolved)
            )
        }),
        1 => {
            let updated = body.replacen(old, new, 1);
            match std::fs::write(&resolved, &updated) {
                Ok(()) => json!({
                    "path": display_path(ctx, &resolved),
                    "changed": true,
                    "note": "The change is in a scratch copy of the project. Nothing has been changed in the workspace folder yet."
                }),
                Err(e) => json!({ "error": format!("Could not write the file: {}", e) }),
            }
        }
        n => json!({
            "error": format!(
                "That text appears {} times in {}. Include more of the surrounding lines so it matches once only.",
                n,
                display_path(ctx, &resolved)
            )
        }),
    }
}

fn write_file(args: &Value, ctx: &ToolContext) -> Value {
    let Some(path) = arg_str(args, "path") else {
        return json!({ "error": "write_file needs a `path`." });
    };
    let Some(content) = arg_str(args, "content") else {
        return json!({ "error": "write_file needs `content`." });
    };
    if content.chars().count() > MAX_WRITE_CHARS {
        return json!({
            "error": format!("That file is longer than {} characters. Write it in pieces.", MAX_WRITE_CHARS)
        });
    }

    let target = match resolve_for_write(ctx, path) {
        Ok(p) => p,
        Err(e) => return json!({ "error": e }),
    };
    let existed = target.is_file();

    match std::fs::write(&target, content) {
        Ok(()) => json!({
            "path": display_path(ctx, &target),
            "created": !existed,
            "note": "The change is in a scratch copy of the project. Nothing has been changed in the workspace folder yet."
        }),
        Err(e) => json!({ "error": format!("Could not write the file: {}", e) }),
    }
}

async fn run_command(args: &Value, ctx: &ToolContext) -> Value {
    let Some(raw) = arg_str(args, "command") else {
        return json!({ "error": "run_command needs a `command`." });
    };
    let Some(root) = ctx.root.as_ref() else {
        return json!({ "error": "This chat has no workspace folder, so there is nowhere to run a command." });
    };

    // Parsed here as well as in the gate, because this is the thing that is
    // actually spawned, and it must be the same thing the person approved.
    let cmd = match permission::parse_command(raw) {
        Ok(c) => c,
        Err(why) => return json!({ "error": why }),
    };
    if let permission::Decision::Refuse(why) = permission::judge_command(&cmd) {
        return json!({ "error": why });
    }

    match exec::run(&cmd.program, &cmd.args, root, COMMAND_TIMEOUT).await {
        Err(e) => json!({ "error": e }),
        Ok(out) => {
            let text = out.for_model();
            json!({
                "command": cmd.display(),
                "exit_code": out.code,
                "timed_out": out.timed_out,
                "ok": out.ok(),
                "output": if text.trim().is_empty() { "(no output)".to_string() } else { text },
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::{Path, PathBuf};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(tag: &str) -> Self {
            let p =
                std::env::temp_dir().join(format!("anukri-edit-{}-{}", tag, uuid::Uuid::new_v4()));
            fs::create_dir_all(&p).unwrap();
            TempDir(fs::canonicalize(&p).unwrap())
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn ctx_for(dir: &Path) -> ToolContext {
        ToolContext::with_root(Some(dir.to_string_lossy().to_string()))
    }

    #[test]
    fn replaces_text_that_appears_once() {
        let dir = TempDir::new("once");
        fs::write(dir.path().join("a.txt"), "alpha\nbeta\ngamma\n").unwrap();
        let ctx = ctx_for(dir.path());

        let out = edit_file(
            &json!({"path": "a.txt", "old_text": "beta", "new_text": "BETA"}),
            &ctx,
        );
        assert_eq!(out["changed"], json!(true), "{:?}", out);
        assert_eq!(
            fs::read_to_string(dir.path().join("a.txt")).unwrap(),
            "alpha\nBETA\ngamma\n"
        );
    }

    #[test]
    fn refuses_when_the_text_is_not_unique_and_says_how_many() {
        let dir = TempDir::new("many");
        fs::write(dir.path().join("a.txt"), "x\nx\nx\n").unwrap();
        let ctx = ctx_for(dir.path());

        let out = edit_file(&json!({"path": "a.txt", "old_text": "x", "new_text": "y"}), &ctx);
        let err = out["error"].as_str().unwrap();
        assert!(err.contains("3 times"), "{}", err);
        // And nothing was written.
        assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), "x\nx\nx\n");
    }

    #[test]
    fn refuses_when_the_text_is_absent_and_says_what_to_do() {
        let dir = TempDir::new("absent");
        fs::write(dir.path().join("a.txt"), "hello\n").unwrap();
        let ctx = ctx_for(dir.path());

        let out = edit_file(
            &json!({"path": "a.txt", "old_text": "goodbye", "new_text": "hi"}),
            &ctx,
        );
        assert!(out["error"].as_str().unwrap().contains("Read the file"));
    }

    #[test]
    fn an_empty_new_text_deletes() {
        let dir = TempDir::new("delete");
        fs::write(dir.path().join("a.txt"), "keep\nDROP\nkeep2\n").unwrap();
        let ctx = ctx_for(dir.path());

        let out = edit_file(&json!({"path": "a.txt", "old_text": "DROP\n", "new_text": ""}), &ctx);
        assert_eq!(out["changed"], json!(true), "{:?}", out);
        assert_eq!(
            fs::read_to_string(dir.path().join("a.txt")).unwrap(),
            "keep\nkeep2\n"
        );
    }

    #[test]
    fn cannot_write_outside_the_scratch_copy() {
        let dir = TempDir::new("escape");
        fs::create_dir_all(dir.path().join("src")).unwrap();
        let ctx = ctx_for(dir.path());

        for bad in [
            "../escaped.txt",
            "src/../../escaped.txt",
            "/etc/passwd",
            "C:/Windows/win.ini",
        ] {
            let out = write_file(&json!({"path": bad, "content": "x"}), &ctx);
            assert!(
                out["error"].is_string(),
                "write to {:?} was allowed: {:?}",
                bad,
                out
            );
        }
        // And nothing landed next to the scratch copy.
        assert!(!dir.path().parent().unwrap().join("escaped.txt").exists());
    }

    #[test]
    fn creates_a_new_file_in_an_existing_folder() {
        let dir = TempDir::new("create");
        fs::create_dir_all(dir.path().join("src")).unwrap();
        let ctx = ctx_for(dir.path());

        let out = write_file(&json!({"path": "src/new.rs", "content": "fn main() {}"}), &ctx);
        assert_eq!(out["created"], json!(true), "{:?}", out);
        assert_eq!(
            fs::read_to_string(dir.path().join("src/new.rs")).unwrap(),
            "fn main() {}"
        );
    }

    #[test]
    fn says_so_when_the_folder_is_missing() {
        let dir = TempDir::new("nofolder");
        let ctx = ctx_for(dir.path());
        let out = write_file(&json!({"path": "nope/new.rs", "content": "x"}), &ctx);
        assert!(out["error"].as_str().unwrap().contains("does not exist"));
    }

    #[test]
    fn every_write_says_the_project_is_untouched() {
        let dir = TempDir::new("note");
        fs::write(dir.path().join("a.txt"), "one\n").unwrap();
        let ctx = ctx_for(dir.path());

        let e = edit_file(&json!({"path": "a.txt", "old_text": "one", "new_text": "two"}), &ctx);
        let w = write_file(&json!({"path": "b.txt", "content": "x"}), &ctx);
        for out in [e, w] {
            assert!(
                out["note"].as_str().unwrap().contains("scratch copy"),
                "{:?}",
                out
            );
        }
    }

    #[tokio::test]
    async fn runs_an_allowed_command_in_the_scratch_copy() {
        let dir = TempDir::new("cmd");
        let ctx = ctx_for(dir.path());
        let out = run_command(&json!({"command": "cargo --version"}), &ctx).await;
        assert_eq!(out["ok"], json!(true), "{:?}", out);
        assert!(out["output"].as_str().unwrap().contains("cargo"));
    }

    #[tokio::test]
    async fn refuses_a_command_the_gate_would_never_allow() {
        let dir = TempDir::new("cmd-no");
        let ctx = ctx_for(dir.path());
        let out = run_command(&json!({"command": "powershell -c whoami"}), &ctx).await;
        assert!(out["error"].as_str().unwrap().contains("shell"), "{:?}", out);
    }

    #[tokio::test]
    async fn refuses_a_shell_pipeline() {
        let dir = TempDir::new("cmd-pipe");
        let ctx = ctx_for(dir.path());
        let out = run_command(&json!({"command": "cargo test | rm -rf ."}), &ctx).await;
        assert!(out["error"].is_string(), "{:?}", out);
    }

    #[tokio::test]
    async fn a_failing_command_reports_rather_than_erroring() {
        // A non-zero exit is information for the model, not a tool failure.
        let dir = TempDir::new("cmd-fail");
        let ctx = ctx_for(dir.path());
        let out = run_command(&json!({"command": "cargo metadata --bogus-flag"}), &ctx).await;
        assert!(out["error"].is_null(), "{:?}", out);
        assert_eq!(out["ok"], json!(false));
    }
}
