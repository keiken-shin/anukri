//! Running a program, with no shell in between.
//!
//! `core::permission` decides whether a command may run and splits it into a
//! program and arguments. This module is the other half: it takes those parts
//! and spawns them directly. Nothing here ever builds a command string again,
//! because the moment a string is handed to a shell, every guarantee the
//! permission gate makes is gone.
//!
//! Three things are enforced for every run:
//!
//! - **A working directory is required.** There is no "wherever the app
//!   happens to be". The caller passes the worktree.
//! - **A deadline.** A build that hangs must not hang the run with it.
//! - **A cap on output.** A command that prints a million lines would
//!   otherwise eat the whole context window in one step.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;

/// How much of a command's output the model is shown. Enough for a compiler
/// error with context, far short of the context window.
pub const OUTPUT_CAP: usize = 12_000;

/// What a finished command left behind.
#[derive(Debug, Clone)]
pub struct Output {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

impl Output {
    pub fn ok(&self) -> bool {
        !self.timed_out && self.code == Some(0)
    }

    /// The part worth sending back to the model: whichever stream spoke, with
    /// the middle cut out rather than the end, because a compiler puts the
    /// summary last and the first error first.
    pub fn for_model(&self) -> String {
        let mut text = String::new();
        if !self.stdout.trim().is_empty() {
            text.push_str(self.stdout.trim_end());
        }
        if !self.stderr.trim().is_empty() {
            if !text.is_empty() {
                text.push('\n');
            }
            text.push_str(self.stderr.trim_end());
        }
        cap_middle(&text, OUTPUT_CAP)
    }
}

/// Trim the middle out of a long output, keeping both ends.
pub fn cap_middle(text: &str, cap: usize) -> String {
    if text.chars().count() <= cap {
        return text.to_string();
    }
    let keep = cap / 2;
    let chars: Vec<char> = text.chars().collect();
    let head: String = chars[..keep].iter().collect();
    let tail: String = chars[chars.len() - keep..].iter().collect();
    let cut = chars.len() - keep * 2;
    format!("{head}\n\n[... {cut} characters of output left out ...]\n\n{tail}")
}

/// Find the real file for a program name.
///
/// On Windows a great many development tools are not `.exe` at all: `npm`,
/// `npx` and `tsc` are `.cmd` shims, and `Command::new("npm")` simply fails
/// with "program not found". The OS only applies `PATHEXT` for you when a
/// shell is involved, and there is deliberately no shell here, so the lookup
/// has to be done by hand.
pub fn resolve_program(program: &str) -> Option<PathBuf> {
    // A program with a separator in it is a path already. The permission gate
    // always asks about those, so by the time one gets here it was approved.
    if program.contains('/') || program.contains('\\') {
        let p = PathBuf::from(program);
        return p.is_file().then_some(p);
    }

    let exts: Vec<String> = if cfg!(windows) {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into())
            .split(';')
            .filter(|e| !e.trim().is_empty())
            .map(|e| e.trim().to_ascii_lowercase())
            .collect()
    } else {
        vec![String::new()]
    };

    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        // The bare name is the whole story on Unix. On Windows it only counts
        // when it already ends in a runnable extension: Node puts a Unix
        // script called plain `npm` beside `npm.cmd`, and starting that one
        // fails with "not a valid Win32 application".
        let lower = program.to_ascii_lowercase();
        let direct = dir.join(program);
        if (!cfg!(windows) || exts.iter().any(|e| lower.ends_with(e.as_str()))) && direct.is_file() {
            return Some(direct);
        }
        for ext in &exts {
            if ext.is_empty() {
                continue;
            }
            let candidate = dir.join(format!("{program}{ext}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// Run a program to completion, or until the deadline.
pub async fn run(
    program: &str,
    args: &[String],
    cwd: &Path,
    timeout: Duration,
) -> Result<Output, String> {
    if !cwd.is_dir() {
        return Err("The working folder for this command does not exist.".into());
    }
    let resolved = resolve_program(program).ok_or_else(|| {
        format!("`{program}` is not installed, or is not on this machine's PATH.")
    })?;

    let mut cmd = Command::new(&resolved);
    cmd.args(args)
        .current_dir(cwd)
        // A command given up on, by the timeout or the stop button, must not
        // go on working on the files behind the person's back.
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    // Colour codes are noise in a tool result, and some tools emit them even
    // when they are not talking to a terminal.
    cmd.env("NO_COLOR", "1");
    cmd.env("CLICOLOR", "0");
    cmd.env("TERM", "dumb");

    #[cfg(windows)]
    {
        // Do not flash a console window for every command. tokio's Command
        // carries `creation_flags` itself on Windows, so the std extension
        // trait is not imported here.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let child = cmd
        .spawn()
        .map_err(|e| format!("Could not start `{program}`: {e}"))?;

    match tokio::time::timeout(timeout, child.wait_with_output()).await {
        Ok(Ok(out)) => Ok(Output {
            code: out.status.code(),
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
            timed_out: false,
        }),
        Ok(Err(e)) => Err(format!("`{program}` failed to run: {e}")),
        Err(_) => Ok(Output {
            code: None,
            stdout: String::new(),
            stderr: format!(
                "`{}` was still running after {} seconds and was stopped.",
                program,
                timeout.as_secs()
            ),
            timed_out: true,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_output_is_left_alone() {
        assert_eq!(cap_middle("hello", 100), "hello");
    }

    #[test]
    fn long_output_keeps_both_ends() {
        let text: String = (0..500).map(|i| format!("line {i}\n")).collect();
        let capped = cap_middle(&text, 200);
        assert!(capped.contains("line 0"), "lost the start");
        assert!(capped.contains("line 499"), "lost the end");
        assert!(capped.contains("left out"), "did not say it cut anything");
        assert!(capped.chars().count() < text.chars().count());
    }

    #[test]
    fn capping_counts_characters_not_bytes() {
        // A byte-based cut would split a multi-byte character and panic.
        let text = "é".repeat(500);
        let capped = cap_middle(&text, 100);
        assert!(capped.starts_with('é'));
    }

    #[test]
    fn finds_a_program_that_is_installed() {
        // Cargo is running this test, so it is certainly on PATH.
        assert!(resolve_program("cargo").is_some());
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn npm_runs_although_a_unix_script_sits_beside_it() {
        if resolve_program("npm").is_none() {
            return; // Node is not on this machine.
        }
        let out = run("npm", &["--version".to_string()], Path::new("."), Duration::from_secs(60))
            .await
            .expect("npm should start");
        assert!(out.ok(), "npm --version failed: {:?}", out);
    }

    #[test]
    fn reports_a_program_that_is_not_there() {
        assert!(resolve_program("definitely-not-a-real-program-xyz").is_none());
    }

    #[tokio::test]
    async fn runs_a_program_and_captures_its_output() {
        let out = run(
            "cargo",
            &["--version".to_string()],
            Path::new("."),
            Duration::from_secs(60),
        )
        .await
        .expect("cargo should run");
        assert!(out.ok(), "cargo --version failed: {:?}", out);
        assert!(out.for_model().contains("cargo"));
    }

    #[tokio::test]
    async fn a_missing_program_is_an_error_not_a_panic() {
        let err = run(
            "definitely-not-a-real-program-xyz",
            &[],
            Path::new("."),
            Duration::from_secs(5),
        )
        .await
        .unwrap_err();
        assert!(err.contains("not installed"));
    }

    #[tokio::test]
    async fn a_missing_folder_is_an_error() {
        let err = run(
            "cargo",
            &["--version".to_string()],
            Path::new("Z:/nowhere/at/all"),
            Duration::from_secs(5),
        )
        .await
        .unwrap_err();
        assert!(err.contains("does not exist"));
    }
}
