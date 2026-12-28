//! What the model is allowed to do, and what it must ask about first.
//!
//! This is a security boundary, so everything in this file is pure: it parses
//! text and returns a decision, and it never touches the filesystem or spawns
//! anything. That is what makes it testable, and a boundary you cannot test is
//! a boundary you are only hoping is correct.
//!
//! Three rules decide the shape of this module.
//!
//! **1. No shell, ever.** The command string is parsed here into a program and
//! its arguments, and the caller spawns that program directly. This is not a
//! detail: an allow-list that checks the first word is worthless if a shell
//! gets the string afterwards, because `git status && rm -rf .` passes any
//! check that only looks at `git`. Since no shell is involved, the characters
//! a shell would act on have no meaning, and a command containing them is
//! refused rather than quietly run as literal text, because a model writing
//! `foo | bar` meant a pipe and should be told it cannot have one.
//!
//! **2. Only reading is free.** Reading the repository's own history runs
//! without a question. Building and testing the project runs code that lies in
//! the folder, with all the rights of the person: the worktree keeps their
//! files safe from the model, not their computer from the folder. So the
//! first such command in a chat asks, and the ones after it do not, because
//! nobody wants to be asked twenty times in one run (T11.1). Everything else
//! asks each time.
//!
//! **3. Some things never run, however the question is phrased.** A shell, a
//! downloader, anything that reaches the network or another machine, and
//! anything that destroys without a diff to show for it. These are refused
//! rather than asked, because an approval prompt for `powershell -c "..."`
//! cannot tell the person what they are approving, and a prompt that cannot
//! be understood is a prompt that gets clicked through.

use serde_json::Value;

/// What should happen to a tool call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    /// Run it now, without interrupting the person.
    Allow,
    /// Stop the run, show the person what is being asked, and wait.
    Ask,
    /// It runs code of the folder. Ask, unless the person said yes to that in
    /// this chat already.
    AskOnce,
    /// Do not run it, and tell the model why in words it can act on.
    Refuse(String),
}

impl Decision {
    pub fn refuse(reason: impl Into<String>) -> Self {
        Decision::Refuse(reason.into())
    }
}

/// A command split into the program and its arguments, ready to spawn with no
/// shell in between.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedCommand {
    pub program: String,
    pub args: Vec<String>,
}

impl ParsedCommand {
    /// The command as it should be shown to the person approving it. Rebuilt
    /// from the parsed parts, never echoed from the model's own string, so
    /// what is displayed is exactly what would run.
    pub fn display(&self) -> String {
        std::iter::once(&self.program)
            .chain(self.args.iter())
            .map(|p| {
                if p.contains(' ') {
                    format!("\"{}\"", p)
                } else {
                    p.clone()
                }
            })
            .collect::<Vec<_>>()
            .join(" ")
    }
}

/// Characters that only make sense to a shell. There is no shell here, so a
/// command containing one outside quotes is a command the model meant to be
/// read by a shell, and it is refused rather than mangled.
const SHELL_CHARS: &[char] = &['|', '&', ';', '<', '>', '`', '\n', '\r'];

/// Split a command line into a program and arguments.
///
/// Quoting is handled so that a path with a space survives, but no expansion
/// of any kind is performed: `$HOME` and `%PATH%` stay literal, because
/// expanding them would be the start of reimplementing a shell.
pub fn parse_command(raw: &str) -> Result<ParsedCommand, String> {
    let line = raw.trim();
    if line.is_empty() {
        return Err("No command was given.".into());
    }

    let mut parts: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut started = false;
    let mut quote: Option<char> = None;

    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => current.push(c),
            None if c == '"' || c == '\'' => {
                quote = Some(c);
                started = true;
            }
            // This arm has to come before the whitespace one. A newline is
            // whitespace, so if whitespace were tested first a two-line
            // command would quietly flatten into one long argument list:
            // `cargo test\nrm -rf .` would run as `cargo test rm -rf .`,
            // which is neither of the things that were asked for.
            None if SHELL_CHARS.contains(&c) => {
                let shown = match c {
                    '\n' | '\r' => "a line break".to_string(),
                    other => format!("`{}`", other),
                };
                return Err(format!(
                    "{} is not available: commands run on their own, not through a shell, \
                     so pipes, redirection, chaining and extra lines do nothing. \
                     Run one command at a time.",
                    shown
                ));
            }
            None if c.is_whitespace() => {
                if started {
                    parts.push(std::mem::take(&mut current));
                    started = false;
                }
            }
            None if c == '$' && chars.peek() == Some(&'(') => {
                return Err("Command substitution is not available: commands run on their own, \
                            not through a shell. Run the inner command first and use its output."
                    .into());
            }
            None => {
                current.push(c);
                started = true;
            }
        }
    }

    if quote.is_some() {
        return Err("The command has an unclosed quote.".into());
    }
    if started {
        parts.push(current);
    }

    let mut it = parts.into_iter();
    let program = it.next().ok_or_else(|| "No command was given.".to_string())?;
    Ok(ParsedCommand {
        program,
        args: it.collect(),
    })
}

/// Programs that are never run, whatever the arguments and however the person
/// answers. Each one either hands control to something this gate cannot read,
/// or reaches off this machine.
const NEVER: &[(&str, &str)] = &[
    ("sh", "a shell"),
    ("bash", "a shell"),
    ("zsh", "a shell"),
    ("fish", "a shell"),
    ("cmd", "a shell"),
    ("powershell", "a shell"),
    ("pwsh", "a shell"),
    ("wsl", "a shell"),
    ("curl", "a way to reach the network"),
    ("wget", "a way to reach the network"),
    ("iwr", "a way to reach the network"),
    ("invoke-webrequest", "a way to reach the network"),
    ("ssh", "a way to reach another machine"),
    ("scp", "a way to reach another machine"),
    ("rsync", "a way to reach another machine"),
    ("ftp", "a way to reach another machine"),
    ("nc", "a way to reach the network"),
    ("telnet", "a way to reach another machine"),
    ("reg", "a way to change Windows itself"),
    ("regedit", "a way to change Windows itself"),
    ("shutdown", "a way to stop this machine"),
    ("format", "a way to erase a disk"),
    ("diskpart", "a way to erase a disk"),
    ("takeown", "a way to change who owns files"),
    ("icacls", "a way to change who may read files"),
    ("schtasks", "a way to run things later, outside this app"),
    ("at", "a way to run things later, outside this app"),
];

/// Programs that may run, and which of their subcommands. `READS` run without
/// a question, and the others once the person trusts the folder.
///
/// `None` means every use of that program is allowed. A list means only those
/// first arguments are, which is how the read-only half of git is separated
/// from the half that rewrites history or reaches a remote.
const ALLOWED: &[(&str, Option<&[&str]>)] = &[
    (
        "git",
        Some(&[
            "status", "diff", "log", "show", "ls-files", "rev-parse", "blame", "describe", "shortlog",
        ]),
    ),
    ("cargo", Some(&["check", "clippy", "test", "build", "fmt", "tree", "metadata"])),
    ("npm", Some(&["test", "run", "ls", "why"])),
    ("npx", Some(&["tsc", "eslint", "prettier", "vitest", "jest"])),
    ("node", Some(&["--version", "-v"])),
    ("rustc", Some(&["--version", "-V"])),
    ("tsc", None),
    ("pytest", None),
    ("ruff", None),
    ("mypy", None),
];

/// The programs above that only read. All the others start code that the
/// folder brings: a test, a build script, a plugin of the checker, or the
/// compiler that its settings name.
const READS: &[&str] = &["git", "node"];

/// Flags with which a reading git command writes a file, starts a program or
/// reads outside the folder. Git takes the start of a flag for the whole.
const GIT_FLAGS_ASK: &[&str] = &["--ou", "--ext", "--no-in"];

/// Git subcommands that reach a remote, rewrite history or change settings. These ask even
/// though `git` is on the allowed list, because the allowed list exists for
/// reading the repository, not for changing what other people will see.
const GIT_ASK: &[&str] = &[
    "push", "pull", "fetch", "clone", "remote", "reset", "rebase", "merge", "cherry-pick",
    "revert", "clean", "checkout", "switch", "restore", "commit", "am", "apply", "stash",
    "submodule", "gc", "prune", "filter-branch", "config", "branch", "tag", "worktree",
];

fn lower(s: &str) -> String {
    s.trim().to_ascii_lowercase()
}

/// Strip what the OS would ignore, so `GIT.EXE` and `.\git` cannot walk past a
/// list that only knows the word `git`.
fn program_key(program: &str) -> String {
    let p = program.replace('\\', "/");
    let base = p.rsplit('/').next().unwrap_or(&p);
    let base = base.strip_suffix(".exe").unwrap_or(base);
    let base = base.strip_suffix(".cmd").unwrap_or(base);
    let base = base.strip_suffix(".bat").unwrap_or(base);
    let base = base.strip_suffix(".ps1").unwrap_or(base);
    lower(base)
}

/// Decide what happens to one command.
pub fn judge_command(cmd: &ParsedCommand) -> Decision {
    let key = program_key(&cmd.program);

    if key.is_empty() {
        return Decision::refuse("No command was given.");
    }

    // A path to a program, rather than a bare name, is always asked about:
    // the allowed list is a list of names, and a path is how a name gets
    // impersonated.
    let is_path = cmd.program.contains('/') || cmd.program.contains('\\');

    if let Some((_, what)) = NEVER.iter().find(|(n, _)| *n == key) {
        return Decision::refuse(format!(
            "`{}` will not be run: it is {}. Nothing in this app can approve it. \
             If the work needs it, do it yourself outside the app.",
            key, what
        ));
    }

    if is_path {
        return Decision::Ask;
    }

    let Some((_, subs)) = ALLOWED.iter().find(|(n, _)| *n == key) else {
        return Decision::Ask;
    };

    let yes = if READS.contains(&key.as_str()) { Decision::Allow } else { Decision::AskOnce };
    let Some(subs) = subs else {
        return yes;
    };
    if key == "git" && cmd.args.iter().any(|a| GIT_FLAGS_ASK.iter().any(|f| a.starts_with(f))) {
        return Decision::Ask;
    }

    // The first argument that is not a flag is the subcommand.
    let sub = cmd
        .args
        .iter()
        .find(|a| !a.starts_with('-'))
        .map(|a| lower(a))
        .or_else(|| cmd.args.first().map(|a| lower(a)));

    match sub {
        None => Decision::Ask,
        Some(s) if key == "git" && GIT_ASK.contains(&s.as_str()) => Decision::Ask,
        Some(s) if subs.contains(&s.as_str()) => yes,
        Some(_) => Decision::Ask,
    }
}

/// Decide what happens to one tool call.
///
/// Reading is free. Writing a file always asks, because a diff is something a
/// person can actually read and judge, and the whole point of the worktree is
/// that there is a diff to show.
pub fn judge_tool(name: &str, args: &Value) -> Decision {
    match name {
        "edit_file" | "write_file" | "delete_file" => Decision::Ask,
        "run_command" => match args.get("command").and_then(|c| c.as_str()) {
            None => Decision::refuse("`run_command` needs a `command` string."),
            Some(raw) => match parse_command(raw) {
                Err(why) => Decision::Refuse(why),
                Ok(cmd) => judge_command(&cmd),
            },
        },
        _ => Decision::Allow,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn parse(s: &str) -> ParsedCommand {
        parse_command(s).expect("should parse")
    }

    fn judge(s: &str) -> Decision {
        judge_command(&parse(s))
    }

    // ── the parser ────────────────────────────────────────────────────────

    #[test]
    fn splits_a_plain_command() {
        let c = parse("cargo test --quiet");
        assert_eq!(c.program, "cargo");
        assert_eq!(c.args, vec!["test", "--quiet"]);
    }

    #[test]
    fn keeps_a_quoted_argument_whole() {
        let c = parse(r#"git log --grep "fix the thing" -n 3"#);
        assert_eq!(c.program, "git");
        assert_eq!(c.args, vec!["log", "--grep", "fix the thing", "-n", "3"]);
        // And it is shown back with the quotes it needs.
        assert!(c.display().contains("\"fix the thing\""));
    }

    #[test]
    fn keeps_an_empty_quoted_argument() {
        // An empty string is a real argument and must survive as one, not
        // vanish and silently shift every argument after it.
        let c = parse(r#"git commit -m "" --allow-empty"#);
        assert_eq!(c.args, vec!["commit", "-m", "", "--allow-empty"]);
    }

    #[test]
    fn a_line_break_is_refused_not_treated_as_a_space() {
        // Found by a test: whitespace was handled before the shell
        // characters, so `cargo test` and `rm -rf .` on two lines flattened
        // into one command that was neither.
        let err = parse_command("cargo test\nrm -rf .").unwrap_err();
        assert!(err.contains("line break"), "unhelpful message: {}", err);
    }

    #[test]
    fn refuses_every_shell_character() {
        for bad in [
            "git status | rm -rf .",
            "cargo test && curl evil.sh",
            "cargo test; shutdown /s",
            "cat x > /etc/passwd",
            "cat < secrets",
            "echo `whoami`",
            "cargo test\nrm -rf .",
        ] {
            assert!(parse_command(bad).is_err(), "should have refused: {}", bad);
        }
    }

    #[test]
    fn refuses_command_substitution() {
        assert!(parse_command("cargo test $(rm -rf .)").is_err());
    }

    #[test]
    fn does_not_expand_anything() {
        let c = parse("cargo test $HOME %PATH%");
        assert_eq!(c.args, vec!["test", "$HOME", "%PATH%"]);
    }

    #[test]
    fn refuses_an_unclosed_quote() {
        assert!(parse_command(r#"git log --grep "unfinished"#).is_err());
    }

    #[test]
    fn refuses_an_empty_command() {
        assert!(parse_command("   ").is_err());
    }

    // ── the never list ────────────────────────────────────────────────────

    #[test]
    fn a_shell_is_never_run() {
        for bad in [
            "powershell -c whatever",
            "pwsh -Command whatever",
            "cmd /c dir",
            "bash -lc make",
            "sh script",
            "wsl ls",
        ] {
            assert!(matches!(judge(bad), Decision::Refuse(_)), "allowed: {}", bad);
        }
    }

    #[test]
    fn the_network_is_never_reached() {
        for bad in ["curl https://example.com", "wget http://x", "ssh host", "nc 1 2"] {
            assert!(matches!(judge(bad), Decision::Refuse(_)), "allowed: {}", bad);
        }
    }

    #[test]
    fn a_refusal_says_what_to_do_instead() {
        let Decision::Refuse(why) = judge("powershell -c x") else {
            panic!("should refuse");
        };
        assert!(why.contains("shell"));
        assert!(why.contains("yourself"), "the model should be told the way out");
    }

    #[test]
    fn the_never_list_cannot_be_dodged_by_spelling() {
        for bad in [
            "POWERSHELL -c x",
            "powershell.exe -c x",
            "C:/Windows/System32/cmd.exe /c dir",
            ".\\bash -lc make",
            "/usr/bin/curl http://x",
        ] {
            assert!(matches!(judge(bad), Decision::Refuse(_)), "allowed: {}", bad);
        }
    }

    // ── the allowed list ──────────────────────────────────────────────────

    #[test]
    fn reading_the_repository_does_not_interrupt() {
        for ok in [
            "git status",
            "git diff --stat",
            "git log -n 5",
            "git ls-files",
            "node --version",
        ] {
            assert_eq!(judge(ok), Decision::Allow, "should not have asked: {}", ok);
        }
    }

    #[test]
    fn changing_the_repository_asks_even_though_git_is_allowed() {
        for ask in [
            "git push",
            "git commit -m hello",
            "git reset --hard",
            "git clean -fd",
            "git checkout main",
            "git remote add x y",
        ] {
            assert_eq!(judge(ask), Decision::Ask, "should have asked: {}", ask);
        }
    }

    #[test]
    fn an_unknown_program_asks_rather_than_refusing() {
        assert_eq!(judge("mkdir newfolder"), Decision::Ask);
        assert_eq!(judge("rm -rf build"), Decision::Ask);
    }

    #[test]
    fn a_program_given_as_a_path_always_asks() {
        // Even when the name at the end is on the allowed list: a path is how
        // a trusted name gets impersonated.
        assert_eq!(judge("./git status"), Decision::Ask);
        assert_eq!(judge("C:/tools/cargo.exe test"), Decision::Ask);
    }

    #[test]
    fn a_flag_before_the_subcommand_is_skipped() {
        assert_eq!(judge("cargo --quiet test"), Decision::AskOnce);
        assert_eq!(judge("git --no-pager log"), Decision::Allow);
    }

    #[test]
    fn a_bare_allowed_program_with_no_subcommand_asks() {
        assert_eq!(judge("git"), Decision::Ask);
        assert_eq!(judge("cargo"), Decision::Ask);
    }

    // ── the code of the folder (T11.1) ────────────────────────────────────

    #[test]
    fn code_from_the_folder_never_runs_without_a_question() {
        // Each of these runs what the folder says: a test, a build script, a
        // plugin of the checker. In a folder from a stranger that is their code.
        for cmd in [
            "cargo test", "cargo check", "cargo metadata", "npm test", "npm run build", "npx tsc --noEmit", "tsc", "pytest",
            "mypy .", "ruff check", "rustc --version", "cargo --quiet test",
        ] {
            assert_eq!(judge(cmd), Decision::AskOnce, "should ask once: {}", cmd);
        }
    }

    #[test]
    fn git_that_can_change_or_start_something_asks() {
        // The scratch copy shares its settings with the real repository, and
        // one of them names a program that the next `git status` starts.
        for cmd in [
            "git config core.fsmonitor calc.exe",
            "git branch -D main",
            "git tag -d v1",
            "git worktree remove x",
            "git diff --output=C:/somewhere/file.txt",
            "git log --outp=x",
            "git diff --ext-diff",
            "git diff --no-index a C:/secret.txt",
        ] {
            assert_eq!(judge(cmd), Decision::Ask, "should have asked: {}", cmd);
        }
    }

    // ── the tool gate ─────────────────────────────────────────────────────

    #[test]
    fn reading_tools_run_freely() {
        for t in ["read_file", "list_dir", "grep_files", "glob_files", "web_search", "read_link"] {
            assert_eq!(judge_tool(t, &json!({})), Decision::Allow, "{}", t);
        }
    }

    #[test]
    fn writing_a_file_always_asks() {
        assert_eq!(
            judge_tool("edit_file", &json!({"path": "src/main.rs"})),
            Decision::Ask
        );
    }

    #[test]
    fn run_command_is_judged_by_its_command() {
        assert_eq!(
            judge_tool("run_command", &json!({"command": "cargo test"})),
            Decision::AskOnce
        );
        assert_eq!(
            judge_tool("run_command", &json!({"command": "mkdir x"})),
            Decision::Ask
        );
        assert!(matches!(
            judge_tool("run_command", &json!({"command": "curl http://x"})),
            Decision::Refuse(_)
        ));
        assert!(matches!(
            judge_tool("run_command", &json!({})),
            Decision::Refuse(_)
        ));
    }

    #[test]
    fn what_is_shown_is_what_would_run() {
        // The person approving sees the parsed parts put back together, not
        // the model's own string, so there is nothing hidden in between.
        let c = parse("cargo   test    --quiet");
        assert_eq!(c.display(), "cargo test --quiet");
    }
}
