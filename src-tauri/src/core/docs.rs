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

/// Videos and recordings: read by listening to them (`core::voice`). Must match
/// `RECORDING_EXTS` in `src/services/documents.ts`. A linked folder leaves them
/// out: reading a folder full of videos is hours of work nobody asked for.
pub const RECORDINGS: &[&str] = &["mp4", "mov", "m4v", "mkv", "webm", "avi", "wmv", "mp3", "m4a", "wav", "wma", "aac", "flac"];

/// The pages of a recording are its minutes.
pub fn is_recording(name: &str) -> bool {
    RECORDINGS.contains(&ext_of(name).as_str())
}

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
                "\"{}\" has no text in it, and no scanned page the app can read.",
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

/// The scanned pages of a PDF, as (page number, picture of it): the largest
/// JPEG on each page.
///
/// ponytail: JPEG only, which is what scanners write in color and gray. Black
/// and white fax scans (CCITT, JBIG2) need a PDF renderer.
fn scanned_pages(bytes: &[u8]) -> Vec<(usize, Vec<u8>)> {
    std::panic::catch_unwind(|| {
        let Ok(doc) = pdf_extract::Document::load_mem(bytes) else { return vec![] };
        doc.get_pages()
            .into_iter()
            .filter_map(|(n, id)| {
                let images = doc.get_page_images(id).unwrap_or_default();
                let page = images
                    .iter()
                    .filter(|i| i.filters.as_deref().is_some_and(|f| f == ["DCTDecode"]))
                    .max_by_key(|i| i.width * i.height)?;
                Some((n as usize, page.content.to_vec()))
            })
            .collect()
    })
    .unwrap_or_default()
}

/// The chat models this person uses: the one chosen in Settings, then the one
/// of the newest chat.
fn chat_models(db: &Database) -> Vec<String> {
    let last = db.conn.lock().ok().and_then(|c| {
        c.query_row("SELECT model_id FROM sessions WHERE model_id != '' ORDER BY updated_at DESC LIMIT 1", [], |r| r.get(0)).ok()
    });
    [crate::core::ledger::setting(db, "default_model"), last].into_iter().flatten().filter(|m| !m.is_empty()).collect()
}

/// Read a scanned PDF page by page: with the chat model, if it can see.
/// Else with the small model that only reads pictures of text.
async fn read_scan(db: &Database, name: &str, scans: Vec<(usize, Vec<u8>)>) -> Result<Vec<Page>, String> {
    use base64::Engine;
    use crate::core::jobs::{read_page, read_picture, OCR_MODEL};
    let ep = &endpoint(db);
    let server = crate::core::provider::Server::at(ep).await;
    let mut reader = None;
    for model in chat_models(db) {
        if server.can_see(&model).await {
            reader = Some(model);
            break;
        }
    }
    // The window of the chat, so the model is not loaded a second time.
    let num_ctx = crate::core::run::num_ctx_setting(db);
    let only_reads = if reader.is_none() { server.find(OCR_MODEL).await } else { None };
    if reader.is_none() && only_reads.is_none() {
        return Err(format!(
            "\"{}\" is a scan: its pages are pictures. The model you chose cannot see pictures. Choose one that can in \
             Settings, under Models, then try again.",
            name
        ));
    }
    let mut pages = Vec::with_capacity(scans.len());
    for (number, jpeg) in scans {
        let picture = base64::engine::general_purpose::STANDARD.encode(jpeg);
        let text = match &reader {
            Some(model) => read_page(ep, model, num_ctx, &picture).await,
            None => read_picture(ep, only_reads.as_deref().unwrap_or(OCR_MODEL), &picture).await,
        }
        .map_err(|e| format!("Page {} could not be read: {}", number, e))?;
        pages.push(Page { number, text: tidy(&text) });
    }
    pages.retain(|p| !p.text.is_empty());
    if pages.is_empty() {
        return Err(format!("No text was found on the scanned pages of \"{}\".", name));
    }
    Ok(pages)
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
    /// The section the piece starts in, when the document shows one.
    pub heading: Option<String>,
    pub text: String,
}

/// A line that names a section: a Markdown heading (Word and Markdown files,
/// and "## Sheet:" in workbooks), or a numbered heading as manuals print
/// them, "4.2 Main relief valve" or "7 Maintenance".
/// ponytail: numbered-line heuristic; a table row such as "1 HK-7731 Seal kit"
/// also passes. Use the PDF outline (bookmarks) if that proves noisy.
pub fn heading_of(line: &str) -> Option<String> {
    let l = line.trim();
    if let Some(t) = l.strip_prefix('#') {
        let t = t.trim_start_matches('#').trim();
        return (!t.is_empty()).then(|| t.to_string());
    }
    if l.chars().count() > 80 || l.ends_with(['.', ',', ';', ':']) {
        return None;
    }
    let (num, rest) = l.split_once(char::is_whitespace)?;
    let parts: Vec<&str> = num.trim_end_matches('.').split('.').collect();
    let numbered = parts.iter().all(|p| (1..=2).contains(&p.len()) && p.chars().all(|c| c.is_ascii_digit()));
    // "4.2 Title" and "7 Title" are headings; "2. Do this" is a list item.
    let shaped = parts.len() > 1 || !num.contains('.');
    let rest = rest.trim();
    let titled = rest.chars().next().is_some_and(char::is_uppercase) && rest.split_whitespace().count() <= 10;
    (numbered && shaped && titled).then(|| l.to_string())
}

/// Cut pages into pieces, never across a page, preferring paragraph and then
/// sentence boundaries. A piece never starts mid-word. Each piece carries the
/// heading in force where it starts, which runs on across pages.
pub fn chunk(pages: &[Page]) -> Vec<Chunk> {
    let mut out = Vec::new();
    let mut carried: Option<String> = None;
    for p in pages {
        let chars: Vec<char> = p.text.chars().collect();
        // Where each heading line starts, counted in chars.
        let mut heads: Vec<(usize, String)> = Vec::new();
        let mut at = 0;
        for line in p.text.split('\n') {
            if let Some(h) = heading_of(line) {
                heads.push((at, h));
            }
            at += line.chars().count() + 1;
        }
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
                let heading = heads.iter().rev().find(|(i, _)| *i <= start).map(|(_, h)| h.clone());
                out.push(Chunk { page: p.number, heading: heading.or_else(|| carried.clone()), text });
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
        if let Some((_, h)) = heads.last() {
            carried = Some(h.clone());
        }
    }
    out
}

/// What is embedded for a piece: its file and section in front of its text,
/// so a piece that only says "set it to 330 bar" is still found under the
/// valve it belongs to.
fn embed_text(file: &str, c: &Chunk) -> String {
    match &c.heading {
        Some(h) => format!("{} > {}\n{}", file, h, c.text),
        None => format!("{}\n{}", file, c.text),
    }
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
    /// Where the file is in the project's linked folder; `None` for an upload.
    pub path: Option<String>,
}

pub fn mark_reading(db: &Database, object_id: &str, owner: &str, name: &str) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = crate::core::now_rfc3339();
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
            params![object_id, error, crate::core::now_rfc3339()],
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
            "INSERT INTO doc_chunks (object_id, idx, page, heading, text, embedding) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![object_id, i as i64, c.page as i64, c.heading, c.text, to_blob(v)],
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
            crate::core::now_rfc3339()
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

const ROW_COLUMNS: &str = "object_id, owner, name, status, error, pages, chars, chunks, embed_model, path";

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
        path: r.get(9)?,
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

/// One passage found by a search or read by a tool.
#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct Hit {
    /// Its source number in the answer, [n]. 0 until it is numbered.
    pub n: usize,
    pub object_id: String,
    pub file: String,
    pub page: usize,
    pub heading: Option<String>,
    pub text: String,
}

/// Where a passage is, as a person would say it: "manual.pdf, p. 12, 4.2
/// Main relief valve".
pub fn place(h: &Hit) -> String {
    let mut s = h.file.clone();
    if h.page > 0 && is_recording(&h.file) {
        s.push_str(&format!(", from {}", super::voice::clock((h.page as u64 - 1) * 60)));
    } else if h.page > 0 {
        s.push_str(&format!(", p. {}", h.page));
    }
    if let Some(head) = &h.heading {
        s.push_str(&format!(", {}", head));
    }
    s
}

/// The passages of a chat, each with its number. Shared by the automatic search
/// and every document tool of a run, so a number means the same passage
/// everywhere in that answer. The numbers go on from the answers before it
/// (T9.66): the model sees those answers with their [n], and uses them again.
/// Saved with the answer, and `core::cite` checks each [n] against it.
// ponytail: marks are read up to [999]. A chat gets there after a hundred or
// more searches; widen `cite::numbers` and `CITE` in Citations.tsx if one does.
#[derive(Debug, Clone, Default)]
pub struct Sources(std::sync::Arc<std::sync::Mutex<Numbered>>);

#[derive(Debug, Default)]
struct Numbered {
    /// What the answers before this one were given.
    earlier: Vec<Hit>,
    /// What this answer was given on top of that.
    new: Vec<Hit>,
    last: usize,
    /// Up to which number they are in the database already.
    saved: usize,
}

impl Sources {
    fn list(&self) -> std::sync::MutexGuard<'_, Numbered> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Go on from what earlier answers were given, the newest answer first. In
    /// a chat from before the numbers went on, two answers can share a number:
    /// the newest one keeps it.
    pub fn go_on_from(&self, answers: Vec<Vec<Hit>>) {
        let mut v = self.list();
        for h in answers.into_iter().flatten() {
            if !v.earlier.iter().any(|o| o.n == h.n) {
                v.last = v.last.max(h.n);
                v.earlier.push(h);
            }
        }
    }

    /// Number a passage, or give back its number when it is listed already.
    pub fn add(&self, mut h: Hit) -> usize {
        let mut v = self.list();
        let same = |o: &&Hit| o.object_id == h.object_id && o.page == h.page && o.text == h.text;
        if let Some(old) = v.new.iter().find(same).or_else(|| v.earlier.iter().find(same)) {
            return old.n;
        }
        v.last += 1;
        h.n = v.last;
        v.new.push(h);
        v.last
    }

    /// Forget a passage that was cut from the prompt for room, so a number the
    /// model never saw cannot pass the check.
    ///
    /// The numbers above the highest one left are free again. Two long files
    /// used to burn hundreds at every question, and marks end at [999].
    pub fn forget(&self, n: usize) {
        let mut v = self.list();
        v.new.retain(|h| h.n != n);
        v.last = v.new.iter().chain(&v.earlier).map(|h| h.n).max().unwrap_or(0);
    }

    /// Forget each attachment whose line did not go into the prompt.
    pub fn forget_left_out(&self, attached: &[(usize, String)], sent: &[crate::core::run::ChatMessage]) {
        for (n, _) in attached.iter().filter(|(_, line)| !sent.iter().any(|m| m.content.contains(line.as_str()))) {
            self.forget(*n);
        }
    }

    pub fn len(&self) -> usize {
        let v = self.list();
        v.new.len() + v.earlier.len()
    }

    pub fn all(&self) -> Vec<Hit> {
        let v = self.list();
        v.new.iter().chain(&v.earlier).cloned().collect()
    }

    /// What to save with `text`: all it was given, and the earlier passages it
    /// points to.
    ///
    /// A step in the middle of an answer (`last` is false) saves only what no
    /// step before it has saved. Each one used to save it all, and an answer
    /// about 240 pages would have had them in the database a hundred times.
    pub fn to_json(&self, text: &str, last: bool) -> Option<String> {
        let cited = crate::core::cite::numbers(text);
        let mut v = self.list();
        let from = if last { 0 } else { v.saved };
        if !last {
            v.saved = v.last;
        }
        let kept: Vec<&Hit> = v.earlier.iter().filter(|h| cited.contains(&h.n)).chain(v.new.iter().filter(|h| h.n > from || cited.contains(&h.n))).collect();
        (!kept.is_empty()).then(|| serde_json::to_string(&kept).unwrap_or_default())
    }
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
    object_id: String,
    file: String,
    page: usize,
    heading: Option<String>,
    text: String,
    vector: Vec<f32>,
}

/// Every piece the scope allows. Read up front so the database lock is not
/// held while the query is embedded.
pub fn candidates(db: &Database, scope: &Scope) -> Vec<Candidate> {
    let Ok(conn) = db.conn.lock() else { return vec![] };
    let Ok(mut stmt) = conn.prepare(
        "SELECT d.object_id, d.name, c.page, c.heading, c.text, c.embedding, f.include_mode, d.chars, d.path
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
                Candidate {
                    object_id: r.get(0)?,
                    file: r.get(1)?,
                    page: r.get::<_, i64>(2)? as usize,
                    heading: r.get(3)?,
                    text: r.get(4)?,
                    vector: from_blob(&r.get::<_, Vec<u8>>(5)?),
                },
                r.get::<_, Option<String>>(6)?,
                r.get::<_, i64>(7)?,
                r.get::<_, Option<String>>(8)?,
            ))
        });
        let Ok(rows) = rows else { continue };
        for (cand, mode, chars, path) in rows.flatten() {
            if scope.automatic {
                // A file from the linked folder is never sent whole, so it is
                // always searched, however short.
                let wanted = match mode.as_deref() {
                    Some(m) => m == "search",
                    None => path.is_some() || chars > INLINE_MAX_CHARS,
                };
                if !wanted {
                    continue;
                }
            }
            out.push(cand);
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
pub fn rank(cands: &[Candidate], query: &[f32], question: &str, k: usize, per_file: usize, min_score: f32) -> Vec<Hit> {
    const RRF_K: f32 = 60.0;
    let keyword = keyword_scores(cands, question);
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
    for &(f, i) in &scored {
        let n = per.entry(cands[i].file.as_str()).or_default();
        *n += 1;
        if *n <= per_file { first.push((f, i)) } else { rest.push((f, i)) }
    }
    let mut picked: Vec<(f32, usize)> = first.into_iter().take(k).collect();
    let room = k - picked.len();
    picked.extend(rest.into_iter().take(room));
    // The cap decides which pieces go in, not their order: best first, so
    // that when the prompt is short of room the weakest are the ones cut.
    picked.sort_by(|a, b| b.0.total_cmp(&a.0));
    picked
        .into_iter()
        .map(|(_, i)| &cands[i])
        .map(|c| Hit { n: 0, object_id: c.object_id.clone(), file: c.file.clone(), page: c.page, heading: c.heading.clone(), text: c.text.clone() })
        .collect()
}

/// Scores under this are left out. Measured with qwen3-embedding:0.6b and the
/// query instruction: see the R1 evidence in the spec.
pub const MIN_SCORE: f32 = 0.35;

/// The embedding model in use: the `embedding_model` setting, or the default.
pub fn embed_model(db: &Database) -> String {
    crate::core::ledger::setting(db, "embedding_model")
        .filter(|m| !m.trim().is_empty())
        .unwrap_or_else(|| crate::core::jobs::DEFAULT_EMBED_MODEL.to_string())
}

/// Whose documents a session can see: its project's, and its own.
pub fn owners_for_session(db: &Database, session_id: &str) -> Vec<String> {
    let mut owners = vec![session_id.to_string()];
    if let Some(p) = crate::core::ledger::project_for_session(db, session_id) {
        owners.push(p);
    }
    owners
}

/// The names of the ready documents a session can search, for the tools'
/// descriptions.
pub fn names_for_session(db: &Database, session_id: &str) -> Vec<String> {
    owners_for_session(db, session_id)
        .iter()
        .flat_map(|o| documents_of(db, o))
        .filter(|d| d.status == "ready")
        .map(|d| d.name)
        .collect()
}

/// How many of a session's documents are still being read, so not yet
/// searchable.
pub fn reading_for_session(db: &Database, session_id: &str) -> usize {
    owners_for_session(db, session_id)
        .iter()
        .flat_map(|o| documents_of(db, o))
        .filter(|d| d.status == "reading")
        .count()
}

/// The document list as the tools describe it. A linked folder can hold
/// hundreds of files, and every name costs prompt on every step.
pub fn names_for_prompt(names: &[String]) -> String {
    const SHOWN: usize = 40;
    let mut s = names.iter().take(SHOWN).cloned().collect::<Vec<_>>().join(", ");
    if names.len() > SHOWN {
        s.push_str(&format!(", and {} more", names.len() - SHOWN));
    }
    s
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
) -> Result<Option<Vec<Hit>>, String> {
    if question.trim().is_empty() {
        return Ok(None);
    }
    let owners = owners_for_session(db, session_id);
    let model = embed_model(db);
    let cands = candidates(db, &Scope { owners: &owners, embed_model: &model, automatic });
    if cands.is_empty() {
        return Ok(None);
    }
    let q = crate::core::jobs::embed(endpoint, &model, &[query_text(question)]).await?;
    let q = q.into_iter().next().ok_or("The embedding model returned nothing.")?;
    Ok(Some(rank(&cands, &q, question, k, k.div_ceil(2).max(1), MIN_SCORE)))
}

/// The passages of a workspace that are about any of these sentences, each one
/// once. The files that go into a chat whole are searched too.
pub async fn retrieve_all(db: &Database, workspace: &str, sentences: &[String], k: usize) -> Result<Vec<Hit>, String> {
    let (model, owners) = (embed_model(db), [workspace.to_string()]);
    let cands = candidates(db, &Scope { owners: &owners, embed_model: &model, automatic: false });
    if cands.is_empty() {
        return Err("This workspace has no files that can be searched. Add your files on its Sources tab first.".into());
    }
    let mut out: Vec<Hit> = Vec::new();
    for batch in sentences.chunks(EMBED_BATCH) {
        let texts: Vec<String> = batch.iter().map(|s| query_text(s)).collect();
        let vectors = crate::core::jobs::embed(&endpoint(db), &model, &texts).await?;
        for (s, v) in batch.iter().zip(&vectors) {
            for h in rank(&cands, v, s, k, k, MIN_SCORE) {
                if !out.iter().any(|o| o.object_id == h.object_id && o.page == h.page && o.text == h.text) {
                    out.push(h);
                }
            }
        }
    }
    Ok(out)
}

/// A file that goes into the prompt whole, as its sources: one for each page.
///
/// It used to be one source with lines such as `[page 4]` in its text, and the
/// model cited [4], a source nobody had (T9.101). Now a whole file looks like
/// the passages of a long one, and a mark leads to its page.
pub fn whole(object_id: &str, file: &str, text: &str) -> Vec<Hit> {
    pages_of(text)
        .into_iter()
        .map(|p| Hit { n: 0, object_id: object_id.into(), file: file.into(), page: p.number, heading: None, text: p.text.trim().to_string() })
        .collect()
}

/// The words of a source as the model reads them. Each line of a recording
/// starts with its time as "[0:37]", and the model copied that as its mark
/// (T9.101). Square brackets are for source numbers only.
pub fn words_for_model(h: &Hit) -> String {
    if !is_recording(&h.file) {
        return h.text.clone();
    }
    h.text
        .lines()
        .map(|l| match l.strip_prefix('[').and_then(|l| l.split_once(']')) {
            Some((at, said)) if at.chars().all(|c| c.is_ascii_digit() || c == ':') => format!("{}{}", at, said),
            _ => l.to_string(),
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// A source in the prompt: its number, where it is, and its words.
pub fn entry(h: &Hit) -> String {
    format!("[{}] {}\n{}\n", h.n, place(h), words_for_model(h))
}

/// Stands in a message where an attached file goes. The page writes the
/// message, and only the run knows the source numbers.
const ATTACHED: &str = "[[source:";

/// Put every file that is whole in a message in its place, with its source
/// numbers, as a workspace file has (T9.24). Without them the model still wrote
/// marks, and they led nowhere (T9.70). Gives back each number with its entry.
pub fn number_attachments(db: &Database, sources: &Sources, history: &mut [crate::core::run::ChatMessage]) -> Vec<(usize, String)> {
    let mut given = Vec::new();
    for m in history.iter_mut() {
        let mut parts = m.content.split(ATTACHED);
        let mut out = parts.next().unwrap_or_default().to_string();
        for part in parts {
            let Some((d, rest)) = part.split_once("]]").and_then(|(id, rest)| Some((document(db, id)?, rest))) else {
                out.push_str(ATTACHED);
                out.push_str(part);
                continue;
            };
            out.push_str(&format!("This file is here in full. {}\n", CITE_RULE));
            for mut h in whole(&d.object_id, &d.name, &attachment_text(db, &d.object_id)) {
                h.n = sources.add(h.clone());
                let entry = entry(&h);
                out.push('\n');
                out.push_str(&entry);
                given.push((h.n, entry));
            }
            out.push_str(rest);
        }
        m.content = out;
    }
    given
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
            "[\"{}\" has {} {}, too long to include whole. The passages that match each \
             question are added from it, and the search_documents tool can look up more.]",
            d.name, d.pages, if is_recording(&d.name) { "minutes of speech" } else { "pages" }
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
        .unwrap_or_else(|| crate::core::provider::ollama::HOME.to_string())
}

fn read_object_bytes(app: &tauri::AppHandle, id: &str) -> Result<Vec<u8>, String> {
    // One guard for the object store, in commands::objects, rather than a
    // second copy of the rule here that could drift from it.
    let path = crate::commands::objects::object_path(app, id)?;
    std::fs::read(path).map_err(|e| format!("Could not open the stored file: {}", e))
}

/// The project's linked folder, when it has one that exists.
pub fn folder_of(db: &Database, project_id: &str) -> Option<std::path::PathBuf> {
    let conn = db.conn.lock().ok()?;
    let root: String = conn
        .query_row("SELECT workspace_root FROM projects WHERE id = ?1", params![project_id], |r| r.get(0))
        .ok()?;
    std::fs::canonicalize(root.trim()).ok().filter(|p| p.is_dir())
}

/// The bytes of a document: from the linked folder for a folder file, else
/// from the object store.
pub(crate) fn source_bytes(app: &tauri::AppHandle, db: &Database, object_id: &str) -> Result<Vec<u8>, String> {
    let Some(d) = document(db, object_id) else { return read_object_bytes(app, object_id) };
    let Some(rel) = d.path else { return read_object_bytes(app, object_id) };
    let root = folder_of(db, &d.owner).ok_or("The workspace's folder is not there any more.")?;
    // The stored path came from our own walk, but it is checked again: a
    // folder file must never be read from outside its folder.
    let full = std::fs::canonicalize(root.join(&rel)).map_err(|_| format!("\"{}\" is not in the folder any more.", rel))?;
    if !full.starts_with(&root) {
        return Err("That file is outside the workspace's folder.".into());
    }
    std::fs::read(full).map_err(|e| format!("Could not open \"{}\": {}", rel, e))
}

/// The kinds of source the app opens in their own program. Anything else is
/// shown in its folder instead: opening a script would run it.
const VIEWABLE: [&str; 7] = ["pdf", "docx", "xlsx", "md", "txt", "csv", "m4a"];

fn viewable(path: &std::path::Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| VIEWABLE.iter().any(|k| e.eq_ignore_ascii_case(k)))
}

/// `file:///C:/a%20b.pdf#page=12`, which a browser opens at that page.
fn page_url(path: &std::path::Path, page: usize) -> Option<String> {
    let mut url = tauri::Url::from_file_path(path).ok()?;
    url.set_fragment(Some(&format!("page={}", page.max(1))));
    Some(url.into())
}

/// Open the file behind a source, a PDF at the page the passage is on (R1.26).
#[tauri::command]
pub async fn open_source(
    object_id: String,
    page: usize,
    app: tauri::AppHandle,
    db: tauri::State<'_, Database>,
) -> Result<(), String> {
    use tauri::Manager;
    let d = document(&db, &object_id).ok_or("This document is not in Anukri any more.")?;
    // Reading it first is the check: it refuses a file outside the folder.
    let bytes = source_bytes(&app, &db, &object_id)?;
    let path = match (&d.path, folder_of(&db, &d.owner)) {
        (Some(rel), Some(root)) => std::fs::canonicalize(root.join(rel)).map_err(|e| e.to_string())?,
        // A stored file has no name of its own, so its program gets a copy
        // that has one. A copy, so an edit there cannot change what was read.
        _ => {
            let name = std::path::Path::new(&d.name).file_name().ok_or("This document has no file name.")?;
            // Only the sound of a video is kept.
            let name = if is_recording(&d.name) { std::path::Path::new(name).with_extension("m4a") } else { name.into() };
            let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("opened").join(&object_id);
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let copy = dir.join(name);
            // Still open in its program: that copy is the same file.
            if let Err(e) = std::fs::write(&copy, &bytes) {
                if !copy.is_file() {
                    return Err(format!("Could not open the file: {}", e));
                }
            }
            copy
        }
    };
    // Windows writes a canonical path as \\?\C:\..., which other programs refuse.
    let plain = path.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    let plain = std::path::Path::new(&plain);

    if !viewable(plain) {
        return super::open::folder_of(plain);
    }
    #[cfg(windows)]
    if d.name.to_lowercase().ends_with(".pdf") {
        // Edge is on every Windows 11 computer and is the one that takes a page.
        if let Some(url) = page_url(plain, page) {
            if open::with_detached(url, "msedge").is_ok() {
                return Ok(());
            }
        }
    }
    super::open::file(plain)
}

/// How far the reading of a recording is, for the page that shows it.
#[derive(Clone, Serialize)]
struct Reading<'a> {
    object_id: &'a str,
    /// The sound is still being taken out of the file, before the listening.
    taking: bool,
    done: f64,
}

/// Tells the page how far it is, and stops when the document is gone: its
/// attachment was removed, or its workspace.
fn reading_on(app: &tauri::AppHandle, object_id: &str, taking: bool) -> impl Fn(f64) -> bool + Send + Sync + 'static {
    use tauri::{Emitter, Manager};
    let (app, id) = (app.clone(), object_id.to_string());
    let told = std::sync::Mutex::new(None::<std::time::Instant>);
    move |done| {
        let mut told = told.lock().unwrap_or_else(|e| e.into_inner());
        if told.is_some_and(|t| t.elapsed().as_millis() < 400) {
            return true;
        }
        *told = Some(std::time::Instant::now());
        let _ = app.emit("reading", Reading { object_id: &id, taking, done });
        document(&app.state::<Database>(), &id).is_some()
    }
}

/// Read a video or a recording the person added. Only its sound is kept: the
/// app does not look at the picture, and a video can be larger than the disk
/// has room for twice. `path` is the file they chose; without it, the file
/// came in pieces (`voice::recording_piece`).
#[tauri::command]
pub async fn read_recording(
    object_id: String,
    name: String,
    path: Option<String>,
    owner: Option<String>,
    app: tauri::AppHandle,
    db: tauri::State<'_, Database>,
) -> Result<DocumentRow, String> {
    let (from, ours) = super::voice::recording_at(&app, &object_id, &name, path.as_deref())?;
    let to = crate::commands::objects::object_path(&app, &object_id)?;
    mark_reading(&db, &object_id, &owner.clone().unwrap_or_default(), &name)?;
    let part = to.with_extension("m4a");
    let (go_on, src, dst) = (reading_on(&app, &object_id, true), from.clone(), part.clone());
    let kept = tauri::async_runtime::spawn_blocking(move || {
        super::sound::take(&src, &dst, super::sound::Kind::M4a, &go_on)
    })
    .await
    .map_err(|e| e.to_string())?;
    if ours {
        let _ = std::fs::remove_file(from);
    }
    if let Err(e) = kept {
        mark_failed(&db, &object_id, &e);
        return Err(e);
    }
    // Removed in the meantime: do not leave its sound behind.
    if document(&db, &object_id).is_none() {
        let _ = std::fs::remove_file(part);
        return Err(super::sound::STOPPED.into());
    }
    std::fs::rename(part, to).map_err(|e| format!("The sound could not be saved: {}", e))?;
    index_document(object_id, name, owner, app, db).await
}

async fn read_and_embed(app: &tauri::AppHandle, db: &Database, object_id: &str, name: &str) -> Result<(), String> {
    if is_recording(name) {
        let kept = crate::commands::objects::object_path(app, object_id)?;
        if !kept.is_file() {
            return Err("The sound of this file was not saved. Add the file again.".into());
        }
        let pages = super::voice::listen(app, &kept, reading_on(app, object_id, false)).await?;
        return embed_and_store(db, object_id, name, &pages).await;
    }
    let bytes = source_bytes(app, db, object_id)?;
    let n = name.to_string();
    // No text in a PDF: its pages may be pictures of text.
    let (read, scans) = tauri::async_runtime::spawn_blocking(move || {
        let read = extract(&n, &bytes);
        let scans = if read.is_err() && ext_of(&n) == "pdf" { scanned_pages(&bytes) } else { vec![] };
        (read, scans)
    })
    .await
    .map_err(|e| e.to_string())?;
    let pages = if scans.is_empty() { read? } else { read_scan(db, name, scans).await? };
    embed_and_store(db, object_id, name, &pages).await
}

async fn embed_and_store(db: &Database, object_id: &str, name: &str, pages: &[Page]) -> Result<(), String> {
    let ep = endpoint(db);
    let pieces = chunk(pages);
    let model = embed_model(db);
    let mut vectors = Vec::with_capacity(pieces.len());
    for batch in pieces.chunks(EMBED_BATCH) {
        let texts: Vec<String> = batch.iter().map(|c| embed_text(name, c)).collect();
        vectors.extend(crate::core::jobs::embed(&ep, &model, &texts).await?);
    }
    if vectors.len() != pieces.len() {
        return Err("The embedding model returned the wrong number of results.".into());
    }
    store(db, object_id, pages, &pieces, &vectors, &model)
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
    let whole = document(&db, &object_id).is_some_and(|d| d.status == "ready" && d.chars <= INLINE_MAX_CHARS);
    Ok(if whole { format!("{}{}]]", ATTACHED, object_id) } else { attachment_text(&db, &object_id) })
}

// ── reading pages and finding exact text ─────────────────────────────────────

/// A document's pages again, from the text `store` saved. A format without
/// pages comes back as one page 0.
pub fn pages_of(text: &str) -> Vec<Page> {
    let Some(rest) = text.strip_prefix("[page ") else {
        return vec![Page { number: 0, text: text.to_string() }];
    };
    rest.split("\n\n[page ")
        .filter_map(|part| {
            let (num, body) = part.split_once("]\n")?;
            Some(Page { number: num.parse().ok()?, text: body.to_string() })
        })
        .collect()
}

/// A document without pages is read in parts of about this size, so one
/// call never takes more than a few thousand tokens.
pub const PART_CHARS: usize = 6000;

/// Cut a page-less text into parts at good places, for reading in turns.
pub fn parts_of(text: &str) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut start = 0;
    while start < chars.len() {
        let hard = (start + PART_CHARS).min(chars.len());
        let end = if hard == chars.len() { hard } else { best_break(&chars, start, hard) };
        out.push(chars[start..end].iter().collect::<String>());
        start = end;
    }
    out
}

/// A ready document a session can see, found by the name the model gave:
/// exact, then any case, then by its file name alone for a folder file.
pub fn find_document(db: &Database, owners: &[String], name: &str) -> Option<(DocumentRow, String)> {
    let want = name.trim().replace('\\', "/").to_lowercase();
    let docs: Vec<DocumentRow> =
        owners.iter().flat_map(|o| documents_of(db, o)).filter(|d| d.status == "ready").collect();
    let d = docs
        .iter()
        .find(|d| d.name == name.trim())
        .or_else(|| docs.iter().find(|d| d.name.to_lowercase() == want))
        .or_else(|| docs.iter().find(|d| d.name.to_lowercase().rsplit('/').next() == Some(want.as_str())))?
        .clone();
    let conn = db.conn.lock().ok()?;
    let text = conn
        .query_row("SELECT text FROM documents WHERE object_id = ?1", params![d.object_id], |r| r.get(0))
        .ok()?;
    Some((d, text))
}

/// Pages (or parts) holding `needle`, in any case, with the text around the
/// first place it occurs. Returns up to `limit` and the total count.
pub fn find_exact(db: &Database, owners: &[String], needle: &str, limit: usize) -> (Vec<Hit>, usize) {
    let needle = needle.trim().to_lowercase();
    if needle.chars().count() < 2 {
        return (vec![], 0);
    }
    let mut found: Vec<Hit> = Vec::new();
    let mut total = 0;
    for owner in owners {
        let rows: Vec<(String, String, String)> = {
            let Ok(conn) = db.conn.lock() else { return (vec![], 0) };
            let Ok(mut stmt) = conn.prepare(
                "SELECT object_id, name, text FROM documents WHERE owner = ?1 AND status = 'ready' ORDER BY name",
            ) else {
                return (vec![], 0);
            };
            stmt.query_map(params![owner], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .map(|rows| rows.flatten().collect())
                .unwrap_or_default()
        };
        for (object_id, file, text) in rows {
            let pages = pages_of(&text);
            let paged = pages.first().is_some_and(|p| p.number > 0);
            let units: Vec<(usize, Option<String>, String)> = if paged {
                pages.into_iter().map(|p| (p.number, None, p.text)).collect()
            } else {
                let parts = parts_of(&text);
                let n = parts.len();
                parts.into_iter().enumerate().map(|(i, t)| (0, (n > 1).then(|| format!("part {} of {}", i + 1, n)), t)).collect()
            };
            for (page, heading, body) in units {
                let lower = body.to_lowercase();
                let Some(at) = lower.find(&needle) else { continue };
                total += 1;
                if found.len() >= limit {
                    continue;
                }
                // Lowercasing can change byte lengths, so the snippet is cut
                // from the lowercased text's char position, mapped back.
                let at_char = lower[..at].chars().count();
                let chars: Vec<char> = body.chars().collect();
                let from = at_char.saturating_sub(300);
                let to = (at_char + needle.chars().count() + 300).min(chars.len());
                let mut snippet: String = chars[from.min(chars.len())..to].iter().collect();
                if from > 0 {
                    snippet = format!("…{}", snippet.trim_start());
                }
                if to < chars.len() {
                    snippet = format!("{}…", snippet.trim_end());
                }
                found.push(Hit { n: 0, object_id: object_id.clone(), file: file.clone(), page, heading, text: snippet });
            }
        }
    }
    (found, total)
}

// ── the linked folder ────────────────────────────────────────────────────────

/// Bigger files are skipped: a PDF past this is a scan or a drawing set,
/// neither of which has text to read.
const MAX_FILE_BYTES: u64 = 200 * 1024 * 1024;
/// A folder past this many readable files is probably the wrong folder.
const MAX_FOLDER_FILES: usize = 3000;

/// The readable files under `root`: (path relative to it, size, mtime).
/// Hidden folders and the usual build folders are skipped; links are not
/// followed, so the walk cannot leave the folder.
fn walk(root: &std::path::Path) -> Vec<(String, u64, i64)> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() || name.starts_with('.') || name.starts_with("~$") {
                continue;
            }
            if ft.is_dir() {
                if !crate::core::tools::is_skipped(&name) {
                    stack.push(e.path());
                }
                continue;
            }
            if !EXTENSIONS.contains(&ext_of(&name).as_str()) {
                continue;
            }
            let Ok(meta) = e.metadata() else { continue };
            if meta.len() == 0 || meta.len() > MAX_FILE_BYTES {
                continue;
            }
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            let rel = e.path().strip_prefix(root).map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or(name);
            out.push((rel, meta.len(), mtime));
            if out.len() >= MAX_FOLDER_FILES {
                return out;
            }
        }
    }
    out.sort();
    out
}

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct SyncReport {
    /// Files new to the app, now being read.
    pub added: usize,
    /// Files changed since they were read, now being read again.
    pub changed: usize,
    /// Files gone from the folder, removed from the app.
    pub removed: usize,
    /// Readable files in the folder.
    pub files: usize,
    /// True when the folder holds more readable files than are taken.
    pub capped: bool,
    /// True when a sync of this project was already running, so nothing was done.
    pub busy: bool,
}

/// Compare the folder with what was read from it. Gone files are deleted;
/// new and changed ones are marked "reading" and returned to be read.
/// A file left "reading" by a sync the app was closed during is read again.
fn plan_sync(db: &Database, project_id: &str, root: &std::path::Path) -> Result<(SyncReport, Vec<(String, String)>), String> {
    let files = walk(root);
    let mut report = SyncReport { files: files.len(), capped: files.len() >= MAX_FOLDER_FILES, ..Default::default() };
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut known: std::collections::HashMap<String, (String, i64, i64, String)> = {
        let mut stmt = conn
            .prepare("SELECT path, object_id, mtime, size, status FROM documents WHERE owner = ?1 AND path IS NOT NULL")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![project_id], |r| {
                Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get::<_, Option<i64>>(2)?.unwrap_or(0), r.get::<_, Option<i64>>(3)?.unwrap_or(0), r.get(4)?)))
            })
            .map_err(|e| e.to_string())?;
        rows.flatten().collect()
    };
    let now = crate::core::now_rfc3339();
    let mut to_read = Vec::new();
    for (rel, size, mtime) in files {
        match known.remove(&rel) {
            Some((_, m, s, status)) if m == mtime && s == size as i64 && status != "reading" => {}
            Some((id, ..)) => {
                conn.execute(
                    "UPDATE documents SET status = 'reading', error = NULL, mtime = ?2, size = ?3, updated_at = ?4 WHERE object_id = ?1",
                    params![id, mtime, size as i64, now],
                )
                .map_err(|e| e.to_string())?;
                report.changed += 1;
                to_read.push((id, rel));
            }
            None => {
                let id = format!("dir-{}", uuid::Uuid::new_v4());
                conn.execute(
                    "INSERT INTO documents (object_id, owner, name, status, path, mtime, size, created_at, updated_at)
                     VALUES (?1, ?2, ?3, 'reading', ?3, ?4, ?5, ?6, ?6)",
                    params![id, project_id, rel, mtime, size as i64, now],
                )
                .map_err(|e| e.to_string())?;
                report.added += 1;
                to_read.push((id, rel));
            }
        }
    }
    // A capped walk did not see every file, so it cannot tell gone from unseen.
    if !report.capped {
        for (_, (id, ..)) in known {
            conn.execute("DELETE FROM documents WHERE object_id = ?1", params![id]).map_err(|e| e.to_string())?;
            report.removed += 1;
        }
    }
    Ok((report, to_read))
}

/// Projects with a sync running, so a second click does not read every file
/// twice.
static SYNCING: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// Bring a project's documents in line with its linked folder: read new and
/// changed files, drop gone ones. Returns at once; the reading goes on in
/// the background, and each file's status shows how far it is. With no
/// folder linked, every folder document of the project is removed.
#[tauri::command]
pub async fn sync_folder(project_id: String, app: tauri::AppHandle, db: tauri::State<'_, Database>) -> Result<SyncReport, String> {
    {
        let mut busy = SYNCING.lock().unwrap_or_else(|e| e.into_inner());
        if busy.contains(&project_id) {
            return Ok(SyncReport { busy: true, ..Default::default() });
        }
        busy.push(project_id.clone());
    }
    let done = |id: &str| SYNCING.lock().unwrap_or_else(|e| e.into_inner()).retain(|p| p != id);

    let Some(root) = folder_of(&db, &project_id) else {
        let removed = db
            .conn
            .lock()
            .map_err(|e| e.to_string())?
            .execute("DELETE FROM documents WHERE owner = ?1 AND path IS NOT NULL", params![project_id])
            .map_err(|e| e.to_string())?;
        done(&project_id);
        return Ok(SyncReport { removed, ..Default::default() });
    };
    let (report, to_read) = match plan_sync(&db, &project_id, &root) {
        Ok(r) => r,
        Err(e) => {
            done(&project_id);
            return Err(e);
        }
    };
    tauri::async_runtime::spawn(async move {
        use tauri::Manager;
        let db = app.state::<Database>();
        for (id, name) in to_read {
            if let Err(e) = read_and_embed(&app, &db, &id, &name).await {
                mark_failed(&db, &id, &e);
            }
        }
        SYNCING.lock().unwrap_or_else(|e| e.into_inner()).retain(|p| p != &project_id);
    });
    Ok(report)
}

/// Sync every project that has a linked folder, at start-up, so files added
/// while the app was closed are found without anyone asking.
pub fn sync_all_folders(app: &tauri::AppHandle) {
    use tauri::Manager;
    let ids: Vec<String> = {
        let db = app.state::<Database>();
        let Ok(conn) = db.conn.lock() else { return };
        let Ok(mut stmt) = conn.prepare("SELECT id FROM projects WHERE workspace_root IS NOT NULL AND workspace_root != ''") else {
            return;
        };
        stmt.query_map([], |r| r.get(0)).map(|rows| rows.flatten().collect()).unwrap_or_default()
    };
    for id in ids {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let db = app.state::<Database>();
            if let Err(e) = sync_folder(id, app.clone(), db).await {
                eprintln!("[docs] folder sync failed: {}", e);
            }
        });
    }
}

#[cfg(test)]
fn search(db: &Database, scope: &Scope, query: &[f32], k: usize, per_file: usize, min_score: f32) -> Vec<Hit> {
    rank(&candidates(db, scope), query, "", k, per_file, min_score)
}

/// How the model is told to cite, in the prompt and in every tool result.
/// Small models list an old and a new value side by side and leave the choice
/// to the person, so the last sentence says which one counts (T9.75).
pub const CITE_RULE: &str = "After each fact you take from a passage, put its source number in \
     square brackets, like [2] or [2][5]. Use only source numbers you were given; never make one up. \
     If a newer and an older version of a document disagree, answer with the newer one first, and then \
     say that the older one differs.";

/// Render numbered hits for the prompt, each with where it came from.
pub fn render(hits: &[Hit]) -> String {
    let mut out = format!(
        "# From the documents\nThese passages were found by searching the documents for the \
         question. Answer from them when they are relevant. {} If they do not answer the \
         question, say so, or look further with the document tools, instead of guessing.\n",
        CITE_RULE
    );
    for h in hits {
        out.push('\n');
        out.push_str(&entry(h));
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
    fn each_page_of_a_whole_attachment_gets_a_number_that_leads_to_it() {
        // T9.101. The file was one source with "[page 4]" in its text, and the
        // model wrote [4] for it, or copied the "[1:01]" of a recording.
        let d = seeded();
        for (id, name, pages) in [
            ("o1", "talk.mp4", [page(1, "[0:00] Hello.\n[0:37] A pencil."), page(2, "[1:01] The valve.")]),
            ("o2", "rent.pdf", [page(1, "The rent."), page(4, "Cats are allowed [see 2].")]),
        ] {
            mark_reading(&d, id, "s", name).unwrap();
            store(&d, id, &pages, &[], &[], "m").unwrap();
        }
        let msg = |c: &str| crate::core::run::ChatMessage::new("user", c);
        let mut h = vec![
            msg("Who?\n\n--- Attachment: talk.mp4 ---\n[[source:o1]]\n\n--- Attachment: rent.pdf ---\n[[source:o2]]"),
            msg("I typed [[source:x]] and [[source:"),
        ];
        let s = Sources::default();
        let given = number_attachments(&d, &s, &mut h);
        let text = &h[0].content;
        assert_eq!(given.iter().map(|(n, _)| *n).collect::<Vec<_>>(), [1, 2, 3, 4]);
        assert!(given.iter().all(|(_, entry)| text.contains(entry)), "{}", text);
        assert!(text.contains("---\nThis file is here in full."), "{}", text);
        assert!(text.contains("\n[1] talk.mp4, from 0:00\n0:00 Hello.\n0:37 A pencil.\n\n[2] talk.mp4, from 1:00\n1:01 The valve.\n"), "{}", text);
        assert!(text.contains("\n[4] rent.pdf, p. 4\nCats are allowed [see 2].\n"), "{}", text);
        assert!(!text.contains("[page ") && !text.contains("[0:"), "only source numbers look like source numbers: {}", text);
        assert_eq!(h[1].content, "I typed [[source:x]] and [[source:");
        // The person sees the times as they were read, and the player needs them.
        assert_eq!(s.all()[0].text, "[0:00] Hello.\n[0:37] A pencil.");
        assert_eq!(number_attachments(&d, &s, &mut [msg("[[source:o2]]")])[1].0, 4, "the next question keeps the numbers");

        // What did not go into the prompt cannot be cited.
        s.forget_left_out(&given, &h);
        assert_eq!(s.all().len(), 4);
        s.forget_left_out(&given, &h[1..]);
        assert!(s.all().is_empty());
    }

    #[test]
    fn a_file_without_pages_is_one_source() {
        let w = whole("o", "notes.md", "# Notes\n\nAll of it.");
        assert_eq!((w.len(), w[0].page, w[0].text.as_str()), (1, 0, "# Notes\n\nAll of it."));
        assert_eq!(entry(&w[0]), "[0] notes.md\n# Notes\n\nAll of it.\n");
    }

    #[test]
    fn a_place_in_a_recording_is_a_time() {
        let at = |file: &str, page| place(&Hit { n: 1, object_id: "o".into(), file: file.into(), page, heading: None, text: String::new() });
        assert_eq!(at("talk.MP4", 1), "talk.MP4, from 0:00");
        assert_eq!(at("talk.mp4", 63), "talk.mp4, from 1:02:00");
        assert_eq!(at("talk.pdf", 63), "talk.pdf, p. 63");
    }

    #[test]
    fn only_documents_are_opened_and_a_pdf_at_its_page() {
        use std::path::Path;
        for ok in ["a.pdf", "a.DOCX", "notes.md", "talk.m4a"] {
            assert!(viewable(Path::new(ok)), "{ok}");
        }
        for script in ["a.py", "a.js", "a.bat", "a.pdf.exe", "a"] {
            assert!(!viewable(Path::new(script)), "{script} would run");
        }
        #[cfg(windows)]
        assert_eq!(page_url(Path::new(r"C:\my docs\a#1.pdf"), 12).unwrap(), "file:///C:/my%20docs/a%231.pdf#page=12");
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
        assert_eq!(c.last().unwrap(), &Chunk { page: 4, heading: None, text: "Short page.".into() });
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
        let c = |t: &str, p| Chunk { page: p, heading: None, text: t.into() };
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
        Candidate { object_id: "o".into(), file: "m.pdf".into(), page: 1, heading: None, text: text.into(), vector: v.to_vec() }
    }

    #[test]
    fn a_rare_word_finds_a_piece_that_meaning_alone_ranks_low() {
        // Most pieces talk about valves and sit close to the query in meaning;
        // the one with the answer is the only one that says "relief".
        let mut cands: Vec<Candidate> = (0..8).map(|i| cand(&format!("control valve step {}", i), [1.0, 0.0])).collect();
        cands.push(cand("the main relief valve is set to 330 bar", [0.6, 0.8]));
        let hits = rank(&cands, &[1.0, 0.0], "setting of the main relief valve", 3, 3, 0.35);
        assert!(hits.iter().any(|h| h.text.contains("330 bar")), "{:?}", hits);
    }

    #[test]
    fn part_numbers_stay_one_word() {
        assert_eq!(words("Kit HK-7731, (spare)."), vec!["kit", "hk-7731", "spare"]);
    }

    #[test]
    fn a_strong_piece_held_back_by_the_file_cap_still_comes_first() {
        // Two manual pieces fill its cap of 2; the third, still far better
        // than the note, gets in on leftover room. It must not be placed
        // after the note, where a short prompt would cut it first.
        let mut cands = vec![
            cand("relief A", [1.0, 0.0]),
            cand("relief B", [1.0, 0.0]),
            cand("the relief valve is set to 330 bar after the yearly service check", [0.95, 0.3]),
        ];
        let mut note = cand("unrelated note", [0.6, 0.6]);
        note.file = "notes.txt".into();
        cands.push(note);
        // Off-topic pieces, so "relief" is a rare word.
        for i in 0..10 {
            let mut f = cand(&format!("filler {}", i), [0.0, 1.0]);
            f.file = "filler.txt".into();
            cands.push(f);
        }
        let hits = rank(&cands, &[1.0, 0.0], "relief", 4, 2, 0.35);
        let order: Vec<&str> = hits.iter().map(|h| h.text.as_str()).collect();
        let valve = order.iter().position(|t| t.contains("330 bar")).unwrap();
        let note = order.iter().position(|t| *t == "unrelated note").unwrap();
        assert!(valve < note, "{:?}", order);
    }

    #[test]
    fn common_words_alone_match_nothing() {
        // "the" and "valve" are everywhere, so they say nothing; with no close
        // meaning either, an off-topic question gets no pieces at all.
        let cands: Vec<Candidate> = (0..8).map(|i| cand(&format!("the valve step {}", i), [0.0, 1.0])).collect();
        assert!(rank(&cands, &[1.0, 0.0], "what is the valve of France", 5, 5, 0.35).is_empty());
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
        let dir = std::env::temp_dir().join(format!("anukri-discard-{}", std::process::id()));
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

    fn hit(object_id: &str, file: &str, page: usize, heading: Option<&str>, text: &str) -> Hit {
        Hit { n: 0, object_id: object_id.into(), file: file.into(), page, heading: heading.map(Into::into), text: text.into() }
    }

    #[test]
    fn rendered_hits_carry_their_number_and_place() {
        let mut a = hit("oa", "a.pdf", 12, Some("4.2 Main relief valve"), "T");
        a.n = 1;
        let mut b = hit("ob", "b.docx", 0, None, "U");
        b.n = 2;
        let r = render(&[a, b]);
        assert!(r.contains("[1] a.pdf, p. 12, 4.2 Main relief valve\nT"), "{}", r);
        assert!(r.contains("[2] b.docx\nU"), "{}", r);
        assert!(r.contains("square brackets"), "the model is told how to cite");
        let said = render(&[hit("oc", "talk.m4a", 2, None, "[1:07] Bring a pencil.")]);
        assert!(said.contains("talk.m4a, from 1:00\n1:07 Bring a pencil."), "only a source number has brackets: {}", said);
    }

    #[test]
    fn headings_are_found_and_list_items_are_not() {
        assert_eq!(heading_of("## Safety").as_deref(), Some("Safety"));
        assert_eq!(heading_of("4.2 Main relief valve").as_deref(), Some("4.2 Main relief valve"));
        assert_eq!(heading_of("7 Maintenance").as_deref(), Some("7 Maintenance"));
        for not in ["2. Let the oil cool", "330 bar", "12 ms response time", "2026 Annual Report",
                    "4.2 The valve opens when the pressure rises.", "Plain text line"] {
            assert_eq!(heading_of(not), None, "{}", not);
        }
    }

    #[test]
    fn a_piece_knows_its_section_across_pages() {
        let p1 = format!("3 Hydraulics\n{}\n4.2 Main relief valve\nSet to 330 bar.", "Pumps. ".repeat(400));
        let c = chunk(&[page(1, &p1), page(2, "Check it every week.")]);
        assert_eq!(c[0].heading.as_deref(), Some("3 Hydraulics"));
        let valve = c.iter().find(|x| x.text.contains("330 bar")).unwrap();
        assert!(valve.text.starts_with("4.2") || valve.heading.as_deref() == Some("3 Hydraulics"));
        assert_eq!(c.last().unwrap().heading.as_deref(), Some("4.2 Main relief valve"), "runs on to the next page");
        assert_eq!(embed_text("m.pdf", c.last().unwrap()), "m.pdf > 4.2 Main relief valve\nCheck it every week.");
    }

    #[test]
    fn sources_number_once_and_forget_what_was_cut() {
        let s = Sources::default();
        assert_eq!(s.add(hit("a", "a.pdf", 1, None, "x")), 1);
        assert_eq!(s.add(hit("a", "a.pdf", 2, None, "y")), 2);
        assert_eq!(s.add(hit("a", "a.pdf", 1, None, "x")), 1, "the same passage keeps its number");
        assert_eq!(s.add(hit("b", "b.pdf", 1, None, "z")), 3);
        s.forget(3);
        let saved: Vec<Hit> = serde_json::from_str(&s.to_json("", true).unwrap()).unwrap();
        assert_eq!(saved.iter().map(|h| (h.n, h.page)).collect::<Vec<_>>(), [(1, 1), (2, 2)]);
        assert!(Sources::default().to_json("See [1].", true).is_none());
    }

    #[test]
    fn a_number_nobody_saw_is_used_again() {
        let s = Sources::default();
        for n in 1..=5 {
            s.add(hit("a", "a.pdf", n, None, &format!("page {n}")));
        }
        (3..=5).for_each(|n| s.forget(n));
        assert_eq!(s.add(hit("b", "b.pdf", 1, None, "z")), 3, "two long files must not burn a number for each page");
    }

    #[test]
    fn a_step_in_the_middle_saves_only_what_is_new() {
        let s = Sources::default();
        let pages = |json: Option<String>| serde_json::from_str::<Vec<Hit>>(&json.unwrap_or("[]".into())).unwrap().iter().map(|h| h.n).collect::<Vec<_>>();
        s.add(hit("a", "a.pdf", 1, None, "x"));
        assert_eq!(pages(s.to_json("", false)), [1]);
        s.add(hit("a", "a.pdf", 2, None, "y"));
        s.add(hit("a", "a.pdf", 3, None, "z"));
        assert_eq!(pages(s.to_json("As [1] says", false)), [1, 2, 3], "and the ones it points to");
        assert_eq!(pages(s.to_json("", false)), [0; 0]);
        assert_eq!(pages(s.to_json("The answer", true)), [1, 2, 3], "the answer has them all");
    }

    #[test]
    fn numbers_go_on_from_the_answers_before() {
        let numbered = |n, text| Hit { n, ..hit("a", "a.pdf", n, None, text) };
        let s = Sources::default();
        // The newest answer first; the older one used 1 for something else.
        s.go_on_from(vec![vec![numbered(1, "new one"), numbered(2, "two")], vec![numbered(1, "old one")]]);
        assert!(s.to_json("No mark.", true).is_none(), "an answer keeps only what it points to");
        let saved: Vec<Hit> = serde_json::from_str(&s.to_json("It is so [1].", true).unwrap()).unwrap();
        assert_eq!((saved.len(), saved[0].text.as_str()), (1, "new one"));
        assert_eq!(s.add(hit("a", "a.pdf", 2, None, "two")), 2, "found again, it keeps its number");
        assert_eq!(s.add(hit("a", "a.pdf", 9, None, "three")), 3, "a new one never takes a number that was used");
    }

    #[test]
    fn stored_text_splits_back_into_pages() {
        let d = seeded();
        let pages = [page(1, "first"), page(2, "second\n\nmore")];
        store(&d, "oa", &pages, &[], &[], "m").unwrap();
        let (_, text) = find_document(&d, &["p".into()], "A.PDF").unwrap();
        assert_eq!(pages_of(&text), pages.to_vec());
        assert_eq!(pages_of("no pages here"), vec![page(0, "no pages here")]);
        let parts = parts_of(&"word ".repeat(3000));
        assert!(parts.len() == 3 && parts.iter().all(|p| p.chars().count() <= PART_CHARS));
        assert_eq!(parts.concat(), "word ".repeat(3000), "parts lose nothing");
    }

    #[test]
    fn exact_search_finds_every_page_in_any_case() {
        let d = seeded();
        store(&d, "oa", &[page(1, "Order kit HK-7731 now."), page(2, "nothing"), page(3, "hk-7731 again")], &[], &[], "m").unwrap();
        let (hits, total) = find_exact(&d, &["p".into()], "HK-7731", 10);
        assert_eq!(total, 2);
        assert_eq!(hits.iter().map(|h| h.page).collect::<Vec<_>>(), vec![1, 3]);
        assert!(hits[0].text.contains("HK-7731"), "the original case is shown");
        assert_eq!(find_exact(&d, &["p".into()], "HK-7731", 1).0.len(), 1, "capped, total still counted");
        assert_eq!(find_exact(&d, &["p".into()], "x", 10).1, 0, "one letter is too short");
    }

    #[test]
    fn a_folder_sync_adds_skips_rereads_and_removes() {
        let d = seeded();
        let root = std::env::temp_dir().join(format!("anukri-folder-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("sub")).unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::write(root.join("a.txt"), "alpha").unwrap();
        std::fs::write(root.join("sub/b.md"), "beta").unwrap();
        std::fs::write(root.join("movie.mp4"), "x").unwrap();
        std::fs::write(root.join(".git/c.txt"), "hidden").unwrap();
        let root = std::fs::canonicalize(&root).unwrap();

        let (r, read) = plan_sync(&d, "p", &root).unwrap();
        assert_eq!((r.added, r.changed, r.removed, r.files), (2, 0, 0, 2), "{:?}", r);
        let names: Vec<&str> = read.iter().map(|(_, n)| n.as_str()).collect();
        assert_eq!(names, vec!["a.txt", "sub/b.md"]);
        // Read: mark them ready.
        for (id, _) in &read {
            store(&d, id, &[page(0, "t")], &[], &[], "m").unwrap();
        }
        let (r, read) = plan_sync(&d, "p", &root).unwrap();
        assert_eq!((r.added, r.changed, r.removed, read.len()), (0, 0, 0, 0), "unchanged files are left alone");

        std::fs::write(root.join("a.txt"), "alpha, longer now").unwrap();
        std::fs::remove_file(root.join("sub/b.md")).unwrap();
        let (r, read) = plan_sync(&d, "p", &root).unwrap();
        assert_eq!((r.added, r.changed, r.removed), (0, 1, 1), "{:?}", r);
        assert_eq!(read[0].1, "a.txt");
        let folder_docs: Vec<DocumentRow> = documents_of(&d, "p").into_iter().filter(|x| x.path.is_some()).collect();
        assert_eq!(folder_docs.len(), 1);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_short_folder_file_is_still_searched_automatically() {
        let d = seeded();
        d.conn.lock().unwrap().execute(
            "INSERT INTO documents (object_id, owner, name, status, path, created_at, updated_at)
             VALUES ('dir-1', 'p', 'notes.txt', 'reading', 'notes.txt', '', '')", []).unwrap();
        store(&d, "dir-1", &[page(0, "x")], &[Chunk { page: 0, heading: None, text: "folder pumps".into() }], &[vec![1.0, 0.0]], "m").unwrap();
        let owners = vec!["p".to_string()];
        let hits = search(&d, &Scope { owners: &owners, embed_model: "m", automatic: true }, &[1.0, 0.0], 10, 10, 0.5);
        assert!(hits.iter().any(|h| h.text == "folder pumps" && h.object_id == "dir-1"), "{:?}", hits);
    }
}
