//! A map of what a repository contains, small enough to put in a prompt.
//!
//! The problem this solves: a 27B model with a 32768-token window cannot read
//! a repository. Before this, the only way for it to learn that
//! `start_run` exists was to read whole files until it found one, which costs
//! thousands of tokens per guess and usually guesses wrong.
//!
//! The map is one line per file listing what that file defines, with line
//! numbers. The model reads the map, sees where a thing lives, and calls
//! `read_file` on that one place. The map is cheap; the files are not.
//!
//! **Parsed, not matched.** The symbols come from tree-sitter, using the
//! `tags.scm` query that each grammar already ships for exactly this purpose.
//! A regex over source text looks like it works and then quietly reports a
//! function that was inside a comment, or misses one behind a macro, and a
//! map the model cannot trust is worse than no map: it sends it confidently
//! to the wrong file.
//!
//! Decision D6 chose Rust and TypeScript, because they are this repository's
//! own languages, so the app can be tried on itself.

use serde::Serialize;
use std::path::Path;
use streaming_iterator::StreamingIterator;
use tree_sitter::{Parser, Query, QueryCursor};

/// One thing a file defines.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Symbol {
    pub name: String,
    /// Short enough to be worth its tokens: `fn`, `type`, `trait`, `mod`.
    pub kind: &'static str,
    /// 1-based, so it can be handed straight to `read_file`.
    pub line: usize,
}

/// What one file defines, and what it pulls in.
#[derive(Debug, Clone, Serialize)]
pub struct FileMap {
    /// Relative to the project root, with forward slashes.
    pub path: String,
    pub language: &'static str,
    pub symbols: Vec<Symbol>,
    /// Other files in this project that this one imports, as paths in the
    /// map. Packages from outside the project are not listed: they are not
    /// files here, and the model cannot open them.
    pub imports: Vec<String>,
}

/// The whole repository, as far as this build can read it.
#[derive(Debug, Clone, Serialize, Default)]
pub struct CodeMap {
    pub files: Vec<FileMap>,
    /// Files in a language this build cannot parse. Counted, not listed:
    /// the number is worth knowing, the names are not worth the tokens.
    pub unparsed: usize,
    /// How long the build took, so a cache is added when measurement says to
    /// and not before.
    pub build_ms: u128,
}

impl CodeMap {
    pub fn symbol_count(&self) -> usize {
        self.files.iter().map(|f| f.symbols.len()).sum()
    }
}

/// Turn a tags capture name into the short word the map prints.
///
/// The grammars agree on these capture names, which is the reason for using
/// their own query rather than writing one here: upstream keeps it correct as
/// the languages change.
fn kind_for(capture: &str) -> Option<&'static str> {
    match capture {
        "definition.function" => Some("fn"),
        "definition.method" => Some("fn"),
        // Rust reports a struct or enum as a class; TypeScript reports a
        // class. "type" covers both without claiming more than it knows.
        "definition.class" => Some("type"),
        "definition.interface" => Some("trait"),
        "definition.module" => Some("mod"),
        "definition.macro" => Some("macro"),
        _ => None,
    }
}

/// The grammars this build can read.
///
/// TSX is its own grammar, not a flavour of TypeScript: parsing a `.tsx` file
/// with the TypeScript grammar turns the first element into an error node and
/// loses every symbol after it. A test holds that line.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Lang {
    Rust,
    TypeScript,
    Tsx,
}

impl Lang {
    fn name(self) -> &'static str {
        match self {
            Lang::Rust => "rust",
            Lang::TypeScript | Lang::Tsx => "typescript",
        }
    }

    fn language(self) -> tree_sitter::Language {
        match self {
            Lang::Rust => tree_sitter_rust::LANGUAGE.into(),
            Lang::TypeScript => tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(),
            Lang::Tsx => tree_sitter_typescript::LANGUAGE_TSX.into(),
        }
    }

    /// The tags query source for this grammar.
    ///
    /// TypeScript's own `tags.scm` covers **only** what TypeScript adds:
    /// signatures, interfaces, abstract classes, modules. A plain `class` or
    /// `function` is JavaScript syntax, and its patterns live in the
    /// JavaScript grammar's query, which the TypeScript crate does not ship.
    /// Upstream handles that with an `; inherits: javascript` header that the
    /// Rust binding does not act on, so the two are joined here. Found by a
    /// test: on its own, the TypeScript query found an interface and missed
    /// every class, method and function in the same file.
    fn tags(self) -> String {
        match self {
            Lang::Rust => tree_sitter_rust::TAGS_QUERY.to_string(),
            Lang::TypeScript | Lang::Tsx => format!(
                "{}\n{}",
                tree_sitter_javascript::TAGS_QUERY,
                tree_sitter_typescript::TAGS_QUERY
            ),
        }
    }

    /// The compiled query, built once for the life of the process.
    ///
    /// Compiling it per file cost 13 seconds to map this repository. The
    /// query text never changes, so there was never a reason to.
    fn query(self) -> Option<&'static Query> {
        use std::sync::OnceLock;
        static RUST: OnceLock<Option<Query>> = OnceLock::new();
        static TS: OnceLock<Option<Query>> = OnceLock::new();
        static TSX: OnceLock<Option<Query>> = OnceLock::new();

        let slot = match self {
            Lang::Rust => &RUST,
            Lang::TypeScript => &TS,
            Lang::Tsx => &TSX,
        };
        slot.get_or_init(|| Query::new(&self.language(), &self.tags()).ok())
            .as_ref()
    }
}

fn lang_for(path: &Path) -> Option<Lang> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "rs" => Some(Lang::Rust),
        "ts" | "mts" | "cts" | "js" | "mjs" | "cjs" => Some(Lang::TypeScript),
        "tsx" | "jsx" => Some(Lang::Tsx),
        _ => None,
    }
}

/// What one file defines and what it depends on, from a single parse.
pub struct FileRead {
    pub language: &'static str,
    pub symbols: Vec<Symbol>,
    /// Specifiers as written. Resolving needs the whole file list.
    pub imports: Vec<String>,
}

/// Read one file's definitions, for the tests and for anything that only
/// wants the symbols.
#[cfg(test)]
pub fn symbols_in(path: &Path, source: &str) -> Option<(&'static str, Vec<Symbol>)> {
    read_file(path, source).map(|r| (r.language, r.symbols))
}

/// Read one file.
///
/// Returns `None` for a language this build does not know. Returns an empty
/// symbol list for a file it knows and that defines nothing, which is a
/// different thing and the caller should be able to tell them apart.
///
/// One parse serves both the symbols and the imports. Parsing twice was the
/// first version and it doubled the cost of every file for no gain.
pub fn read_file(path: &Path, source: &str) -> Option<FileRead> {
    let lang = lang_for(path)?;
    let query = lang.query()?;

    let mut parser = Parser::new();
    parser.set_language(&lang.language()).ok()?;
    let tree = parser.parse(source, None)?;
    let imports = collect_imports(lang, tree.root_node(), source);

    let names = query.capture_names();

    let mut out: Vec<Symbol> = Vec::new();
    let mut cursor = QueryCursor::new();
    let mut matches = cursor.matches(query, tree.root_node(), source.as_bytes());

    while let Some(m) = matches.next() {
        // A tags match pairs a definition capture with the `@name` capture
        // inside it. Both are needed: the definition says what kind of thing
        // it is, the name says what it is called.
        let mut kind: Option<&'static str> = None;
        let mut name: Option<(String, usize)> = None;

        for c in m.captures() {
            let capture = names[c.index as usize];
            if capture == "name" {
                let text = c.node.utf8_text(source.as_bytes()).ok()?;
                name = Some((text.to_string(), c.node.start_position().row + 1));
            } else if let Some(k) = kind_for(capture) {
                kind = Some(k);
            }
        }

        if let (Some(kind), Some((name, line))) = (kind, name) {
            out.push(Symbol { name, kind, line });
        }
    }

    // Line order, so the map reads the way the file does. Duplicates are
    // real: a trait method and its implementation are two definitions, and
    // the model wants both places.
    out.sort_by_key(|s| (s.line, s.name.clone()));
    out.dedup_by(|a, b| a.line == b.line && a.name == b.name && a.kind == b.kind);

    Some(FileRead {
        language: lang.name(),
        symbols: out,
        imports,
    })
}

/// What was read from one file last time, and how to tell if it has moved on.
#[derive(Clone)]
struct Cached {
    modified: Option<std::time::SystemTime>,
    len: u64,
    language: &'static str,
    symbols: Vec<Symbol>,
    /// Specifiers exactly as written. Resolving them needs the whole file
    /// list, which changes when any file is added or removed, so what is kept
    /// here is the part that only depends on this file.
    raw_imports: Vec<String>,
}

/// Symbols already read, so a rebuild only parses what has changed.
///
/// Measured before this existed: 154 files and 1385 definitions took 321 ms
/// in a release build, which is fine, and about 20 seconds for a repository
/// of ten thousand files, which is not. Walking and asking the filesystem for
/// a size and a timestamp is cheap; parsing is what costs. So the walk always
/// happens and the parsing does not.
///
/// Held in memory rather than in the database: it is derived from files that
/// are right there, a stale row would be worse than no row, and losing it
/// when the app restarts costs one slow build. A `mtime` plus a length is the
/// same test every build tool uses.
#[derive(Default)]
pub struct MapCache {
    files: std::sync::Mutex<std::collections::HashMap<std::path::PathBuf, Cached>>,
}

impl MapCache {
    /// How many files are remembered. Only the tests ask.
    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.files.lock().map(|m| m.len()).unwrap_or(0)
    }
}

/// Pull the module paths a file depends on out of its parsed tree.
///
/// Parsed, not scanned, for the same reason the symbols are: a `use` line in
/// a doc comment or a path inside a string would otherwise become an edge,
/// and an edge is a claim about someone's project.
///
/// For Rust this takes `use` declarations **and** fully-qualified paths like
/// `crate::core::map::build`. Found by a test on this repository: `run.rs`
/// calls into `map.rs` without importing it, so a `use`-only reader reported
/// no dependency between two files that plainly depend on each other.
///
/// Nothing is resolved here. Resolving needs the list of files in the
/// project, which is not complete until the walk is, so it happens in one
/// pass at the end.
fn collect_imports(lang: Lang, root: tree_sitter::Node, source: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let bytes = source.as_bytes();
    let mut cursor = root.walk();

    // An explicit stack rather than recursion: a deeply nested file should
    // not be able to run the thread out of stack.
    let mut stack = vec![root];
    while let Some(node) = stack.pop() {
        let kind = node.kind();
        let mut descend = true;

        match lang {
            Lang::Rust => {
                if kind == "use_declaration" {
                    if let Ok(text) = node.utf8_text(bytes) {
                        let body = text
                            .trim()
                            .trim_start_matches("pub ")
                            .trim_start_matches("use ")
                            .trim_end_matches(';');
                        let path = body
                            .split([' ', '{', '\t', '\n'])
                            .next()
                            .unwrap_or("")
                            .trim_end_matches("::");
                        if !path.is_empty() {
                            out.push(path.to_string());
                        }
                    }
                    descend = false;
                } else if kind == "scoped_identifier" {
                    // The outermost one only: descending would record
                    // `crate::core` and `crate` as well as the full path.
                    if let Ok(text) = node.utf8_text(bytes) {
                        if text.starts_with("crate::") || text.starts_with("self::") {
                            out.push(text.to_string());
                        }
                    }
                    descend = false;
                }
            }
            Lang::TypeScript | Lang::Tsx => {
                if kind == "import_statement" || kind == "export_statement" {
                    for i in 0..node.named_child_count() as u32 {
                        let Some(child) = node.named_child(i) else {
                            continue;
                        };
                        if child.kind() == "string" {
                            if let Ok(text) = child.utf8_text(bytes) {
                                let spec = text.trim_matches(['\'', '"', '`']);
                                if !spec.is_empty() {
                                    out.push(spec.to_string());
                                }
                            }
                        }
                    }
                    descend = false;
                }
            }
        }

        if descend {
            for child in node.children(&mut cursor) {
                stack.push(child);
            }
        }
    }

    out.sort();
    out.dedup();
    out
}

/// Turn the specifiers a file wrote into paths that are really in the map.
///
/// Matching on the tail of the path, rather than reimplementing each
/// language's resolver, is what makes this work for `crate::core::map`,
/// `@/stores/runStore` and `./sibling` with one rule. A specifier that
/// matches nothing is a package from outside the project, and is dropped: a
/// node for `react` would be a dead end in the graph and a line the model
/// cannot open.
fn resolve_imports(files: &mut [FileMap], raw: &[(String, Vec<String>)]) {
    use std::collections::HashMap;

    // Every file, indexed by the tails of its path with the extension taken
    // off, so `src/core/map.rs` is reachable as `core/map` and `map`.
    let mut by_tail: HashMap<String, Vec<&str>> = HashMap::new();
    for f in files.iter() {
        let no_ext = f
            .path
            .rsplit_once('.')
            .map(|(head, _)| head)
            .unwrap_or(&f.path);
        // `core/map/mod.rs` and `stores/index.ts` are both "the module at
        // core/map" and "the module at stores".
        let stems: Vec<&str> = match no_ext.rsplit_once('/') {
            Some((head, "mod")) | Some((head, "index")) => vec![no_ext, head],
            _ => vec![no_ext],
        };
        for stem in stems {
            let parts: Vec<&str> = stem.split('/').collect();
            for start in 0..parts.len() {
                by_tail
                    .entry(parts[start..].join("/"))
                    .or_default()
                    .push(f.path.as_str());
            }
        }
    }

    let resolved: Vec<Vec<String>> = raw
        .iter()
        .map(|(from, specs)| {
            let dir = from.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
            let mut hits: Vec<String> = Vec::new();

            for spec in specs {
                // Longest first. `use crate::core::map::build` names an item
                // inside a module, so `core/map/build` matches nothing and
                // `core/map` is the file. Trying the longest first means a
                // real file called `build.rs` still wins over its parent.
                for key in candidate_keys(spec, dir) {
                    // Only an unambiguous match counts. Two files with the
                    // same tail would make the edge a guess, and a guessed
                    // edge in a graph of someone's code is worse than a
                    // missing one.
                    let Some(candidates) = by_tail.get(&key) else {
                        continue;
                    };
                    let unique: Vec<&&str> =
                        candidates.iter().filter(|p| **p != from.as_str()).collect();
                    if unique.len() == 1 {
                        hits.push(unique[0].to_string());
                        break;
                    }
                }
            }
            hits.sort();
            hits.dedup();
            hits
        })
        .collect();

    for (f, imports) in files.iter_mut().zip(resolved) {
        f.imports = imports;
    }
}

/// The paths a specifier could mean, longest first.
///
/// A Rust `use` names an item, not a file: `crate::core::map::build` has to
/// be tried as `core/map/build` and then as `core/map`. A TypeScript import
/// names the module directly, so the first candidate is usually the answer.
fn candidate_keys(spec: &str, from_dir: &str) -> Vec<String> {
    let full = normalise_specifier(spec, from_dir);
    if full.is_empty() {
        return Vec::new();
    }
    let parts: Vec<&str> = full.split('/').collect();
    // Never shorten to a single segment from a multi-segment path: `core/map`
    // down to `map` would match any file named `map` anywhere in the project.
    let floor = if parts.len() > 2 { 2 } else { 1 };
    (floor..=parts.len())
        .rev()
        .map(|take| parts[..take].join("/"))
        .collect()
}

/// Reduce a specifier to the tail used for matching.
fn normalise_specifier(spec: &str, from_dir: &str) -> String {
    // Rust: `crate::core::map::Symbol` -> `core/map/Symbol`. The trailing
    // item name is handled by the tail index, which also holds `core/map`.
    if spec.contains("::") {
        let parts: Vec<&str> = spec
            .split("::")
            .filter(|p| !matches!(*p, "crate" | "self" | "super" | ""))
            .collect();
        return parts.join("/");
    }

    // TypeScript relative: resolve against the importing file's folder.
    if spec.starts_with("./") || spec.starts_with("../") {
        let mut parts: Vec<&str> = if from_dir.is_empty() {
            Vec::new()
        } else {
            from_dir.split('/').collect()
        };
        for piece in spec.split('/') {
            match piece {
                "." | "" => {}
                ".." => {
                    parts.pop();
                }
                other => parts.push(other),
            }
        }
        return parts.join("/");
    }

    // An alias such as `@/stores/runStore`, or a bare package name. Both are
    // tried as a tail; only the first will match a file in this project.
    spec.trim_start_matches("@/").trim_start_matches('/').to_string()
}

/// Walk a project and read every file this build understands, reusing what
/// has not changed since last time.
///
/// There is no uncached version. A caller that genuinely wants a cold build
/// passes a fresh `MapCache`, which is what the tests do, and that keeps one
/// code path instead of two that could drift apart.
pub fn build(root: &Path, cache: &MapCache) -> CodeMap {
    let started = std::time::Instant::now();
    let mut map = CodeMap::default();
    let mut seen: Vec<std::path::PathBuf> = Vec::new();
    let mut raw: Vec<(String, Vec<String>)> = Vec::new();
    walk(root, root, &mut map, 0, cache, &mut seen, &mut raw);

    // Drop files that have gone, so a deleted file stops being remembered and
    // the cache cannot grow without end.
    //
    // Only under the root just walked. One cache serves every project, and a
    // run with a scratch copy maps the copy, not the project: pruning
    // everything not seen in *this* walk would throw away the project's own
    // entries every time a run edited anything.
    if let Ok(mut held) = cache.files.lock() {
        let alive: std::collections::HashSet<_> = seen.into_iter().collect();
        held.retain(|p, _| alive.contains(p) || !p.starts_with(root));
    }

    map.files.sort_by(|a, b| a.path.cmp(&b.path));
    // One pass at the end, because a specifier can only be matched against
    // the files that are really there, and that list is not complete until
    // the walk is.
    raw.sort_by(|a, b| a.0.cmp(&b.0));
    resolve_imports(&mut map.files, &raw);
    map.build_ms = started.elapsed().as_millis();
    map
}

/// How deep to walk. Deep enough for any real project layout, shallow enough
/// that a symlink loop or a pathological tree cannot hang a run.
const MAX_DEPTH: usize = 12;

/// Past this, a file is generated, minified or vendored, and its symbols are
/// noise rather than a map of the person's own work.
const MAX_FILE_BYTES: u64 = 1_000_000;

fn walk(
    root: &Path,
    dir: &Path,
    map: &mut CodeMap,
    depth: usize,
    cache: &MapCache,
    seen: &mut Vec<std::path::PathBuf>,
    raw: &mut Vec<(String, Vec<String>)>,
) {
    if depth > MAX_DEPTH {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };

        if path.is_dir() {
            // The same skip list the file tools use, so the map and the tools
            // agree on what counts as the project.
            if crate::core::tools::is_skipped(name) || name.starts_with('.') {
                continue;
            }
            walk(root, &path, map, depth + 1, cache, seen, raw);
            continue;
        }

        if lang_for(&path).is_none() {
            map.unparsed += 1;
            continue;
        }

        let meta = entry.metadata().ok();
        let len = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        if len > MAX_FILE_BYTES {
            continue;
        }
        let modified = meta.as_ref().and_then(|m| m.modified().ok());
        seen.push(path.clone());

        let rel = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");

        // Unchanged since last time? Then the parse is already done.
        let hit = cache.files.lock().ok().and_then(|held| {
            held.get(&path)
                .filter(|c| c.len == len && c.modified == modified)
                .cloned()
        });
        if let Some(hit) = hit {
            if !hit.symbols.is_empty() {
                raw.push((rel.clone(), hit.raw_imports));
                map.files.push(FileMap {
                    path: rel,
                    language: hit.language,
                    symbols: hit.symbols,
                    imports: Vec::new(),
                });
            }
            continue;
        }

        let Ok(source) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Some(read) = read_file(&path, &source) else {
            continue;
        };
        let FileRead {
            language,
            symbols,
            imports: specifiers,
        } = read;

        if let Ok(mut held) = cache.files.lock() {
            held.insert(
                path.clone(),
                Cached {
                    modified,
                    len,
                    language,
                    symbols: symbols.clone(),
                    raw_imports: specifiers.clone(),
                },
            );
        }

        // A file with nothing in it is still remembered above, so it is not
        // re-parsed on every build, but it earns no line in the map.
        if symbols.is_empty() {
            continue;
        }

        raw.push((rel.clone(), specifiers));
        map.files.push(FileMap {
            path: rel,
            language,
            symbols,
            imports: Vec::new(),
        });
    }
}

/// Put the map into the prompt.
///
/// `budget_chars` is a ceiling, not a target. Over it, the map keeps every
/// file but stops listing symbols for the ones it cannot afford, and says so.
/// Dropping whole files instead would be worse: the model would conclude the
/// missing ones do not exist, where a file with no symbols listed still tells
/// it where to look.
///
/// Which files keep their symbols when not all can: the ones that share the
/// most words with the question, then the rest in path order (T9.16).
pub fn render(map: &CodeMap, budget_chars: usize, question: &str) -> Option<String> {
    if map.files.is_empty() {
        return None;
    }

    let header = format!(
        "# Code map\n\
         What each file defines, and on which line. Read the map first, then use \
         `read_file` on the one place you need. {} files, {} definitions.\n",
        map.files.len(),
        map.symbol_count()
    );

    // Every file is named whatever happens, so the model is never told that
    // one does not exist. That is the floor, and it has to be paid for before
    // any symbols are: spending the whole budget on the first files and then
    // adding the names afterwards overshoots by the length of the tail, and
    // the assembler then drops the section whole. Measured: a budget of
    // 15124 characters produced 18882.
    let mut full: Vec<String> = Vec::with_capacity(map.files.len());
    let mut bare: Vec<String> = Vec::with_capacity(map.files.len());
    for f in &map.files {
        bare.push(format!("{}\n", f.path));
        let uses = if f.imports.is_empty() {
            String::new()
        } else {
            format!("\n  uses: {}", f.imports.join("  "))
        };
        full.push(format!(
            "{}\n  {}{}\n",
            f.path,
            f.symbols
                .iter()
                .map(|s| format!("{} {}:{}", s.kind, s.name, s.line))
                .collect::<Vec<_>>()
                .join("  "),
            uses
        ));
    }

    const NOTE: &str = "\n%d more files are listed by name only, because the map would not \
         otherwise fit. Use `grep_files` to find a definition in one of them.\n";

    let floor: usize = header.len() + bare.iter().map(String::len) .sum::<usize>() + NOTE.len();
    let mut spend = budget_chars.saturating_sub(floor);

    // Spend what is left upgrading files from a bare name to their symbols.
    let asked = name_words(question);
    let mut order: Vec<usize> = (0..map.files.len()).collect();
    order.sort_by_cached_key(|&i| {
        let f = &map.files[i];
        let mut has = name_words(&f.path);
        has.extend(f.symbols.iter().flat_map(|s| name_words(&s.name)));
        std::cmp::Reverse(asked.intersection(&has).count())
    });
    let mut show_full = vec![false; map.files.len()];
    for i in order {
        let extra = full[i].len() - bare[i].len();
        if extra <= spend {
            spend -= extra;
            show_full[i] = true;
        }
    }

    let trimmed = show_full.iter().filter(|f| !**f).count();
    let mut text = header;
    for i in 0..map.files.len() {
        text.push_str(if show_full[i] { &full[i] } else { &bare[i] });
    }
    if trimmed > 0 {
        text.push_str(&NOTE.replace("%d", &trimmed.to_string()));
    }

    Some(text)
}

/// The words in a question, a path or a name: `readDraftFile` and
/// `read_draft_file` both give read, draft and file. Two-letter words say
/// nothing about where to look.
fn name_words(text: &str) -> std::collections::HashSet<String> {
    let mut spaced = String::with_capacity(text.len() + 8);
    let mut lower = false;
    for c in text.chars() {
        if c.is_uppercase() && lower {
            spaced.push(' ');
        }
        lower = c.is_lowercase();
        spaced.push(if c.is_alphanumeric() { c } else { ' ' });
    }
    spaced.split_whitespace().filter(|w| w.chars().count() > 2).map(str::to_lowercase).collect()
}

/// The code map for a project, for the graph page.
#[tauri::command]
pub async fn get_code_map(
    app: tauri::AppHandle,
    db: tauri::State<'_, crate::db::Database>,
    project_id: String,
) -> Result<CodeMap, String> {
    use tauri::Manager;

    let root: Option<String> = {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT workspace_root FROM projects WHERE id = ?1",
            [&project_id],
            |r| r.get::<_, Option<String>>(0),
        )
        // Not the database's own words. "Query returned no rows" is true and
        // useless on screen.
        .map_err(|_| "That workspace is not there any more.".to_string())?
    };

    let Some(root) = root.filter(|r| !r.trim().is_empty()) else {
        // Not an error. A project with no folder has no code to map, and the
        // page should say so rather than show a failure.
        return Ok(CodeMap::default());
    };
    let root = std::path::PathBuf::from(root);
    if !root.is_dir() {
        return Err("That workspace folder is not there any more.".into());
    }

    // This is an async command, so it runs on Tauri's runtime and not on the
    // window's own thread. A warm build is a stat walk; a cold one on this
    // repository measured 321 ms in a release build.
    Ok(build(&root, &app.state::<MapCache>()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(tag: &str) -> Self {
            let p = std::env::temp_dir().join(format!("anukri-map-{}-{}", tag, uuid::Uuid::new_v4()));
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

    fn names(syms: &[Symbol]) -> Vec<&str> {
        syms.iter().map(|s| s.name.as_str()).collect()
    }

    #[test]
    fn the_file_the_question_names_keeps_its_symbols() {
        let file = |path: &str, symbol: &str| FileMap {
            path: path.into(),
            language: "rust",
            symbols: vec![Symbol { name: symbol.into(), kind: "fn", line: 1 }],
            imports: vec![],
        };
        let map = CodeMap {
            files: (0..40).map(|i| file(&format!("a/file{i}.rs"), "something_long_enough")).chain([file("z/pump_units.rs", "convert_pressure")]).collect(),
            ..Default::default()
        };
        let budget = render(&map, 0, "").unwrap().len() + 60;
        assert!(!render(&map, budget, "").unwrap().contains("convert_pressure"), "the last file loses its symbols");
        let asked = render(&map, budget, "Why does convert pressure give a wrong value?").unwrap();
        assert!(asked.contains("convert_pressure"), "{asked}");
    }

    #[test]
    fn reads_rust_definitions_with_their_lines() {
        let src = "\
struct Thing {
    a: u32,
}

impl Thing {
    fn make() -> Self {
        Thing { a: 1 }
    }
}

fn free_function() {}
";
        let (lang, syms) = symbols_in(Path::new("a.rs"), src).unwrap();
        assert_eq!(lang, "rust");
        assert!(names(&syms).contains(&"Thing"), "{:?}", syms);
        assert!(names(&syms).contains(&"make"), "{:?}", syms);
        assert!(names(&syms).contains(&"free_function"), "{:?}", syms);

        let f = syms.iter().find(|s| s.name == "free_function").unwrap();
        assert_eq!(f.line, 11, "the line must point at the definition");
        assert_eq!(f.kind, "fn");
    }

    #[test]
    fn reads_typescript_definitions() {
        let src = "\
export interface Shape {
  sides: number;
}

export class Box implements Shape {
  sides = 4;
  area(): number {
    return 1;
  }
}

export function build(): Box {
  return new Box();
}
";
        let (lang, syms) = symbols_in(Path::new("a.ts"), src).unwrap();
        assert_eq!(lang, "typescript");
        for want in ["Shape", "Box", "area", "build"] {
            assert!(names(&syms).contains(&want), "missing {}: {:?}", want, syms);
        }
    }

    #[test]
    fn a_tsx_file_is_parsed_as_tsx() {
        // Parsed as plain TypeScript, the element below becomes an error node
        // and every symbol after it is lost. This is the test that catches
        // that, because the symbol count would silently drop to zero.
        let src = "\
export function Panel() {
  return <div className=\"x\">hi</div>;
}

export function Other() {
  return null;
}
";
        let (_, syms) = symbols_in(Path::new("a.tsx"), src).unwrap();
        assert!(names(&syms).contains(&"Panel"), "{:?}", syms);
        assert!(names(&syms).contains(&"Other"), "{:?}", syms);
    }

    #[test]
    fn a_language_it_cannot_read_is_reported_as_such() {
        assert!(symbols_in(Path::new("a.py"), "def x(): pass").is_none());
        assert!(symbols_in(Path::new("README.md"), "# hi").is_none());
    }

    #[test]
    fn a_file_it_can_read_that_defines_nothing_is_not_an_error() {
        let (_, syms) = symbols_in(Path::new("a.rs"), "// just a comment\n").unwrap();
        assert!(syms.is_empty());
    }

    #[test]
    fn a_name_inside_a_comment_or_a_string_is_not_a_definition() {
        // The whole reason for parsing rather than matching.
        let src = "\
// fn ghost_in_a_comment() {}
const S: &str = \"fn ghost_in_a_string() {}\";
fn real() {}
";
        let (_, syms) = symbols_in(Path::new("a.rs"), src).unwrap();
        let found = names(&syms);
        assert!(found.contains(&"real"), "{:?}", syms);
        assert!(!found.contains(&"ghost_in_a_comment"), "{:?}", syms);
        assert!(!found.contains(&"ghost_in_a_string"), "{:?}", syms);
    }

    #[test]
    fn walks_a_project_and_skips_what_the_tools_skip() {
        let dir = TempDir::new("walk");
        let root = dir.path();
        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();

        fs::write(root.join("src/a.rs"), "fn alpha() {}\n").unwrap();
        fs::write(root.join("src/b.ts"), "export function beta() {}\n").unwrap();
        fs::write(root.join("src/notes.md"), "# hi\n").unwrap();
        fs::write(root.join("node_modules/pkg/c.ts"), "export function gamma() {}\n").unwrap();
        fs::write(root.join(".git/d.rs"), "fn delta() {}\n").unwrap();

        let map = build(root, &MapCache::default());
        let paths: Vec<&str> = map.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, vec!["src/a.rs", "src/b.ts"], "{:?}", paths);
        assert_eq!(map.unparsed, 1, "the markdown file should be counted");
    }

    #[test]
    fn the_rendered_map_can_be_acted_on() {
        let dir = TempDir::new("render");
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(dir.path().join("src/a.rs"), "fn alpha() {}\n").unwrap();

        let map = build(dir.path(), &MapCache::default());
        let text = render(&map, 10_000, "").unwrap();
        assert!(text.contains("src/a.rs"));
        assert!(text.contains("fn alpha:1"), "{}", text);
        assert!(text.contains("read_file"), "it should say what to do next");
    }

    #[test]
    fn a_map_that_does_not_fit_keeps_every_file_name() {
        let dir = TempDir::new("budget");
        fs::create_dir_all(dir.path().join("src")).unwrap();
        for i in 0..40 {
            fs::write(
                dir.path().join(format!("src/f{i}.rs")),
                format!("fn a_long_function_name_number_{i}() {{}}\n"),
            )
            .unwrap();
        }

        let map = build(dir.path(), &MapCache::default());
        assert_eq!(map.files.len(), 40);

        let text = render(&map, 600, "").unwrap();
        // Every file is still named, so the model never concludes one is
        // missing; only the symbol lists were dropped.
        for i in 0..40 {
            assert!(text.contains(&format!("src/f{i}.rs")), "lost src/f{i}.rs");
        }
        assert!(text.contains("by name only"), "it should say it was trimmed");
    }

    #[test]
    fn the_rendered_map_never_runs_past_its_budget() {
        // The failure this guards against cost a whole test run: the render
        // overshot, so the assembler found the section too big and dropped it
        // WHOLE. A map that is slightly too short is a trim; a map that is
        // slightly too long is no map at all.
        let dir = TempDir::new("cap");
        fs::create_dir_all(dir.path().join("src")).unwrap();
        for i in 0..120 {
            let body: String = (0..12)
                .map(|j| format!("fn a_function_with_a_long_name_{i}_{j}() {{}}\n"))
                .collect();
            fs::write(dir.path().join(format!("src/file_number_{i}.rs")), body).unwrap();
        }
        let map = build(dir.path(), &MapCache::default());
        assert_eq!(map.files.len(), 120);

        // The floor is every file's name, which cannot be given up. Anything
        // above that must be respected exactly.
        let floor = render(&map, 0, "").unwrap().len();
        for budget in [floor, floor + 500, floor + 5_000, 100_000] {
            let text = render(&map, budget, "").unwrap();
            assert!(
                text.len() <= budget,
                "budget {} produced {} characters",
                budget,
                text.len()
            );
            for i in 0..120 {
                assert!(text.contains(&format!("src/file_number_{i}.rs")), "lost file {i}");
            }
        }
    }

    #[test]
    fn a_map_that_fits_lists_every_files_symbols() {
        // The failure this guards against is the quiet one: the map is in the
        // prompt, the report says so, and every file is a bare name with no
        // definitions, so the model searches the files anyway and the map
        // bought nothing. Caught by running it against this repository.
        let dir = TempDir::new("fits");
        fs::create_dir_all(dir.path().join("src")).unwrap();
        for i in 0..30 {
            fs::write(
                dir.path().join(format!("src/f{i}.rs")),
                format!("fn alpha{i}() {{}}\nfn beta{i}() {{}}\n"),
            )
            .unwrap();
        }

        let map = build(dir.path(), &MapCache::default());
        let text = render(&map, 100_000, "").unwrap();
        assert!(!text.contains("by name only"), "trimmed when it had room");
        for i in 0..30 {
            assert!(text.contains(&format!("fn alpha{i}:1")), "lost alpha{i}");
            assert!(text.contains(&format!("fn beta{i}:2")), "lost beta{i}");
        }
    }

    #[test]
    fn an_empty_project_renders_nothing_rather_than_an_empty_heading() {
        let dir = TempDir::new("empty");
        let map = build(dir.path(), &MapCache::default());
        assert!(render(&map, 1000, "").is_none());
    }

    #[test]
    fn an_import_becomes_an_edge_between_two_real_files() {
        let dir = TempDir::new("imports");
        let root = dir.path();
        fs::create_dir_all(root.join("src/core")).unwrap();
        fs::create_dir_all(root.join("src/stores")).unwrap();

        // Rust, crate-relative.
        fs::write(root.join("src/core/map.rs"), "pub fn build() {}\n").unwrap();
        fs::write(
            root.join("src/core/run.rs"),
            "use crate::core::map::build;\nuse std::fs;\nuse serde::Serialize;\nfn drive() {}\n",
        )
        .unwrap();

        // TypeScript, alias and relative.
        fs::write(
            root.join("src/stores/runStore.ts"),
            "export function useRunStore() {}\n",
        )
        .unwrap();
        fs::write(
            root.join("src/stores/helper.ts"),
            "import { useRunStore } from '@/stores/runStore';\nimport React from 'react';\nexport function helpWith() { return useRunStore; }\n",
        )
        .unwrap();
        fs::write(
            root.join("src/stores/sibling.ts"),
            "import { helpWith } from './helper';\nexport function near() { return helpWith; }\n",
        )
        .unwrap();

        let map = build(root, &MapCache::default());
        let of = |p: &str| {
            map.files
                .iter()
                .find(|f| f.path == p)
                .unwrap_or_else(|| panic!("no {p} in {:?}", map.files.iter().map(|f| &f.path).collect::<Vec<_>>()))
        };

        assert_eq!(of("src/core/run.rs").imports, vec!["src/core/map.rs"]);
        assert_eq!(of("src/stores/helper.ts").imports, vec!["src/stores/runStore.ts"]);
        assert_eq!(of("src/stores/sibling.ts").imports, vec!["src/stores/helper.ts"]);

        // A package from outside the project is not a file here, so it is not
        // an edge. `std`, `serde` and `react` must all be absent.
        for f in &map.files {
            for i in &f.imports {
                assert!(
                    map.files.iter().any(|g| &g.path == i),
                    "{} points at {}, which is not in the map",
                    f.path,
                    i
                );
            }
        }
        assert!(of("src/core/map.rs").imports.is_empty());
    }

    #[test]
    fn an_import_that_could_mean_two_files_is_not_guessed() {
        // A wrong edge in a graph of someone's own code is worse than a
        // missing one: it is a claim about their project that is false.
        let dir = TempDir::new("ambiguous");
        let root = dir.path();
        fs::create_dir_all(root.join("a")).unwrap();
        fs::create_dir_all(root.join("b")).unwrap();
        fs::write(root.join("a/thing.ts"), "export function one() {}\n").unwrap();
        fs::write(root.join("b/thing.ts"), "export function two() {}\n").unwrap();
        fs::write(
            root.join("user.ts"),
            "import { one } from 'thing';\nexport function uses() {}\n",
        )
        .unwrap();

        let map = build(root, &MapCache::default());
        let user = map.files.iter().find(|f| f.path == "user.ts").unwrap();
        assert!(user.imports.is_empty(), "guessed: {:?}", user.imports);
    }

    #[test]
    fn a_module_folder_is_found_by_its_folder_name() {
        let dir = TempDir::new("modfolder");
        let root = dir.path();
        fs::create_dir_all(root.join("core/tools")).unwrap();
        fs::write(root.join("core/tools/mod.rs"), "pub fn execute() {}\n").unwrap();
        fs::write(
            root.join("core/run.rs"),
            "use crate::core::tools::execute;\nfn go() {}\n",
        )
        .unwrap();

        let map = build(root, &MapCache::default());
        let run = map.files.iter().find(|f| f.path == "core/run.rs").unwrap();
        assert_eq!(run.imports, vec!["core/tools/mod.rs"]);
    }

    #[test]
    fn the_cache_notices_an_edit_a_new_file_and_a_deletion() {
        // The dangerous failure is a cache that keeps serving yesterday's
        // symbols, which would send the model to a line that has moved.
        let dir = TempDir::new("cache");
        let root = dir.path();
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(root.join("src/a.rs"), "fn alpha() {}\n").unwrap();
        fs::write(root.join("src/b.rs"), "fn beta() {}\n").unwrap();

        let cache = MapCache::default();
        let first = build(root, &cache);
        assert_eq!(first.files.len(), 2);
        assert_eq!(cache.len(), 2);

        // Nothing changed: same answer.
        let again = build(root, &cache);
        assert_eq!(again.symbol_count(), first.symbol_count());
        assert_eq!(
            again.files[0].symbols[0].name, "alpha",
            "the map changed when nothing did"
        );

        // An edit must be picked up, even though the path is the same.
        // Sleeping first, because a filesystem timestamp is not infinitely
        // fine-grained and two writes in the same millisecond would look
        // identical.
        std::thread::sleep(std::time::Duration::from_millis(1100));
        fs::write(root.join("src/a.rs"), "fn renamed_alpha() {}\n").unwrap();
        let after_edit = build(root, &cache);
        let a = after_edit.files.iter().find(|f| f.path == "src/a.rs").unwrap();
        assert_eq!(names(&a.symbols), vec!["renamed_alpha"], "stale cache");

        // A new file must appear.
        fs::write(root.join("src/c.rs"), "fn gamma() {}\n").unwrap();
        let after_add = build(root, &cache);
        assert_eq!(after_add.files.len(), 3, "{:?}", after_add.files);

        // A deleted file must go, and stop being remembered.
        fs::remove_file(root.join("src/b.rs")).unwrap();
        let after_delete = build(root, &cache);
        assert_eq!(after_delete.files.len(), 2);
        assert!(
            !after_delete.files.iter().any(|f| f.path == "src/b.rs"),
            "a deleted file is still in the map"
        );
        assert_eq!(cache.len(), 2, "the cache kept a file that is gone");
    }

    #[test]
    fn mapping_a_scratch_copy_does_not_forget_the_project() {
        // One cache serves every project, and a run that can edit maps its
        // worktree rather than the project. Pruning everything not seen in
        // that walk would evict the project's own entries every single time.
        let project = TempDir::new("proj");
        let scratch = TempDir::new("scratch");
        fs::write(project.path().join("a.rs"), "fn in_the_project() {}\n").unwrap();
        fs::write(scratch.path().join("a.rs"), "fn in_the_copy() {}\n").unwrap();

        let cache = MapCache::default();
        build(project.path(), &cache);
        assert_eq!(cache.len(), 1);

        build(scratch.path(), &cache);
        assert_eq!(cache.len(), 2, "the project's entry was thrown away");

        // And the project still maps from cache, unchanged.
        let again = build(project.path(), &cache);
        assert_eq!(names(&again.files[0].symbols), vec!["in_the_project"]);
    }

    #[test]
    fn the_cache_saves_the_parsing_not_just_the_walking() {
        // Proof that the second build does less work, not merely that it
        // returns the same answer. A file that defines nothing is cached too,
        // so it is not re-parsed every time either.
        let dir = TempDir::new("cache-work");
        fs::create_dir_all(dir.path().join("src")).unwrap();
        for i in 0..60 {
            fs::write(
                dir.path().join(format!("src/f{i}.rs")),
                format!("fn f{i}() {{}}\nstruct S{i};\n"),
            )
            .unwrap();
        }
        fs::write(dir.path().join("src/empty.rs"), "// nothing here\n").unwrap();

        let cache = MapCache::default();
        let cold = build(dir.path(), &cache);
        let warm = build(dir.path(), &cache);

        assert_eq!(cold.symbol_count(), warm.symbol_count());
        assert_eq!(cache.len(), 61, "the empty file should be remembered too");
        assert!(
            warm.build_ms <= cold.build_ms,
            "the warm build was slower: cold {} ms, warm {} ms",
            cold.build_ms,
            warm.build_ms
        );
    }

    /// Dogfooding, as decision D6 asked: the map is built from this very
    /// repository. It is also the measurement that decides whether a cache is
    /// needed, and it prints the time so that decision stays evidence-based.
    #[test]
    fn maps_this_repository_and_reports_how_long_it_took() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .to_path_buf();
        if !root.join("src-tauri").is_dir() {
            return; // not running from the repo; nothing to measure
        }

        let map = build(&root, &MapCache::default());
        let edges: usize = map.files.iter().map(|f| f.imports.len()).sum();
        println!(
            "code map of this repository: {} files, {} definitions, {} edges, {} ms",
            map.files.len(),
            map.symbol_count(),
            edges,
            map.build_ms
        );

        assert!(map.files.len() > 50, "only found {} files", map.files.len());
        assert!(map.symbol_count() > 500, "only {} definitions", map.symbol_count());

        // The map must know where this very function lives.
        let me = map
            .files
            .iter()
            .find(|f| f.path.ends_with("core/map.rs"))
            .expect("the map did not find itself");
        assert!(
            me.symbols.iter().any(|s| s.name == "build"),
            "map.rs symbols: {:?}",
            me.symbols
        );

        // And the edges have to be real on a real repository, not only on the
        // handful of files a test writes. `run.rs` uses this module.
        assert!(edges > 100, "only {} edges across the repository", edges);
        let run = map
            .files
            .iter()
            .find(|f| f.path.ends_with("core/run.rs"))
            .expect("no core/run.rs");
        assert!(
            run.imports.iter().any(|i| i.ends_with("core/map.rs")),
            "run.rs should import map.rs; it has {:?}",
            run.imports
        );

        // Every edge must point at a file that is in the map, or the graph
        // page would draw an arrow to nothing.
        let known: std::collections::HashSet<&str> =
            map.files.iter().map(|f| f.path.as_str()).collect();
        for f in &map.files {
            for i in &f.imports {
                assert!(known.contains(i.as_str()), "{} -> {} is not a file", f.path, i);
            }
        }
    }
}
