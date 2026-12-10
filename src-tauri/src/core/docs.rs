//! Reading documents and finding the parts that answer a question.
//!
//! Release R1. The team this ships to works from long confidential documents,
//! 50 pages and more. A 32768-token window holds roughly 30 pages of prose in
//! total, with nothing else in it, so a long document can never be sent whole.
//! Instead it is cut into pieces once, each piece is turned into a vector by an
//! embedding model, and before each answer the pieces closest to the question
//! go into the prompt, each labelled with its file and page so the answer can
//! say where it came from.
//!
//! Search is brute-force cosine similarity over the vectors in SQLite. One
//! project holds thousands of pieces at most, which scans in milliseconds, so
//! a vector index would be complexity with nothing to show for it.
//! ponytail: brute-force scan, add an index (sqlite-vec) if one owner passes
//! about 100k chunks.

use crate::db::Database;
use rusqlite::params;
use serde::Serialize;
use std::io::{Cursor, Read};

/// One page of extracted text. `number` is 1-based for a PDF page or a
/// spreadsheet sheet, and 0 for formats that have no pages.
#[derive(Debug, Clone, PartialEq)]
pub struct Page {
    pub number: usize,
    pub text: String,
}

/// File types this module can read. Anything else is refused by name.
pub const EXTENSIONS: &[&str] = &[
    "pdf", "docx", "xlsx", "xls", "xlsm", "ods", "txt", "md", "markdown", "csv", "json", "log",
    "html", "htm", "css", "xml", "yaml", "yml", "toml", "rs", "ts", "tsx", "js", "jsx", "py",
];

fn ext_of(name: &str) -> String {
    name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default()
}

/// Turn a file into text, page by page.
pub fn extract(name: &str, bytes: &[u8]) -> Result<Vec<Page>, String> {
    let pages = match ext_of(name).as_str() {
        "pdf" => pdf(bytes)?,
        "docx" => docx(bytes)?,
        "xlsx" | "xls" | "xlsm" | "ods" => sheets(bytes)?,
        e if EXTENSIONS.contains(&e) => vec![Page {
            number: 0,
            text: String::from_utf8_lossy(bytes).into_owned(),
        }],
        e => {
            return Err(format!(
                "\"{}\" is a .{} file, which cannot be read yet. Readable: PDF, Word (.docx), \
                 Excel, and plain text files.",
                name, e
            ))
        }
    };
    let pages: Vec<Page> = pages
        .into_iter()
        .map(|p| Page { number: p.number, text: tidy(&p.text) })
        .filter(|p| !p.text.is_empty())
        .collect();
    if pages.is_empty() {
        return Err(if ext_of(name) == "pdf" {
            format!(
                "\"{}\" has no text layer. It is probably a scanned PDF, and scanned PDFs \
                 cannot be read yet.",
                name
            )
        } else {
            format!("\"{}\" has no text in it.", name)
        });
    }
    Ok(pages)
}

/// Collapse runs of blank lines and trailing spaces, which PDF extraction
/// produces in bulk and which cost tokens for nothing.
fn tidy(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut blank = 0;
    for line in text.lines().map(str::trim_end) {
        if line.trim().is_empty() {
            blank += 1;
            if blank > 1 {
                continue;
            }
        } else {
            blank = 0;
        }
        out.push_str(line);
        out.push('\n');
    }
    out.trim().to_string()
}

const PDF_UNREADABLE: &str =
    "This PDF could not be read. It may be damaged, locked with a password, or not really a PDF.";

fn pdf(bytes: &[u8]) -> Result<Vec<Page>, String> {
    // The PDF parser can panic on malformed files. A bad upload must come back
    // as an error the user can read, never take the app down.
    let pages = std::panic::catch_unwind(|| pdf_extract::extract_text_from_mem_by_pages(bytes))
        .map_err(|_| PDF_UNREADABLE.to_string())?
        .map_err(|e| {
            // The parser's own words mean nothing to the user; keep them for a bug report.
            eprintln!("pdf-extract: {}", e);
            PDF_UNREADABLE.to_string()
        })?;
    Ok(pages
        .into_iter()
        .enumerate()
        .map(|(i, text)| Page { number: i + 1, text })
        .collect())
}

/// Word: the text of `word/document.xml`, one line per paragraph. Headings
/// keep a Markdown `#` so the structure survives into the chunks. Word has no
/// stored pages, so the whole document is page 0.
fn docx(bytes: &[u8]) -> Result<Vec<Page>, String> {
    use quick_xml::events::Event;

    let mut zip = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|_| "This Word file could not be opened. Only .docx is supported, not .doc.".to_string())?;
    let mut xml = String::new();
    zip.by_name("word/document.xml")
        .map_err(|_| "This Word file has no document body.".to_string())?
        .read_to_string(&mut xml)
        .map_err(|e| format!("This Word file could not be read: {}", e))?;

    let mut reader = quick_xml::Reader::from_str(&xml);
    let mut out = String::new();
    let mut para = String::new();
    let mut heading: Option<usize> = None;
    let mut in_text = false;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                "t" => in_text = true,
                "tab" => para.push('\t'),
                "br" | "cr" => para.push('\n'),
                "pStyle" => {
                    // Heading1 .. Heading9, in any locale's style id.
                    for a in e.attributes().flatten() {
                        if a.key.local_name().as_ref() == "val" {
                            let v = a.value.to_ascii_lowercase();
                            if let Some(n) = v.strip_prefix("heading").and_then(|n| n.parse::<usize>().ok()) {
                                heading = Some(n.clamp(1, 6));
                            } else if v == "title" {
                                heading = Some(1);
                            }
                        }
                    }
                }
                _ => {}
            },
            Ok(Event::Text(t)) if in_text => para.push_str(&t.xml10_content()),
            Ok(Event::GeneralRef(r)) if in_text => {
                if let Ok(Some(c)) = r.resolve_char_ref() {
                    para.push(c);
                } else {
                    para.push_str(match r.as_ref() {
                        "amp" => "&",
                        "lt" => "<",
                        "gt" => ">",
                        "quot" => "\"",
                        "apos" => "'",
                        _ => "",
                    });
                }
            }
            Ok(Event::End(e)) => match e.local_name().as_ref() {
                "t" => in_text = false,
                "p" => {
                    let line = para.trim();
                    if !line.is_empty() {
                        if let Some(n) = heading {
                            out.push_str(&"#".repeat(n));
                            out.push(' ');
                        }
                        out.push_str(line);
                        out.push('\n');
                    }
                    para.clear();
                    heading = None;
                }
                "tr" => out.push('\n'),
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("This Word file is damaged: {}", e)),
            _ => {}
        }
    }
    Ok(vec![Page { number: 0, text: out }])
}

/// Spreadsheets: each sheet is a page, each row a line of cells joined by
/// " | ", so a table reads as a table in the prompt.
fn sheets(bytes: &[u8]) -> Result<Vec<Page>, String> {
    use calamine::Reader;
    let mut book = calamine::open_workbook_auto_from_rs(Cursor::new(bytes.to_vec()))
        .map_err(|e| format!("This spreadsheet could not be opened: {}", e))?;
    let mut pages = Vec::new();
    for (i, name) in book.sheet_names().into_iter().enumerate() {
        let Ok(range) = book.worksheet_range(&name) else { continue };
        let mut text = format!("## Sheet: {}\n", name);
        for row in range.rows() {
            let cells: Vec<String> = row.iter().map(|c| c.to_string().trim().to_string()).collect();
            if cells.iter().all(|c| c.is_empty()) {
                continue;
            }
            text.push_str(&cells.join(" | "));
            text.push('\n');
        }
        pages.push(Page { number: i + 1, text });
    }
    Ok(pages)
}

// ── chunking ──────────────────────────────────────────────────────────────────

/// About 500 tokens of prose. Small enough that several pieces from different
/// places fit in one prompt; large enough to keep a paragraph's meaning.
pub const CHUNK_CHARS: usize = 1800;
/// Text repeated between neighbouring pieces, so a sentence cut at a boundary
/// is still whole in one of them.
pub const OVERLAP_CHARS: usize = 200;

#[derive(Debug, Clone, PartialEq)]
pub struct Chunk {
    pub page: usize,
    pub text: String,
}

/// Cut pages into pieces, never across a page, preferring paragraph and then
/// sentence boundaries. A piece never starts mid-word.
pub fn chunk(pages: &[Page]) -> Vec<Chunk> {
    let mut out = Vec::new();
    for p in pages {
        let chars: Vec<char> = p.text.chars().collect();
        let mut start = 0;
        while start < chars.len() {
            let hard_end = (start + CHUNK_CHARS).min(chars.len());
            let end = if hard_end == chars.len() {
                hard_end
            } else {
                best_break(&chars, start, hard_end)
            };
            let text: String = chars[start..end].iter().collect::<String>().trim().to_string();
            if !text.is_empty() {
                out.push(Chunk { page: p.number, text });
            }
            if end >= chars.len() {
                break;
            }
            // Step back for the overlap, then forward to the start of a word.
            let mut next = end.saturating_sub(OVERLAP_CHARS).max(start + 1);
            while next < end && !chars[next - 1].is_whitespace() {
                next += 1;
            }
            start = next;
        }
    }
    out
}

/// The last good place to cut before `hard_end`: a blank line, then a line
/// end, then a sentence end, then a space. Only the second half of the window
/// is considered, so pieces do not come out tiny.
fn best_break(chars: &[char], start: usize, hard_end: usize) -> usize {
    let floor = start + (hard_end - start) / 2;
    let find = |pred: &dyn Fn(usize) -> bool| (floor..hard_end).rev().find(|&i| pred(i));
    find(&|i| chars[i] == '\n' && i > 0 && chars[i - 1] == '\n')
        .or_else(|| find(&|i| chars[i] == '\n'))
        .or_else(|| find(&|i| chars[i].is_whitespace() && i > 0 && matches!(chars[i - 1], '.' | '!' | '?')))
        .or_else(|| find(&|i| chars[i].is_whitespace()))
        .map(|i| i + 1)
        .unwrap_or(hard_end)
}

// ── vectors ───────────────────────────────────────────────────────────────────

pub fn to_blob(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

pub fn from_blob(b: &[u8]) -> Vec<f32> {
    b.as_chunks::<4>().0.iter().map(|c| f32::from_le_bytes(*c)).collect()
}

pub fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let (mut dot, mut na, mut nb) = (0f32, 0f32, 0f32);
    for (x, y) in a.iter().zip(b) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    if na == 0.0 || nb == 0.0 {
        0.0
    } else {
        dot / (na.sqrt() * nb.sqrt())
    }
}

/// qwen3-embedding is trained with an instruction in front of the query and
/// none in front of the document. Leaving it out costs a few points of recall.
pub fn query_text(q: &str) -> String {
    format!(
        "Instruct: Given a question, retrieve the passages of a document that answer it\nQuery: {}",
        q.trim()
    )
}

// ── storage ───────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
pub struct DocumentRow {
    pub object_id: String,
    pub owner: String,
    pub name: String,
    pub status: String,
    pub error: Option<String>,
    pub pages: i64,
    pub chars: i64,
    pub chunks: i64,
    pub embed_model: Option<String>,
}

pub fn mark_reading(db: &Database, object_id: &str, owner: &str, name: &str) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = chrono::Utc::now().to_rfc3339();
    conn.execute(
        "INSERT INTO documents (object_id, owner, name, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'reading', ?4, ?4)
         ON CONFLICT(object_id) DO UPDATE SET status = 'reading', error = NULL, updated_at = ?4",
        params![object_id, owner, name, now],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn mark_failed(db: &Database, object_id: &str, error: &str) {
    if let Ok(conn) = db.conn.lock() {
        let _ = conn.execute(
            "UPDATE documents SET status = 'failed', error = ?2, updated_at = ?3 WHERE object_id = ?1",
            params![object_id, error, chrono::Utc::now().to_rfc3339()],
        );
    }
}

/// Store a read and embedded document, replacing any earlier pieces of it.
pub fn store(
    db: &Database,
    object_id: &str,
    pages: &[Page],
    chunks: &[Chunk],
    vectors: &[Vec<f32>],
    embed_model: &str,
) -> Result<(), String> {
    let text = pages
        .iter()
        .map(|p| if p.number > 0 { format!("[page {}]\n{}", p.number, p.text) } else { p.text.clone() })
        .collect::<Vec<_>>()
        .join("\n\n");
    let mut conn = db.conn.lock().map_err(|e| e.to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM doc_chunks WHERE object_id = ?1", params![object_id])
        .map_err(|e| e.to_string())?;
    for (i, (c, v)) in chunks.iter().zip(vectors).enumerate() {
        tx.execute(
            "INSERT INTO doc_chunks (object_id, idx, page, text, embedding) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![object_id, i as i64, c.page as i64, c.text, to_blob(v)],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.execute(
        "UPDATE documents SET status = 'ready', error = NULL, pages = ?2, chars = ?3, chunks = ?4,
           embed_model = ?5, text = ?6, updated_at = ?7
         WHERE object_id = ?1",
        params![
            object_id,
            pages.iter().filter(|p| p.number > 0).count().max(1) as i64,
            text.chars().count() as i64,
            chunks.len() as i64,
            embed_model,
            text,
            chrono::Utc::now().to_rfc3339()
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

const ROW_COLUMNS: &str = "object_id, owner, name, status, error, pages, chars, chunks, embed_model";

fn to_row(r: &rusqlite::Row) -> rusqlite::Result<DocumentRow> {
    Ok(DocumentRow {
        object_id: r.get(0)?,
        owner: r.get(1)?,
        name: r.get(2)?,
        status: r.get(3)?,
        error: r.get(4)?,
        pages: r.get(5)?,
        chars: r.get(6)?,
        chunks: r.get(7)?,
        embed_model: r.get(8)?,
    })
}

pub fn documents_of(db: &Database, owner: &str) -> Vec<DocumentRow> {
    let Ok(conn) = db.conn.lock() else { return vec![] };
    let sql = format!("SELECT {} FROM documents WHERE owner = ?1 ORDER BY created_at ASC", ROW_COLUMNS);
    let Ok(mut stmt) = conn.prepare(&sql) else { return vec![] };
    stmt.query_map(params![owner], to_row)
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default()
}

pub fn document(db: &Database, object_id: &str) -> Option<DocumentRow> {
    let conn = db.conn.lock().ok()?;
    let sql = format!("SELECT {} FROM documents WHERE object_id = ?1", ROW_COLUMNS);
    conn.query_row(&sql, params![object_id], to_row).ok()
}


/// A document up to this size is sent whole, like a short text file. Past it,
/// only the passages that match the question go in. About 6,500 tokens: a
/// quarter of the prompt budget, so two short documents and the conversation
/// still fit.
pub const INLINE_MAX_CHARS: i64 = 24_000;

/// One piece found by a search.
#[derive(Debug, Clone, Serialize)]
pub struct Hit {
    pub file: String,
    pub page: usize,
    pub text: String,
    pub score: f32,
}

/// Which pieces a search may look at.
pub struct Scope<'a> {
    /// The project id and the session id: whose documents these are.
    pub owners: &'a [String],
    /// Only pieces embedded with this model. Vectors from another model live in
    /// another space, and comparing them gives confident nonsense.
    pub embed_model: &'a str,
    /// The search done before every answer, as opposed to one the model asked
    /// for. It skips what is already in the prompt or was kept out of it on
    /// purpose: project files not in "search" mode, and chat attachments short
    /// enough to have gone in whole.
    pub automatic: bool,
}

/// A piece that may be scored.
pub struct Candidate {
    file: String,
    page: usize,
    text: String,
    vector: Vec<f32>,
}

/// Every piece the scope allows. Read up front so the database lock is not
/// held while the query is embedded.
pub fn candidates(db: &Database, scope: &Scope) -> Vec<Candidate> {
    let Ok(conn) = db.conn.lock() else { return vec![] };
    let Ok(mut stmt) = conn.prepare(
        "SELECT d.name, c.page, c.text, c.embedding, f.include_mode, d.chars
         FROM doc_chunks c
         JOIN documents d ON d.object_id = c.object_id
         LEFT JOIN project_files f ON f.object_id = d.object_id
         WHERE d.owner = ?1 AND d.status = 'ready' AND d.embed_model = ?2",
    ) else {
        return vec![];
    };
    let mut out = Vec::new();
    for owner in scope.owners {
        let rows = stmt.query_map(params![owner, scope.embed_model], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Vec<u8>>(3)?,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, i64>(5)?,
            ))
        });
        let Ok(rows) = rows else { continue };
        for (file, page, text, blob, mode, chars) in rows.flatten() {
            if scope.automatic {
                let wanted = match mode.as_deref() {
                    Some(m) => m == "search",
                    None => chars > INLINE_MAX_CHARS,
                };
                if !wanted {
                    continue;
                }
            }
            out.push(Candidate { file, page: page as usize, text, vector: from_blob(&blob) });
        }
    }
    out
}

/// Words for keyword matching: lowercase runs of letters and digits, with
/// inner hyphens kept so a part number like "HK-7731" stays one word.
fn words(text: &str) -> Vec<String> {
    text.to_lowercase()
        .split(|c: char| !(c.is_alphanumeric() || c == '-'))
        .map(|w| w.trim_matches('-'))
        .filter(|w| w.chars().count() >= 2)
        .map(str::to_string)
        .collect()
}

/// BM25 keyword scores of each candidate for the question.
///
/// A word found in more than a quarter of the pieces says nothing about which
/// one is meant ("the", "valve" in a valve manual), so it is ignored. That
/// leaves the distinctive words, and any piece with a score above zero shares
/// at least one of them with the question.
fn keyword_scores(cands: &[Candidate], question: &str) -> Vec<f32> {
    use std::collections::{HashMap, HashSet};
    let n = cands.len() as f32;
    let docs: Vec<Vec<String>> = cands.iter().map(|c| words(&c.text)).collect();
    let mut df: HashMap<&str, usize> = HashMap::new();
    for d in &docs {
        for w in d.iter().map(String::as_str).collect::<HashSet<_>>() {
            *df.entry(w).or_default() += 1;
        }
    }
    let terms: HashSet<String> = words(question)
        .into_iter()
        .filter(|t| df.get(t.as_str()).is_some_and(|&f| (f as f32) <= n * 0.25))
        .collect();
    if terms.is_empty() {
        return vec![0.0; cands.len()];
    }
    let avg = docs.iter().map(Vec::len).sum::<usize>() as f32 / n.max(1.0);
    let (k1, b) = (1.2f32, 0.75f32);
    docs.iter()
        .map(|d| {
            terms
                .iter()
                .map(|t| {
                    let tf = d.iter().filter(|w| *w == t).count() as f32;
                    if tf == 0.0 {
                        return 0.0;
                    }
                    let f = df[t.as_str()] as f32;
                    let idf = ((n - f + 0.5) / (f + 0.5) + 1.0).ln();
                    idf * tf * (k1 + 1.0) / (tf + k1 * (1.0 - b + b * d.len() as f32 / avg.max(1.0)))
                })
                .sum()
        })
        .collect()
}

/// The `k` best pieces for a question, best first.
///
/// Two rankings are merged by reciprocal rank fusion: closeness in meaning
/// (the vectors) and shared distinctive words (BM25). Meaning alone confuses
/// near neighbours, such as the main relief valve with the proportional
/// control valve in a manual full of valves; words alone miss paraphrase.
/// A piece takes part only if it is close in meaning (`min_score` or better)
/// or shares a distinctive word, so an off-topic question adds nothing.
///
/// At most `per_file` pieces come from one file while others are waiting, so
/// one long document cannot crowd out the rest; leftover places are then
/// filled from the best of what remains.
pub fn rank(cands: Vec<Candidate>, query: &[f32], question: &str, k: usize, per_file: usize, min_score: f32) -> Vec<Hit> {
    const RRF_K: f32 = 60.0;
    let keyword = keyword_scores(&cands, question);
    let semantic: Vec<f32> = cands.iter().map(|c| cosine(query, &c.vector)).collect();

    let order = |scores: &[f32]| {
        let mut idx: Vec<usize> = (0..scores.len()).filter(|&i| scores[i] > 0.0).collect();
        idx.sort_by(|&a, &b| scores[b].total_cmp(&scores[a]));
        let mut rank = vec![None; scores.len()];
        for (r, i) in idx.into_iter().enumerate() {
            rank[i] = Some(r as f32);
        }
        rank
    };
    let (sem_rank, kw_rank) = (order(&semantic), order(&keyword));

    let mut scored: Vec<(f32, usize)> = (0..cands.len())
        .filter(|&i| semantic[i] >= min_score || keyword[i] > 0.0)
        .map(|i| {
            let fused = sem_rank[i].map_or(0.0, |r| 1.0 / (RRF_K + r)) + kw_rank[i].map_or(0.0, |r| 1.0 / (RRF_K + r));
            (fused, i)
        })
        .collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0));

    let mut per: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    let (mut first, mut rest) = (Vec::new(), Vec::new());
    for (_, i) in scored {
        let n = per.entry(cands[i].file.as_str()).or_default();
        *n += 1;
        if *n <= per_file { first.push(i) } else { rest.push(i) }
    }
    let mut picked: Vec<usize> = first.into_iter().take(k).collect();
    let room = k - picked.len();
    picked.extend(rest.into_iter().take(room));
    let mut cands: Vec<Option<Candidate>> = cands.into_iter().map(Some).collect();
    picked
        .into_iter()
        .map(|i| {
            let c = cands[i].take().expect("each piece is picked once");
            Hit { file: c.file, page: c.page, text: c.text, score: semantic[i] }
        })
        .collect()
}

/// Scores under this are left out. Measured with qwen3-embedding:0.6b and the
/// query instruction: see the R1 evidence in the spec.
pub const MIN_SCORE: f32 = 0.35;

/// The embedding model in use: the `embedding_model` setting, or the default.
pub fn embed_model(db: &Database) -> String {
    crate::core::ledger::setting(db, "embedding_model")
        .filter(|m| !m.trim().is_empty())
        .unwrap_or_else(|| crate::core::ollama::DEFAULT_EMBED_MODEL.to_string())
}

/// Whose documents a session can see: its project's, and its own.
pub fn owners_for_session(db: &Database, session_id: &str) -> Vec<String> {
    let mut owners = vec![session_id.to_string()];
    if let Some(p) = crate::core::ledger::project_for_session(db, session_id) {
        owners.push(p);
    }
    owners
}

/// The names of the ready documents a session can search, for the tool's
/// description.
pub fn names_for_session(db: &Database, session_id: &str) -> Vec<String> {
    owners_for_session(db, session_id)
        .iter()
        .flat_map(|o| documents_of(db, o))
        .filter(|d| d.status == "ready")
        .map(|d| d.name)
        .collect()
}

/// Search a session's documents for a question. Embeds the query only when
/// there is something to search, so a chat without documents never touches
/// the embedding model.
pub async fn retrieve(
    db: &Database,
    endpoint: &str,
    session_id: &str,
    question: &str,
    automatic: bool,
    k: usize,
) -> Result<Vec<Hit>, String> {
    if question.trim().is_empty() {
        return Ok(vec![]);
    }
    let owners = owners_for_session(db, session_id);
    let model = embed_model(db);
    let cands = candidates(db, &Scope { owners: &owners, embed_model: &model, automatic });
    if cands.is_empty() {
        return Ok(vec![]);
    }
    let q = crate::core::ollama::embed(endpoint, &model, &[query_text(question)]).await?;
    let q = q.into_iter().next().ok_or("The embedding model returned nothing.")?;
    Ok(rank(cands, &q, question, k, k.div_ceil(2).max(1), MIN_SCORE))
}

/// What a chat attachment contributes to its message: the whole text when it
/// is short, otherwise a note that its passages come by search.
pub fn attachment_text(db: &Database, object_id: &str) -> String {
    let Some(d) = document(db, object_id) else {
        return "[This file was not read.]".into();
    };
    match d.status.as_str() {
        "ready" if d.chars <= INLINE_MAX_CHARS => {
            let conn = db.conn.lock();
            conn.ok()
                .and_then(|c| {
                    c.query_row("SELECT text FROM documents WHERE object_id = ?1", params![object_id], |r| {
                        r.get::<_, String>(0)
                    })
                    .ok()
                })
                .unwrap_or_default()
        }
        "ready" => format!(
            "[\"{}\" has {} pages, too long to include whole. The passages that match each \
             question are added from it, and the search_documents tool can look up more.]",
            d.name, d.pages
        ),
        "failed" => format!("[\"{}\" could not be read: {}]", d.name, d.error.unwrap_or_default()),
        _ => format!("[\"{}\" is still being read.]", d.name),
    }
}

// ── commands ──────────────────────────────────────────────────────────────────

/// How many pieces go to the embedding model in one request. Small enough
/// that one request never runs into Ollama's timeout on a busy shared server.
const EMBED_BATCH: usize = 16;

fn endpoint(db: &Database) -> String {
    crate::core::ledger::setting(db, "ollama_host")
        .filter(|h| !h.trim().is_empty())
        .unwrap_or_else(|| crate::core::ollama::DEFAULT_ENDPOINT.to_string())
}

fn read_object_bytes(app: &tauri::AppHandle, id: &str) -> Result<Vec<u8>, String> {
    // The id is only accepted as a bare file name, so it cannot point outside
    // the object store.
    if std::path::Path::new(id).file_name().and_then(|n| n.to_str()) != Some(id) {
        return Err("That is not a stored file.".into());
    }
    let dir = crate::commands::objects::get_objects_dir(app)?;
    std::fs::read(dir.join(id)).map_err(|e| format!("Could not open the stored file: {}", e))
}

async fn read_and_embed(app: &tauri::AppHandle, db: &Database, object_id: &str, name: &str) -> Result<(), String> {
    let bytes = read_object_bytes(app, object_id)?;
    let n = name.to_string();
    let pages = tauri::async_runtime::spawn_blocking(move || extract(&n, &bytes))
        .await
        .map_err(|e| e.to_string())??;
    let pieces = chunk(&pages);
    let model = embed_model(db);
    let ep = endpoint(db);
    let mut vectors = Vec::with_capacity(pieces.len());
    for batch in pieces.chunks(EMBED_BATCH) {
        let texts: Vec<String> = batch.iter().map(|c| c.text.clone()).collect();
        vectors.extend(crate::core::ollama::embed(&ep, &model, &texts).await?);
    }
    if vectors.len() != pieces.len() {
        return Err("The embedding model returned the wrong number of results.".into());
    }
    store(db, object_id, &pages, &pieces, &vectors, &model)
}

/// Read a stored file, cut it into pieces and embed them. `owner` is the
/// project id for a project file; a chat attachment is read before its chat
/// may exist, so it gets its owner from `claim_documents` when sent.
#[tauri::command]
pub async fn index_document(
    object_id: String,
    name: String,
    owner: Option<String>,
    app: tauri::AppHandle,
    db: tauri::State<'_, Database>,
) -> Result<DocumentRow, String> {
    let db: &Database = &db;
    mark_reading(db, &object_id, &owner.unwrap_or_default(), &name)?;
    if let Err(e) = read_and_embed(&app, db, &object_id, &name).await {
        mark_failed(db, &object_id, &e);
        return Err(e);
    }
    document(db, &object_id).ok_or_else(|| "The document was removed while it was being read.".into())
}

#[tauri::command]
pub async fn get_documents(owner: String, db: tauri::State<'_, Database>) -> Result<Vec<DocumentRow>, String> {
    Ok(documents_of(&db, &owner))
}

/// Give unowned chat attachments to the chat they were sent in.
#[tauri::command]
pub async fn claim_documents(
    owner: String,
    object_ids: Vec<String>,
    db: tauri::State<'_, Database>,
) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    for id in object_ids {
        conn.execute(
            "UPDATE documents SET owner = ?1 WHERE object_id = ?2 AND owner = ''",
            params![owner, id],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Delete documents read for a chat attachment that was never sent: their
/// text, their pieces and the stored file. `only` limits it to one file.
///
/// A document is read the moment it is attached, before anyone knows whether
/// it will be sent. Left alone, a removed attachment would keep a confidential
/// file's full text in the database for good.
pub fn discard_unsent(db: &Database, objects_dir: &std::path::Path, only: Option<&str>) -> usize {
    let ids: Vec<String> = {
        let Ok(conn) = db.conn.lock() else { return 0 };
        let Ok(mut stmt) = conn.prepare(
            "SELECT object_id FROM documents WHERE owner = '' AND (?1 IS NULL OR object_id = ?1)",
        ) else {
            return 0;
        };
        let ids = stmt
            .query_map(params![only], |r| r.get(0))
            .map(|rows| rows.filter_map(|r| r.ok()).collect())
            .unwrap_or_default();
        let _ = conn.execute(
            "DELETE FROM documents WHERE owner = '' AND (?1 IS NULL OR object_id = ?1)",
            params![only],
        );
        ids
    };
    for id in &ids {
        if std::path::Path::new(id).file_name().and_then(|n| n.to_str()) == Some(id.as_str()) {
            let _ = std::fs::remove_file(objects_dir.join(id));
        }
    }
    ids.len()
}

/// The user removed an attachment before sending it.
#[tauri::command]
pub async fn discard_attachment(object_id: String, app: tauri::AppHandle, db: tauri::State<'_, Database>) -> Result<(), String> {
    let dir = crate::commands::objects::get_objects_dir(&app)?;
    discard_unsent(&db, &dir, Some(&object_id));
    Ok(())
}

/// The whole extracted text, for summarising a file. `None` for a file the
/// reader has not finished.
#[tauri::command]
pub async fn get_document_text(object_id: String, db: tauri::State<'_, Database>) -> Result<Option<String>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    Ok(conn
        .query_row(
            "SELECT text FROM documents WHERE object_id = ?1 AND status = 'ready'",
            params![object_id],
            |r| r.get(0),
        )
        .ok())
}

#[tauri::command]
pub async fn document_for_prompt(object_id: String, db: tauri::State<'_, Database>) -> Result<String, String> {
    Ok(attachment_text(&db, &object_id))
}

#[cfg(test)]
fn search(db: &Database, scope: &Scope, query: &[f32], k: usize, per_file: usize, min_score: f32) -> Vec<Hit> {
    rank(candidates(db, scope), query, "", k, per_file, min_score)
}

/// Render hits for the prompt, each with where it came from.
pub fn render(hits: &[Hit]) -> String {
    let mut out = String::from(
        "# From the documents\nThese passages were found by searching the documents for the \
         question. Answer from them when they are relevant, and say which file and page you used, \
         like (report.pdf, p. 12). If they do not answer the question, say so instead of guessing.\n",
    );
    for h in hits {
        let place = if h.page > 0 { format!("{}, p. {}", h.file, h.page) } else { h.file.clone() };
        out.push_str(&format!("\n--- {} ---\n{}\n", place, h.text));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(n: usize, t: &str) -> Page {
        Page { number: n, text: t.into() }
    }

    #[test]
    fn plain_text_is_one_page() {
        let p = extract("notes.md", b"# Title\n\n\n\n\nBody text.   \n").unwrap();
        assert_eq!(p, vec![page(0, "# Title\n\nBody text.")], "blank runs and trailing spaces go");
    }

    #[test]
    fn an_unknown_type_is_refused_by_name() {
        let e = extract("movie.mp4", b"xx").unwrap_err();
        assert!(e.contains(".mp4") && e.contains("PDF"), "{}", e);
    }

    #[test]
    fn an_empty_file_says_so() {
        assert!(extract("empty.txt", b"   \n  ").unwrap_err().contains("no text"));
    }

    #[test]
    fn a_damaged_pdf_is_an_error_not_a_crash() {
        assert!(extract("bad.pdf", b"%PDF-1.4 this is not a real pdf").is_err());
    }

    /// A minimal real .docx: the zip layout Word writes, with one heading,
    /// two paragraphs, an entity and a tab.
    fn tiny_docx() -> Vec<u8> {
        use std::io::Write;
        let body = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Safety</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">Torque to 40 Nm </w:t></w:r><w:r><w:t>&amp; check.</w:t></w:r></w:p>
<w:p><w:r><w:t>A</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>B</w:t></w:r></w:p>
</w:body></w:document>"#;
        let mut buf = Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            z.start_file("word/document.xml", zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(body.as_bytes()).unwrap();
            z.finish().unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn word_paragraphs_headings_and_entities_survive() {
        let p = extract("manual.docx", &tiny_docx()).unwrap();
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].text, "## Safety\nTorque to 40 Nm & check.\nA\tB");
    }

    #[test]
    fn a_doc_that_is_not_docx_is_explained() {
        let e = extract("old.docx", b"not a zip").unwrap_err();
        assert!(e.contains(".docx"), "{}", e);
    }

    #[test]
    fn chunks_never_cross_a_page_and_keep_their_page_number() {
        let long = "Sentence one is here. ".repeat(200);
        let c = chunk(&[page(3, &long), page(4, "Short page.")]);
        assert!(c.len() > 2);
        assert!(c.iter().all(|x| x.text.chars().count() <= CHUNK_CHARS));
        assert_eq!(c.last().unwrap(), &Chunk { page: 4, text: "Short page.".into() });
        assert!(c[..c.len() - 1].iter().all(|x| x.page == 3));
    }

    #[test]
    fn chunks_overlap_and_start_on_a_word() {
        let words: String = (0..800).map(|i| format!("w{} ", i)).collect();
        let c = chunk(&[page(1, &words)]);
        for pair in c.windows(2) {
            assert!(pair[1].text.starts_with('w'), "starts mid-word: {:?}", &pair[1].text[..10]);
            let first_word = pair[1].text.split(' ').next().unwrap();
            assert!(pair[0].text.contains(&format!("{} ", first_word)), "no overlap");
        }
        // Every word is in some chunk.
        let all: String = c.iter().map(|x| x.text.clone()).collect::<Vec<_>>().join(" ");
        assert!(all.contains("w0 ") && all.contains("w799"));
    }

    #[test]
    fn chunks_prefer_paragraph_breaks() {
        let para = "x".repeat(1200);
        let c = chunk(&[page(1, &format!("{}\n\n{}", para, para))]);
        assert_eq!(c[0].text, para, "cut at the blank line, not mid-paragraph");
    }

    #[test]
    fn vectors_round_trip_and_cosine_is_right() {
        let v = vec![1.0f32, -2.5, 0.125];
        assert_eq!(from_blob(&to_blob(&v)), v);
        assert!((cosine(&[1.0, 0.0], &[1.0, 0.0]) - 1.0).abs() < 1e-6);
        assert!(cosine(&[1.0, 0.0], &[0.0, 1.0]).abs() < 1e-6);
        assert_eq!(cosine(&[1.0], &[1.0, 2.0]), 0.0, "different sizes never match");
    }

    fn seeded() -> Database {
        let d = Database::new(":memory:").unwrap();
        d.conn.lock().unwrap().execute_batch(
            "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p', 'P', '', '');
             INSERT INTO project_files (id, project_id, name, object_id, include_mode, created_at)
               VALUES ('f1', 'p', 'a.pdf', 'oa', 'search', ''), ('f2', 'p', 'ref.pdf', 'or', 'reference', '');",
        ).unwrap();
        for (obj, name, owner) in [
            ("oa", "a.pdf", "p"),
            ("or", "ref.pdf", "p"),
            ("os", "chat.docx", "session-1"),
            ("ol", "long.pdf", "session-1"),
            ("om", "old-model.pdf", "session-1"),
        ] {
            mark_reading(&d, obj, owner, name).unwrap();
        }
        let short = [page(1, "x")];
        let long = [page(1, &"y".repeat(INLINE_MAX_CHARS as usize + 1))];
        let c = |t: &str, p| Chunk { page: p, text: t.into() };
        store(&d, "oa", &short, &[c("about pumps", 2), c("about valves", 5)], &[vec![1.0, 0.0], vec![0.0, 1.0]], "m").unwrap();
        store(&d, "or", &short, &[c("reference pumps", 1)], &[vec![1.0, 0.1]], "m").unwrap();
        store(&d, "os", &short, &[c("chat pumps", 0)], &[vec![0.9, 0.1]], "m").unwrap();
        store(&d, "ol", &long, &[c("long pumps", 7)], &[vec![0.8, 0.1]], "m").unwrap();
        store(&d, "om", &long, &[c("other model pumps", 1)], &[vec![1.0, 0.0]], "old").unwrap();
        d
    }

    #[test]
    fn search_finds_the_closest_pieces_best_first() {
        let d = seeded();
        let owners = vec!["p".to_string(), "session-1".to_string()];
        let hits = search(&d, &Scope { owners: &owners, embed_model: "m", automatic: false }, &[1.0, 0.0], 10, 10, 0.5);
        let found: Vec<&str> = hits.iter().map(|h| h.text.as_str()).collect();
        assert_eq!(found, vec!["about pumps", "reference pumps", "chat pumps", "long pumps"]);
        assert_eq!(hits[0].page, 2);
        assert!(!found.contains(&"about valves"), "a weak match is left out");
        assert!(!found.contains(&"other model pumps"), "another model's vectors are never compared");
    }

    #[test]
    fn automatic_search_skips_what_is_already_in_the_prompt_or_kept_out() {
        let d = seeded();
        let owners = vec!["p".to_string(), "session-1".to_string()];
        let hits = search(&d, &Scope { owners: &owners, embed_model: "m", automatic: true }, &[1.0, 0.0], 10, 10, 0.5);
        let found: Vec<&str> = hits.iter().map(|h| h.text.as_str()).collect();
        // Not the reference file (kept out on purpose), not the short chat
        // attachment (already sent whole).
        assert_eq!(found, vec!["about pumps", "long pumps"]);
    }

    #[test]
    fn one_file_cannot_crowd_out_the_rest() {
        let d = seeded();
        let owners = vec!["p".to_string()];
        let scope = Scope { owners: &owners, embed_model: "m", automatic: false };
        // Two places: one from each file, though a.pdf has two good pieces.
        let hits = search(&d, &scope, &[0.7, 0.7], 2, 1, 0.0);
        let files: Vec<&str> = hits.iter().map(|h| h.file.as_str()).collect();
        assert!(files.contains(&"a.pdf") && files.contains(&"ref.pdf"), "{:?}", files);
        // Room to spare: the leftover piece of a.pdf fills it.
        assert_eq!(search(&d, &scope, &[0.7, 0.7], 10, 1, 0.0).len(), 3);
    }

    fn cand(text: &str, v: [f32; 2]) -> Candidate {
        Candidate { file: "m.pdf".into(), page: 1, text: text.into(), vector: v.to_vec() }
    }

    #[test]
    fn a_rare_word_finds_a_piece_that_meaning_alone_ranks_low() {
        // Most pieces talk about valves and sit close to the query in meaning;
        // the one with the answer is the only one that says "relief".
        let mut cands: Vec<Candidate> = (0..8).map(|i| cand(&format!("control valve step {}", i), [1.0, 0.0])).collect();
        cands.push(cand("the main relief valve is set to 330 bar", [0.6, 0.8]));
        let hits = rank(cands, &[1.0, 0.0], "setting of the main relief valve", 3, 3, 0.35);
        assert!(hits.iter().any(|h| h.text.contains("330 bar")), "{:?}", hits);
    }

    #[test]
    fn part_numbers_stay_one_word() {
        assert_eq!(words("Kit HK-7731, (spare)."), vec!["kit", "hk-7731", "spare"]);
    }

    #[test]
    fn common_words_alone_match_nothing() {
        // "the" and "valve" are everywhere, so they say nothing; with no close
        // meaning either, an off-topic question gets no pieces at all.
        let cands: Vec<Candidate> = (0..8).map(|i| cand(&format!("the valve step {}", i), [0.0, 1.0])).collect();
        assert!(rank(cands, &[1.0, 0.0], "what is the valve of France", 5, 5, 0.35).is_empty());
    }

    #[test]
    fn deleting_a_document_removes_its_pieces() {
        // The delete commands remove only the `documents` row; the pieces
        // must follow by cascade or they would keep matching searches.
        let d = seeded();
        let conn = d.conn.lock().unwrap();
        conn.execute("DELETE FROM documents WHERE object_id = 'oa'", []).unwrap();
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM doc_chunks WHERE object_id = 'oa'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn an_unsent_attachment_leaves_nothing_behind() {
        let d = seeded();
        let dir = std::env::temp_dir().join(format!("verdant-discard-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for id in ["u1", "u2", "oa"] {
            std::fs::write(dir.join(id), b"secret").unwrap();
        }
        mark_reading(&d, "u1", "", "a.pdf").unwrap();
        mark_reading(&d, "u2", "", "b.pdf").unwrap();

        assert_eq!(discard_unsent(&d, &dir, Some("u1")), 1, "only the one asked for");
        assert!(document(&d, "u1").is_none() && !dir.join("u1").exists());
        assert!(document(&d, "u2").is_some());

        // A sent document (owned) is never touched, by id or by the sweep.
        assert_eq!(discard_unsent(&d, &dir, Some("oa")), 0);
        assert_eq!(discard_unsent(&d, &dir, None), 1);
        assert!(document(&d, "oa").is_some() && dir.join("oa").exists());
        assert!(!dir.join("u2").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_short_attachment_goes_in_whole_and_a_long_one_by_search() {
        let d = seeded();
        assert_eq!(attachment_text(&d, "os"), "[page 1]\nx");
        let long = attachment_text(&d, "ol");
        assert!(long.contains("too long") && long.contains("search_documents"), "{}", long);
        mark_failed(&d, "os", "broken file");
        assert!(attachment_text(&d, "os").contains("broken file"));
        assert!(attachment_text(&d, "nope").contains("not read"));
    }

    #[test]
    fn rendered_hits_say_where_they_came_from() {
        let r = render(&[
            Hit { file: "a.pdf".into(), page: 12, text: "T".into(), score: 1.0 },
            Hit { file: "b.docx".into(), page: 0, text: "U".into(), score: 0.9 },
        ]);
        assert!(r.contains("--- a.pdf, p. 12 ---"));
        assert!(r.contains("--- b.docx ---"));
    }
}
