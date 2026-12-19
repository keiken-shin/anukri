//! A scratch copy of the project for one run.
//!
//! Decision D7: this machine is Windows 11 Home, which has no Windows
//! Sandbox, so a git worktree is the practical isolation. The model edits a
//! separate checkout of the same repository. Nothing it writes can reach the
//! real project folder until a diff has been read and approved, and if the run
//! goes wrong the whole thing is thrown away by deleting a directory.
//!
//! The worktree is detached, not on a branch. A branch would be one more thing
//! to name, to clean up, and to leave lying around in the person's repository
//! after a run they did not like. Detached leaves nothing behind.
//!
//! The worktree lives under the app's own data folder, never inside the
//! project, so a run in flight never shows up in the person's file explorer,
//! their editor, or their own `git status`.

use crate::core::exec;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Long enough for git to do anything it needs on a large repository, short
/// enough that a wedged git does not hold a run open forever.
const GIT_TIMEOUT: Duration = Duration::from_secs(120);

/// A prepared worktree. Dropping this does **not** delete it: a run that fails
/// should leave its evidence behind, and cleanup is an explicit decision.
#[derive(Debug, Clone)]
pub struct Worktree {
    /// The real project folder this was cut from.
    pub project: PathBuf,
    /// The scratch checkout the model edits.
    pub path: PathBuf,
}

async fn git(cwd: &Path, args: &[&str]) -> Result<exec::Output, String> {
    let owned: Vec<String> = args.iter().map(|s| s.to_string()).collect();
    exec::run("git", &owned, cwd, GIT_TIMEOUT).await
}

/// The line that tells the model what its scratch copy does not have.
///
/// The copy is `git worktree add --detach HEAD`, so it holds the project **as
/// last committed**. Work that is not committed is not in it. A model told
/// nothing about that hunts for a file that is not there and runs out of
/// steps, which is exactly what happened the first time this was measured.
///
/// Returns nothing when the project is clean, which is the normal case.
pub async fn uncommitted_note(project: &Path) -> Option<String> {
    let out = git(project, &["status", "--porcelain"]).await.ok()?;
    if !out.ok() {
        return None;
    }
    let files: Vec<&str> = out
        .stdout
        .lines()
        .filter_map(|l| l.get(3..))
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    if files.is_empty() {
        return None;
    }

    const SHOW: usize = 20;
    let listed = files
        .iter()
        .take(SHOW)
        .map(|f| format!("- {f}"))
        .collect::<Vec<_>>()
        .join("\n");
    let more = files.len().saturating_sub(SHOW);
    Some(format!(
        "You are working in a copy of the project as it was last committed. \
         {} file{} {} uncommitted work, so {} not as you will find {} here, and a \
         new file among them is not here at all. Do not go looking for it: say so \
         instead.\n{}{}",
        files.len(),
        if files.len() == 1 { "" } else { "s" },
        if files.len() == 1 { "has" } else { "have" },
        if files.len() == 1 { "it is" } else { "they are" },
        if files.len() == 1 { "it" } else { "them" },
        listed,
        if more > 0 {
            format!("\n- and {more} more")
        } else {
            String::new()
        }
    ))
}

/// A path in the form git will accept as an argument.
///
/// `fs::canonicalize` on Windows returns a verbatim path, `\\?\C:\...`. Rust's
/// own file APIs understand that form, but git does not: it reads the leading
/// slashes as a URL-ish prefix and fails with "could not create leading
/// directories of '//?/C:/...'". Every path handed to git goes through here.
fn git_arg(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    match s.strip_prefix(r"\\?\") {
        Some(rest) => rest.to_string(),
        None => s,
    }
}

/// Is this folder inside a git repository with at least one commit?
///
/// Both halves matter. `git worktree add` fails on a repository that has no
/// commit yet, and the message it gives is not one a person would act on.
pub async fn usable(project: &Path) -> Result<(), String> {
    let out = git(project, &["rev-parse", "--git-dir"]).await?;
    if !out.ok() {
        return Err(
            "This project folder is not a git repository, so there is no safe place to make \
             changes. Run `git init` in it and make one commit first."
                .into(),
        );
    }
    let head = git(project, &["rev-parse", "--verify", "HEAD"]).await?;
    if !head.ok() {
        return Err(
            "This repository has no commits yet, so there is nothing to branch a scratch copy \
             from. Make one commit first."
                .into(),
        );
    }
    Ok(())
}

/// Cut a scratch copy of `project` at its current commit.
pub async fn prepare(project: &Path, parent: &Path, run_id: &str) -> Result<Worktree, String> {
    usable(project).await?;

    std::fs::create_dir_all(parent)
        .map_err(|e| format!("Could not make a place for the scratch copy: {e}"))?;
    let path = parent.join(run_id);
    if path.exists() {
        return Err("A scratch copy for this run already exists.".into());
    }

    let target = git_arg(&path);
    let out = git(project, &["worktree", "add", "--detach", &target, "HEAD"]).await?;
    if !out.ok() {
        return Err(format!(
            "Could not make a scratch copy of the project: {}",
            out.for_model()
        ));
    }

    Ok(Worktree {
        project: project.to_path_buf(),
        path: std::fs::canonicalize(&path).unwrap_or(path),
    })
}

impl Worktree {
    /// Everything the run has changed, as a patch.
    ///
    /// `add -N` first, so that files the run created appear in the diff.
    /// Without it `git diff` shows only edits to files that already existed,
    /// and a new file would be approved without ever being shown.
    pub async fn diff(&self) -> Result<String, String> {
        let _ = git(&self.path, &["add", "-N", "."]).await?;
        let out = git(&self.path, &["diff", "--no-color"]).await?;
        if !out.ok() {
            return Err(format!("Could not read the changes: {}", out.for_model()));
        }
        Ok(out.stdout)
    }

    /// One line per file: how many lines were added and removed.
    ///
    /// `--numstat`, not `--stat`. `--stat` draws a little bar of `+` and `-`
    /// characters, so a file reads as `src/greet.js | 2 +-`, which is git's
    /// own shorthand and means nothing to someone who has not learned it.
    /// Numbers can be put into words by whoever shows them.
    pub async fn summary(&self) -> Result<Vec<FileChange>, String> {
        let _ = git(&self.path, &["add", "-N", "."]).await?;
        let out = git(&self.path, &["diff", "--numstat", "--no-color"]).await?;
        Ok(out
            .stdout
            .lines()
            .filter_map(|line| {
                let mut parts = line.split('\t');
                let added = parts.next()?;
                let removed = parts.next()?;
                let path = parts.next()?.trim().to_string();
                if path.is_empty() {
                    return None;
                }
                Some(FileChange {
                    path,
                    // A dash means a binary file, where counting lines has no
                    // meaning. `None` says so rather than pretending it is 0.
                    added: added.parse().ok(),
                    removed: removed.parse().ok(),
                })
            })
            .collect())
    }

    /// Would this patch apply cleanly to the real project?
    ///
    /// This is checker D4.2, and it is also the thing that makes approval
    /// honest: there is no point showing a diff and a button if pressing the
    /// button would half-apply it.
    pub async fn applies_to_project(&self, patch: &str) -> Result<(), String> {
        if patch.trim().is_empty() {
            return Err("There are no changes to apply.".into());
        }
        let file = std::env::temp_dir().join(format!("anukri-check-{}.patch", uuid::Uuid::new_v4()));
        std::fs::write(&file, patch).map_err(|e| format!("Could not write the patch: {e}"))?;
        let arg = git_arg(&file);
        let out = git(&self.project, &["apply", "--check", &arg]).await;
        let _ = std::fs::remove_file(&file);
        match out? {
            o if o.ok() => Ok(()),
            o => Err(format!(
                "These changes do not fit the project as it stands now: {}",
                o.for_model()
            )),
        }
    }

    /// Put the run's changes into the real project folder.
    ///
    /// The patch is applied to the working tree and nothing is committed. The
    /// person's branch, staging area and history are left exactly as they
    /// were, so what they get is the same thing they would get from editing
    /// the files themselves, and they decide what to commit.
    pub async fn apply_to_project(&self, patch: &str) -> Result<(), String> {
        self.applies_to_project(patch).await?;
        let file = std::env::temp_dir().join(format!("anukri-apply-{}.patch", uuid::Uuid::new_v4()));
        std::fs::write(&file, patch).map_err(|e| format!("Could not write the patch: {e}"))?;
        let arg = git_arg(&file);
        let out = git(&self.project, &["apply", &arg]).await;
        let _ = std::fs::remove_file(&file);
        match out? {
            o if o.ok() => Ok(()),
            o => Err(format!("Could not apply the changes: {}", o.for_model())),
        }
    }

    /// Throw the scratch copy away.
    pub async fn discard(&self) -> Result<(), String> {
        let target = git_arg(&self.path);
        let out = git(&self.project, &["worktree", "remove", "--force", &target]).await?;
        if !out.ok() {
            // git refused, so take the directory out by hand and then let git
            // forget about it. Leaving a stale entry would block the next run
            // that happens to pick the same name.
            let _ = std::fs::remove_dir_all(&self.path);
            let _ = git(&self.project, &["worktree", "prune"]).await;
        }
        Ok(())
    }
}

// ── finding a run's scratch copy again ────────────────────────────────────────

/// Where scratch copies live: in the app's own data folder.
///
/// Never inside the project. A worktree under the project would show up in
/// the person's file explorer, their editor's search, and their own
/// `git status`, which is three kinds of confusion for no benefit.
pub fn parent_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(crate::data_dir(app)?.join("worktrees"))
}

/// Rebuild the handle for a run's scratch copy after the run has finished.
///
/// Nothing is stored for this: the path is the run id under `parent_dir`, and
/// the project comes from the run's session. One fewer column to keep in step
/// with the filesystem.
pub fn for_run(
    app: &tauri::AppHandle,
    db: &crate::db::Database,
    run_id: &str,
) -> Result<Worktree, String> {
    let session_id: String = {
        let conn = db
            .conn
            .lock()
            .map_err(|_| "The database is busy.".to_string())?;
        conn.query_row(
            "SELECT session_id FROM runs WHERE id = ?1",
            rusqlite::params![run_id],
            |r| r.get(0),
        )
        .map_err(|_| "No such run.".to_string())?
    };

    let project = crate::core::ledger::workspace_root_for_session(db, &session_id)
        .and_then(|r| std::fs::canonicalize(r).ok())
        .ok_or_else(|| "That run's chat no longer has a project folder.".to_string())?;

    let path = parent_dir(app)?.join(run_id);
    if !path.is_dir() {
        return Err("This run has no changes waiting: its scratch copy is gone.".into());
    }
    Ok(Worktree {
        project,
        path: std::fs::canonicalize(&path).unwrap_or(path),
    })
}

/// One changed file. `None` for a binary file, where lines mean nothing.
#[derive(Debug, Clone, serde::Serialize)]
pub struct FileChange {
    pub path: String,
    pub added: Option<usize>,
    pub removed: Option<usize>,
}

/// What a run changed, for the approval screen.
#[derive(Debug, serde::Serialize)]
pub struct ChangeSet {
    pub run_id: String,
    /// One entry per file.
    pub files: Vec<FileChange>,
    /// The whole patch.
    pub diff: String,
    pub has_changes: bool,
    /// Whether it would still apply to the project as it stands now. False
    /// means the person has edited the same lines since, and the approve
    /// button must not pretend otherwise.
    pub applies: bool,
    /// Why not, when `applies` is false.
    pub blocked_reason: Option<String>,
}

/// Show what a run changed, without changing anything.
#[tauri::command]
pub async fn get_run_changes(
    run_id: String,
    app: tauri::AppHandle,
) -> Result<ChangeSet, String> {
    let wt = {
        let db = <tauri::AppHandle as tauri::Manager<_>>::state::<crate::db::Database>(&app);
        for_run(&app, &db, &run_id)?
    };
    let diff = wt.diff().await?;
    let files = wt.summary().await.unwrap_or_default();
    let has_changes = !diff.trim().is_empty();

    let (applies, blocked_reason) = if has_changes {
        match wt.applies_to_project(&diff).await {
            Ok(()) => (true, None),
            Err(why) => (false, Some(why)),
        }
    } else {
        (false, None)
    };

    Ok(ChangeSet {
        run_id,
        files,
        diff,
        has_changes,
        applies,
        blocked_reason,
    })
}

/// Put a run's changes into the project, then throw the scratch copy away.
///
/// Only ever called because a person pressed a button after reading the diff.
#[tauri::command]
pub async fn approve_run_changes(run_id: String, app: tauri::AppHandle) -> Result<(), String> {
    let wt = {
        let db = <tauri::AppHandle as tauri::Manager<_>>::state::<crate::db::Database>(&app);
        for_run(&app, &db, &run_id)?
    };
    let diff = wt.diff().await?;
    if diff.trim().is_empty() {
        return Err("This run changed nothing.".into());
    }
    wt.apply_to_project(&diff).await?;
    wt.discard().await
}

/// Throw a run's changes away. The project is never touched.
#[tauri::command]
pub async fn discard_run_changes(run_id: String, app: tauri::AppHandle) -> Result<(), String> {
    let wt = {
        let db = <tauri::AppHandle as tauri::Manager<_>>::state::<crate::db::Database>(&app);
        for_run(&app, &db, &run_id)?
    };
    wt.discard().await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(tag: &str) -> Self {
            let p = std::env::temp_dir().join(format!("anukri-wt-{}-{}", tag, uuid::Uuid::new_v4()));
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

    async fn repo_with_one_commit(tag: &str) -> TempDir {
        let dir = TempDir::new(tag);
        let p = dir.path();
        for args in [
            vec!["init", "-q"],
            vec!["config", "user.email", "test@example.com"],
            vec!["config", "user.name", "Test"],
            vec!["config", "commit.gpgsign", "false"],
            // Pinned, because Git for Windows usually ships with
            // `core.autocrlf=true` globally. With it on, `git apply` rewrites
            // every line ending in the file it touches, and the test would be
            // measuring this machine's git setup instead of this module. The
            // app itself does **not** pin this: it goes through git precisely
            // so that a project gets the line endings its own config asks for.
            vec!["config", "core.autocrlf", "false"],
        ] {
            let out = git(p, &args).await.unwrap();
            assert!(out.ok(), "git {:?} failed: {}", args, out.for_model());
        }
        fs::write(p.join("hello.txt"), "one\ntwo\nthree\n").unwrap();
        assert!(git(p, &["add", "."]).await.unwrap().ok());
        let c = git(p, &["commit", "-q", "-m", "first"]).await.unwrap();
        assert!(c.ok(), "commit failed: {}", c.for_model());
        dir
    }

    #[tokio::test]
    async fn a_clean_project_gets_no_note() {
        let dir = repo_with_one_commit("clean").await;
        assert!(uncommitted_note(dir.path()).await.is_none());
    }

    #[tokio::test]
    async fn uncommitted_work_is_named_so_the_model_stops_hunting_for_it() {
        let dir = repo_with_one_commit("dirty").await;
        fs::write(dir.path().join("hello.txt"), "one\ntwo\nchanged\n").unwrap();
        fs::write(dir.path().join("brand-new.rs"), "fn main() {}\n").unwrap();

        let note = uncommitted_note(dir.path()).await.expect("expected a note");
        assert!(note.contains("hello.txt"), "{note}");
        assert!(note.contains("brand-new.rs"), "{note}");
        assert!(note.contains("last committed"), "{note}");
    }

    #[tokio::test]
    async fn refuses_a_folder_that_is_not_a_repository() {
        let dir = TempDir::new("plain");
        let err = usable(dir.path()).await.unwrap_err();
        assert!(err.contains("git init"), "unhelpful: {}", err);
    }

    #[tokio::test]
    async fn refuses_a_repository_with_no_commits() {
        let dir = TempDir::new("empty");
        assert!(git(dir.path(), &["init", "-q"]).await.unwrap().ok());
        let err = usable(dir.path()).await.unwrap_err();
        assert!(err.contains("no commits"), "unhelpful: {}", err);
    }

    #[tokio::test]
    async fn an_edit_stays_out_of_the_project_until_it_is_approved() {
        let repo = repo_with_one_commit("isolate").await;
        let scratch = TempDir::new("scratch");
        let wt = prepare(repo.path(), scratch.path(), "run-1").await.unwrap();

        fs::write(wt.path.join("hello.txt"), "one\nCHANGED\nthree\n").unwrap();

        // The real project has not moved.
        let real = fs::read_to_string(repo.path().join("hello.txt")).unwrap();
        assert_eq!(real, "one\ntwo\nthree\n", "the project was touched early");

        let patch = wt.diff().await.unwrap();
        assert!(patch.contains("CHANGED"), "the diff missed the edit");

        // Counts, not git's `2 +-` shorthand, so the screen can say it in
        // words. One line replaced is one added and one removed.
        let files = wt.summary().await.unwrap();
        assert_eq!(files.len(), 1, "{:?}", files);
        assert_eq!(files[0].path, "hello.txt");
        assert_eq!(files[0].added, Some(1));
        assert_eq!(files[0].removed, Some(1));

        wt.apply_to_project(&patch).await.unwrap();
        let after = fs::read_to_string(repo.path().join("hello.txt")).unwrap();
        assert_eq!(after, "one\nCHANGED\nthree\n");

        wt.discard().await.unwrap();
        assert!(!wt.path.exists(), "the scratch copy was left behind");
    }

    #[tokio::test]
    async fn a_new_file_shows_up_in_the_diff() {
        // Without `add -N` git would not mention it, and it would be approved
        // without ever being shown.
        let repo = repo_with_one_commit("newfile").await;
        let scratch = TempDir::new("scratch2");
        let wt = prepare(repo.path(), scratch.path(), "run-2").await.unwrap();

        fs::write(wt.path.join("added.txt"), "brand new\n").unwrap();
        let patch = wt.diff().await.unwrap();
        assert!(patch.contains("added.txt"), "new file missing from: {}", patch);
        assert!(patch.contains("brand new"));

        wt.apply_to_project(&patch).await.unwrap();
        assert!(repo.path().join("added.txt").is_file());
        wt.discard().await.unwrap();
    }

    #[tokio::test]
    async fn discarding_leaves_the_project_untouched() {
        let repo = repo_with_one_commit("discard").await;
        let scratch = TempDir::new("scratch3");
        let wt = prepare(repo.path(), scratch.path(), "run-3").await.unwrap();

        fs::write(wt.path.join("hello.txt"), "wrecked\n").unwrap();
        wt.discard().await.unwrap();

        let real = fs::read_to_string(repo.path().join("hello.txt")).unwrap();
        assert_eq!(real, "one\ntwo\nthree\n");
        assert!(!wt.path.exists());
    }

    #[tokio::test]
    async fn a_patch_that_no_longer_fits_is_refused_before_it_half_applies() {
        let repo = repo_with_one_commit("conflict").await;
        let scratch = TempDir::new("scratch4");
        let wt = prepare(repo.path(), scratch.path(), "run-4").await.unwrap();

        fs::write(wt.path.join("hello.txt"), "one\nFROM THE RUN\nthree\n").unwrap();
        let patch = wt.diff().await.unwrap();

        // Meanwhile the person edits the same line themselves.
        fs::write(repo.path().join("hello.txt"), "one\nBY HAND\nthree\n").unwrap();

        let err = wt.applies_to_project(&patch).await.unwrap_err();
        assert!(err.contains("do not fit"), "unhelpful: {}", err);

        // And the person's own edit survived.
        let real = fs::read_to_string(repo.path().join("hello.txt")).unwrap();
        assert_eq!(real, "one\nBY HAND\nthree\n");
        wt.discard().await.unwrap();
    }

    #[tokio::test]
    async fn an_empty_patch_is_refused() {
        let repo = repo_with_one_commit("empty-patch").await;
        let scratch = TempDir::new("scratch5");
        let wt = prepare(repo.path(), scratch.path(), "run-5").await.unwrap();
        assert!(wt.diff().await.unwrap().trim().is_empty());
        assert!(wt.applies_to_project("").await.is_err());
        wt.discard().await.unwrap();
    }
}
