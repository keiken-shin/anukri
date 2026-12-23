//! The commands a project uses to check itself.
//!
//! Decision D4's third checker: tests and typecheck, worked out from
//! `package.json` and `Cargo.toml` rather than asked for or guessed. A model
//! that is told "run `npm run typecheck`" runs it. A model that is not told
//! invents `npm run check`, watches it fail, and burns two steps finding out
//! what every person who works on the project already knows.
//!
//! Only commands the permission gate already allows are emitted. A suggestion
//! that makes the app stop and ask would turn a helpful hint into an
//! interruption, so the two lists are kept in step on purpose: see the test at
//! the bottom of this file, which checks exactly that.

use serde::Serialize;
use std::path::Path;
use std::time::Duration;

/// The npm scripts worth running, in the order a person would run them.
/// Anything else in `scripts` is the project's own business: `dev` starts a
/// server that never exits, `deploy` is not ours to run.
const NPM_SCRIPTS: &[&str] = &["typecheck", "lint", "test", "build"];

/// Work out how this project checks itself.
pub fn detect(root: &Path) -> Vec<String> {
    let mut out = Vec::new();

    if let Some(scripts) = npm_scripts(root) {
        for name in NPM_SCRIPTS {
            if scripts.iter().any(|s| s == name) {
                // `npm test` is the one with its own verb. The rest go
                // through `run`.
                out.push(if *name == "test" {
                    "npm test".to_string()
                } else {
                    format!("npm run {name}")
                });
            }
        }
    }

    if root.join("Cargo.toml").is_file() {
        out.push("cargo test".to_string());
        out.push("cargo clippy --all-targets".to_string());
    }

    if root.join("pyproject.toml").is_file()
        || root.join("pytest.ini").is_file()
        || root.join("tox.ini").is_file()
    {
        out.push("pytest".to_string());
    }

    out
}

/// The script names in `package.json`, if there is one we can read.
fn npm_scripts(root: &Path) -> Option<Vec<String>> {
    let text = std::fs::read_to_string(root.join("package.json")).ok()?;
    let parsed: serde_json::Value = serde_json::from_str(&text).ok()?;
    let scripts = parsed.get("scripts")?.as_object()?;
    Some(
        scripts
            .iter()
            // What `npm init` writes. It always fails, and means "none".
            .filter(|(_, v)| !v.as_str().unwrap_or_default().contains("no test specified"))
            .map(|(k, _)| k.clone())
            .collect(),
    )
}

/// The line that goes in the prompt, or nothing when the project says nothing
/// about how to check it.
pub fn describe(root: &Path) -> Option<String> {
    let found = detect(root);
    if found.is_empty() {
        return None;
    }
    Some(format!(
        "This project checks itself with these commands. After you change a file, \
         run the ones that cover it, and fix what they report before you stop:\n{}",
        found
            .iter()
            .map(|c| format!("- {c}"))
            .collect::<Vec<_>>()
            .join("\n")
    ))
}

/// One check, as the changes card and the run view show it.
#[derive(Debug, Clone, Serialize)]
pub struct CheckResult {
    pub command: String,
    pub ok: bool,
    /// What it printed, with the middle left out when long.
    pub output: String,
}

/// Long enough for a first Rust build.
const CHECK_TIMEOUT: Duration = Duration::from_secs(600);

/// The checks that only look. `build` writes files and `lint` is often set up
/// to rewrite them, so neither runs in the person's own folder unasked.
fn only_look(command: &str) -> bool {
    matches!(command, "npm run typecheck" | "npm test" | "cargo test" | "pytest")
}

async fn run_all(root: &Path) -> Vec<CheckResult> {
    let mut out = Vec::new();
    for command in detect(root).into_iter().filter(|c| only_look(c)) {
        let mut words = command.split(' ').map(String::from);
        let program = words.next().unwrap_or_default();
        let args: Vec<String> = words.collect();
        out.push(match crate::core::exec::run(&program, &args, root, CHECK_TIMEOUT).await {
            Ok(o) => CheckResult { command, ok: o.ok(), output: o.for_model() },
            Err(e) => CheckResult { command, ok: false, output: e },
        });
    }
    out
}

/// Run the project's own checks after a run's changes were applied, and keep
/// the result with the run (T9.18).
///
/// In the project, not in the scratch copy: the copy has no `node_modules`
/// and no build cache, so there a check fails for reasons that have nothing
/// to do with the change.
#[tauri::command]
pub async fn run_project_checks(run_id: String, app: tauri::AppHandle) -> Result<Vec<CheckResult>, String> {
    let root = crate::core::worktree::project_of_run(&app, &run_id)?;
    let results = run_all(&root).await;
    let db = <tauri::AppHandle as tauri::Manager<_>>::state::<crate::db::Database>(&app);
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE runs SET checks = ?2 WHERE id = ?1",
        rusqlite::params![run_id, serde_json::to_string(&results).map_err(|e| e.to_string())?],
    )
    .map_err(|e| e.to_string())?;
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::permission::{judge_command, parse_command, Decision};
    use std::fs;
    use std::path::PathBuf;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(tag: &str) -> Self {
            let p = std::env::temp_dir()
                .join(format!("anukri-checks-{}-{}", tag, uuid::Uuid::new_v4()));
            fs::create_dir_all(&p).unwrap();
            TempDir(p)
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

    #[tokio::test]
    async fn runs_the_checks_that_only_look() {
        let dir = TempDir::new("run");
        fs::write(
            dir.path().join("package.json"),
            r#"{"scripts": {"typecheck": "node -e process.exit(1)", "test": "node -e 0", "build": "node -e 0", "lint": "node -e 0"}}"#,
        )
        .unwrap();
        let got: Vec<_> = run_all(dir.path()).await.into_iter().map(|c| (c.command, c.ok)).collect();
        assert_eq!(got, vec![("npm run typecheck".to_string(), false), ("npm test".to_string(), true)]);
    }

    #[test]
    fn the_placeholder_test_script_is_not_a_test() {
        let dir = TempDir::new("placeholder");
        fs::write(
            dir.path().join("package.json"),
            r#"{"scripts": {"test": "echo \"Error: no test specified\" && exit 1"}}"#,
        )
        .unwrap();
        assert!(detect(dir.path()).is_empty());
    }

    #[test]
    fn finds_nothing_in_a_plain_folder() {
        let dir = TempDir::new("plain");
        assert!(detect(dir.path()).is_empty());
        assert!(describe(dir.path()).is_none());
    }

    #[test]
    fn reads_the_npm_scripts_that_exist() {
        let dir = TempDir::new("npm");
        fs::write(
            dir.path().join("package.json"),
            r#"{"scripts": {"dev": "vite", "test": "vitest", "typecheck": "tsc --noEmit"}}"#,
        )
        .unwrap();

        let found = detect(dir.path());
        assert!(found.contains(&"npm test".to_string()), "{:?}", found);
        assert!(found.contains(&"npm run typecheck".to_string()), "{:?}", found);
        // `dev` starts a server that never exits.
        assert!(!found.iter().any(|c| c.contains("dev")), "{:?}", found);
    }

    #[test]
    fn puts_the_quick_checks_before_the_slow_ones() {
        let dir = TempDir::new("order");
        fs::write(
            dir.path().join("package.json"),
            r#"{"scripts": {"build": "vite build", "typecheck": "tsc", "test": "vitest"}}"#,
        )
        .unwrap();
        let found = detect(dir.path());
        let at = |c: &str| found.iter().position(|f| f == c).unwrap();
        assert!(at("npm run typecheck") < at("npm test"));
        assert!(at("npm test") < at("npm run build"));
    }

    #[test]
    fn a_rust_project_gets_its_own_two() {
        let dir = TempDir::new("rust");
        fs::write(dir.path().join("Cargo.toml"), "[package]\nname = \"x\"\n").unwrap();
        let found = detect(dir.path());
        assert!(found.contains(&"cargo test".to_string()));
        assert!(found.contains(&"cargo clippy --all-targets".to_string()));
    }

    #[test]
    fn a_mixed_project_gets_both_sets() {
        let dir = TempDir::new("mixed");
        fs::write(dir.path().join("Cargo.toml"), "[package]\nname = \"x\"\n").unwrap();
        fs::write(
            dir.path().join("package.json"),
            r#"{"scripts": {"test": "vitest"}}"#,
        )
        .unwrap();
        let found = detect(dir.path());
        assert!(found.contains(&"npm test".to_string()));
        assert!(found.contains(&"cargo test".to_string()));
    }

    #[test]
    fn broken_json_is_ignored_not_fatal() {
        let dir = TempDir::new("broken");
        fs::write(dir.path().join("package.json"), "{ not json at all").unwrap();
        assert!(detect(dir.path()).is_empty());
    }

    #[test]
    fn every_suggested_command_is_one_the_gate_already_allows() {
        // If these two lists drift apart, the app starts asking permission for
        // the very commands it told the model to run, twenty times a run. The
        // check belongs here, where a new suggestion is added.
        let dir = TempDir::new("gate");
        fs::write(dir.path().join("Cargo.toml"), "[package]\nname = \"x\"\n").unwrap();
        fs::write(
            dir.path().join("pyproject.toml"),
            "[project]\nname = \"x\"\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("package.json"),
            r#"{"scripts": {"test": "x", "typecheck": "x", "lint": "x", "build": "x"}}"#,
        )
        .unwrap();

        let found = detect(dir.path());
        assert!(found.len() >= 7, "expected every kind: {:?}", found);
        for c in &found {
            let parsed = parse_command(c).unwrap_or_else(|e| panic!("{c}: {e}"));
            assert_eq!(
                judge_command(&parsed),
                Decision::Allow,
                "the gate would interrupt for a command we suggested: {c}"
            );
        }
    }
}
