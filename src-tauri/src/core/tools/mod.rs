//! The tool surface the model is allowed to call.
//!
//! Phase 1 shipped reading only. Phase 3 adds `edit_file`, `write_file` and
//! `run_command`, and they are offered **only** when the run has a scratch
//! copy of the project to work in. A session with no worktree gets exactly
//! the Phase 1 tool set, because a write tool pointed at a person's real
//! project folder is the one shortcut in this plan that is actually unsafe.
//!
//! Layout note: the plan said one file per tool. Four of the five tools share
//! the same path guard and the same directory walker, so they live together in
//! `files.rs` rather than duplicating that across four files.
//!
//! Two rules hold for every tool here:
//!
//! 1. **A tool never aborts the run.** On bad input it returns
//!    `{"error": "..."}` so the model can read the error and try again. The
//!    gate showed that feeding a mechanical error back is how a weak model
//!    corrects itself.
//! 2. **Every result is capped.** The usable context window is 32768 tokens,
//!    not the advertised 262144, so an uncapped `read_file` on a large file
//!    would eat the whole budget.

pub mod drafts;
pub mod link;
pub mod documents;
pub mod edit;
pub mod files;
pub mod memory;
pub mod tasks;
pub mod web;
pub mod work;

use crate::db::Database;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// What a tool is allowed to touch during one run.
#[derive(Clone, Debug, Default)]
pub struct ToolContext {
    /// The folder every file tool reads and writes.
    ///
    /// When the run has a scratch copy this is the worktree, not the person's
    /// project, so reads and writes see the same thing and a tool physically
    /// cannot reach the real files. `None` means this session has no project
    /// directory, and in that case no file tool is offered at all.
    pub root: Option<PathBuf>,
    /// The scratch copy backing `root`, when there is one. Its presence is
    /// what decides whether the writing tools are offered at all.
    pub worktree: Option<PathBuf>,
    /// What the scratch copy does not have: the project's uncommitted work.
    /// Worked out once when the copy is cut, because it costs a `git status`.
    pub worktree_note: Option<String>,
    /// Which set of memory blocks this run reads and writes: the project id,
    /// or "" for the blocks that apply everywhere.
    pub scope: String,
    /// The Ollama address, for the tools that need the model themselves:
    /// compacting a full memory block, and embedding a search query.
    pub endpoint: String,
    /// The model for small side jobs such as compaction. The settings'
    /// helper model when one is set, otherwise the run's own model.
    pub helper_model: String,
    /// The session the run belongs to, for its attached documents.
    pub session_id: String,
    /// Names of the documents this session can search. Empty means the
    /// document tools are not offered.
    pub documents: Vec<String>,
    /// The numbered passages this run has shown the model.
    pub sources: crate::core::docs::Sources,
    /// The runs whose work notes count for this answer.
    pub work_runs: std::collections::HashSet<String>,
    /// The answer whose tool calls are running, so a draft version can say
    /// which answer wrote it.
    pub message_id: Option<String>,
    /// The app, to ask its window if a diagram can be drawn. None in tests.
    pub app: Option<tauri::AppHandle>,
}

impl ToolContext {
    pub fn with_root(root: Option<String>) -> Self {
        let root = root
            .filter(|r| !r.trim().is_empty())
            .and_then(|r| std::fs::canonicalize(r).ok())
            .filter(|p| p.is_dir());
        ToolContext {
            root,
            ..Default::default()
        }
    }

    /// Point every file tool at the run's scratch copy.
    ///
    /// `root` moves with it, so reading and writing agree: the model sees its
    /// own edits when it reads a file back, and no tool holds a path to the
    /// person's real project at all.
    pub fn in_worktree(mut self, worktree: &Path) -> Self {
        self.root = Some(worktree.to_path_buf());
        self.worktree = Some(worktree.to_path_buf());
        self
    }

    pub fn in_scope(mut self, scope: Option<String>) -> Self {
        self.scope = scope.unwrap_or_default();
        self
    }
}

/// Why a path was refused.
#[derive(Debug, PartialEq, Eq)]
pub enum PathError {
    NoWorkspace,
    Absolute,
    Escapes,
    Missing,
}

impl PathError {
    pub fn message(&self) -> &'static str {
        match self {
            PathError::NoWorkspace => {
                "This session has no workspace folder, so file tools are unavailable."
            }
            PathError::Absolute => {
                "Use a path relative to the workspace folder, not an absolute path."
            }
            PathError::Escapes => "That path is outside the workspace folder.",
            PathError::Missing => "No such file or folder in the workspace.",
        }
    }
}

/// Resolve a model-supplied relative path against the workspace root.
///
/// This is a security boundary, so it is deliberately strict:
///
/// - an absolute path is refused outright, rather than quietly re-rooted;
/// - the result is canonicalised, which resolves `..` **and** symlinks, so a
///   symlink pointing out of the project cannot be used to escape;
/// - the canonical result must still sit under the canonical root.
///
/// Canonicalising requires the path to exist, which is fine: every tool here
/// reads something that must already be there.
pub fn resolve_in_root(ctx: &ToolContext, raw: &str) -> Result<PathBuf, PathError> {
    let root = ctx.root.as_ref().ok_or(PathError::NoWorkspace)?;

    let cleaned = raw.trim().replace('\\', "/");
    let rel = cleaned.trim_start_matches("./");

    if rel.is_empty() || rel == "." {
        return Ok(root.clone());
    }

    // Refuse anything the OS would read as absolute, including "C:/..." and
    // "/etc/passwd", before it ever reaches the filesystem.
    if Path::new(rel).is_absolute() || rel.starts_with('/') || rel.chars().nth(1) == Some(':') {
        return Err(PathError::Absolute);
    }

    let joined = root.join(rel);
    let canonical = std::fs::canonicalize(&joined).map_err(|_| PathError::Missing)?;

    if canonical == *root || canonical.starts_with(root) {
        Ok(canonical)
    } else {
        Err(PathError::Escapes)
    }
}

/// Show a path back to the model the way the model gave it: relative, with
/// forward slashes. An absolute Windows verbatim path (`\\?\D:\...`) in a tool
/// result is noise that also wastes context.
pub fn display_path(ctx: &ToolContext, p: &Path) -> String {
    let rel = ctx
        .root
        .as_ref()
        .and_then(|root| p.strip_prefix(root).ok())
        .unwrap_or(p);
    let s = rel.to_string_lossy().replace('\\', "/");
    if s.is_empty() {
        ".".to_string()
    } else {
        s
    }
}

/// Folders that are never worth a model's context budget.
pub const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".venv",
    "__pycache__",
    ".cache",
];

pub fn is_skipped(name: &str) -> bool {
    SKIP_DIRS.contains(&name)
}

/// The tool definitions handed to Ollama in the `tools` field.
///
/// The file tools are omitted entirely when the session has no workspace. A
/// tool the model cannot use should not be in its prompt: it only invites a
/// call that is guaranteed to fail.
pub fn definitions(ctx: &ToolContext) -> Vec<Value> {
    let mut defs = vec![web::definition(), link::definition()];
    // Always offered, like the task list: a draft is how anything longer
    // than a short answer reaches the person.
    defs.extend(drafts::definitions());
    defs.extend(memory::definitions());
    // Always offered. A plan is what keeps a weak model on course, and a run
    // with no project folder needs one just as much as a run with one.
    defs.push(tasks::definition());
    defs.push(work::definition());
    if !ctx.documents.is_empty() {
        defs.extend(documents::definitions(ctx));
    }
    if ctx.root.is_some() {
        defs.extend(files::definitions());
        // Writing is offered only with a scratch copy to write into. Without
        // one, `root` is the person's real project, and a write tool there
        // would change their files with nothing to review first.
        if ctx.worktree.is_some() {
            defs.extend(edit::definitions());
        }
    }
    defs
}

/// Every tool name this build knows, whether or not it is currently offered.
pub fn all_names() -> Vec<&'static str> {
    let mut names = vec![web::NAME, link::NAME];
    names.extend(drafts::NAMES);
    names.extend(documents::NAMES);
    names.extend(memory::NAMES);
    names.extend(tasks::NAMES);
    names.extend(work::NAMES);
    names.extend(files::NAMES);
    names.extend(edit::NAMES);
    names
}

/// Run one tool call.
///
/// Returns a JSON value in every case, including failure, because the result
/// is fed straight back to the model as a `tool` message.
pub async fn execute(name: &str, args: &Value, ctx: &ToolContext, db: &Database) -> Value {
    match name {
        web::NAME => web::run(args).await,
        link::NAME => link::run(args, ctx, db).await,
        n if drafts::NAMES.contains(&n) => {
            if let (Some(app), Some(diagram)) = (&ctx.app, drafts::diagram_in(n, args, ctx, db)) {
                if let Err(why) = crate::core::diagram::check(app, &diagram).await {
                    return drafts::not_drawn(&why, args);
                }
            }
            drafts::run(n, args, ctx, db)
        }
        n if documents::NAMES.contains(&n) => documents::run(n, args, ctx, db).await,
        n if memory::NAMES.contains(&n) => memory::run(n, args, ctx, db).await,
        n if tasks::NAMES.contains(&n) => tasks::run(args, ctx, db),
        work::NAME => work::run(args, ctx, db),
        n if files::NAMES.contains(&n) => files::run(n, args, ctx),
        n if edit::NAMES.contains(&n) => {
            // Belt and braces. The loop refuses a write tool before it gets
            // here, but a tool that can change files should not rely on one
            // caller being careful.
            if ctx.worktree.is_none() {
                json!({
                    "error": "There is no scratch copy of the project for this run, so nothing can be changed. \
                              The workspace folder must be a git repository with at least one commit."
                })
            } else {
                edit::run(n, args, ctx).await
            }
        }
        _ => json!({
            "error": format!("Unknown tool: {}. Available: {}.", name, all_names().join(", "))
        }),
    }
}

/// Pull a required string argument out of a tool call.
pub fn arg_str<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(|v| v.as_str())
}

/// Pull an optional unsigned argument, tolerating a model that sends a string.
pub fn arg_usize(args: &Value, key: &str) -> Option<usize> {
    let v = args.get(key)?;
    if let Some(n) = v.as_u64() {
        return Some(n as usize);
    }
    v.as_str()?.trim().parse().ok()
}

/// Pull an optional boolean, tolerating a model that sends "true".
pub fn arg_bool(args: &Value, key: &str) -> Option<bool> {
    let v = args.get(key)?;
    if let Some(b) = v.as_bool() {
        return Some(b);
    }
    match v.as_str()?.trim().to_ascii_lowercase().as_str() {
        "true" | "yes" | "1" => Some(true),
        "false" | "no" | "0" => Some(false),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// A temp directory that cleans itself up, so the tests need no dev-dependency.
    struct TempDir(PathBuf);

    impl TempDir {
        fn new(tag: &str) -> Self {
            let p = std::env::temp_dir().join(format!(
                "anukri-tools-{}-{}",
                tag,
                uuid::Uuid::new_v4()
            ));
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
    fn resolves_a_plain_relative_path() {
        let dir = TempDir::new("plain");
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(dir.path().join("src/main.rs"), "fn main() {}").unwrap();
        let ctx = ctx_for(dir.path());

        let got = resolve_in_root(&ctx, "src/main.rs").unwrap();
        assert!(got.ends_with("main.rs"));
        assert_eq!(display_path(&ctx, &got), "src/main.rs");
    }

    #[test]
    fn accepts_backslashes_and_dot_slash() {
        let dir = TempDir::new("slashes");
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(dir.path().join("src/a.txt"), "x").unwrap();
        let ctx = ctx_for(dir.path());

        assert!(resolve_in_root(&ctx, "src\\a.txt").is_ok());
        assert!(resolve_in_root(&ctx, "./src/a.txt").is_ok());
    }

    #[test]
    fn refuses_to_climb_out_with_dotdot() {
        let dir = TempDir::new("climb");
        fs::create_dir_all(dir.path().join("src")).unwrap();
        let ctx = ctx_for(dir.path());

        // The parent exists, so this is a real escape attempt and not a typo.
        let err = resolve_in_root(&ctx, "../").unwrap_err();
        assert_eq!(err, PathError::Escapes);
        assert!(matches!(
            resolve_in_root(&ctx, "src/../../"),
            Err(PathError::Escapes)
        ));
    }

    #[test]
    fn refuses_absolute_paths() {
        let dir = TempDir::new("abs");
        let ctx = ctx_for(dir.path());

        assert_eq!(
            resolve_in_root(&ctx, "/etc/passwd").unwrap_err(),
            PathError::Absolute
        );
        assert_eq!(
            resolve_in_root(&ctx, "C:/Windows/System32/config").unwrap_err(),
            PathError::Absolute
        );
    }

    #[test]
    fn refuses_everything_when_there_is_no_workspace() {
        let ctx = ToolContext::default();
        assert_eq!(
            resolve_in_root(&ctx, "src/main.rs").unwrap_err(),
            PathError::NoWorkspace
        );
        // ...and the file tools are not even advertised.
        let names: Vec<String> = definitions(&ctx)
            .iter()
            .filter_map(|d| d["function"]["name"].as_str().map(String::from))
            .collect();
        assert!(!names.iter().any(|n| files::NAMES.contains(&n.as_str())));
        // Memory needs no folder, so it stays.
        assert!(names.contains(&memory::APPEND.to_string()));
    }

    #[test]
    fn a_bad_root_is_the_same_as_no_root() {
        let ctx = ToolContext::with_root(Some("Z:/definitely/not/here".into()));
        assert!(ctx.root.is_none());
        let ctx = ToolContext::with_root(Some("   ".into()));
        assert!(ctx.root.is_none());
    }

    #[test]
    fn offers_file_tools_once_there_is_a_root() {
        let dir = TempDir::new("defs");
        let ctx = ctx_for(dir.path());
        let names: Vec<String> = definitions(&ctx)
            .iter()
            .filter_map(|d| d["function"]["name"].as_str().map(String::from))
            .collect();
        for n in files::NAMES {
            assert!(names.contains(&n.to_string()), "missing {}", n);
        }
    }

    #[test]
    fn unknown_tool_reports_instead_of_panicking() {
        let db = Database::new(":memory:").unwrap();
        let out = tokio::runtime::Runtime::new().unwrap().block_on(execute(
            "delete_everything",
            &json!({}),
            &ToolContext::default(),
            &db,
        ));
        assert!(out["error"].as_str().unwrap().contains("Unknown tool"));
    }

    #[test]
    fn argument_coercion_tolerates_a_sloppy_model() {
        let args = json!({"n": "12", "flag": "YES", "m": 3, "b": true});
        assert_eq!(arg_usize(&args, "n"), Some(12));
        assert_eq!(arg_usize(&args, "m"), Some(3));
        assert_eq!(arg_bool(&args, "flag"), Some(true));
        assert_eq!(arg_bool(&args, "b"), Some(true));
        assert_eq!(arg_usize(&args, "missing"), None);
    }
}
