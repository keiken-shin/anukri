//! Saving an answer as a Word document.
//!
//! Release R1.5. The team writes technical documents from their sources, and
//! Word is where those documents go next. The model answers in Markdown, so
//! this turns Markdown into a real .docx: Word headings (so the navigation
//! pane and a table of contents work), lists, tables with a header row, code
//! in a fixed-width font, and links that can be clicked.
//!
//! The file is written by hand from the Office Open XML parts, the same way
//! `docs.rs` reads them: a zip with a handful of XML files. No Office install
//! is needed to make one.

use pulldown_cmark::{Alignment, Event, HeadingLevel, Options, Parser, Tag, TagEnd};
use std::fmt::Write as _;
use std::io::Write as _;

/// Text inside XML: escaped, and stripped of the control characters XML 1.0
/// does not allow, which a model can emit and which make Word refuse the file.
fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\t' | '\n' | '\r' => out.push(c),
            c if (c as u32) < 0x20 => {}
            c => out.push(c),
        }
    }
    out
}

#[derive(Default, Clone, Copy)]
struct Fmt {
    bold: bool,
    italic: bool,
    strike: bool,
    code: bool,
    sup: bool,
    sub: bool,
    link: bool,
    math: bool,
}

struct Cell {
    xml: String,
    align: Alignment,
}

#[derive(Default)]
struct Writer {
    /// Finished block XML: paragraphs and tables.
    body: String,
    /// The paragraph being built: its properties, then its runs.
    para: Option<(String, String)>,
    fmt: Fmt,
    /// One entry per open list: `Some(next number)` when ordered.
    lists: Vec<Option<u64>>,
    /// The list prefix the next paragraph opens with, set by an item.
    pending_item: bool,
    quote: usize,
    in_code: bool,
    heading: Option<usize>,
    /// Table state: column alignments, the row's cells, whether in the head.
    table: Option<Vec<Alignment>>,
    rows: Vec<(bool, Vec<Cell>)>,
    in_head: bool,
    cell: Option<Cell>,
    /// External links, in order: relationship ids rId10, rId11, ...
    links: Vec<String>,
    last_was_table: bool,
}

const LINK_REL_BASE: usize = 10;

impl Writer {
    fn ensure_para(&mut self) {
        if self.para.is_some() {
            return;
        }
        // Word wants the children of <w:pPr> in schema order:
        // pStyle, tabs, spacing, ind, jc.
        let style = if let Some(level) = self.heading {
            format!("Heading{}", level.min(4))
        } else if self.in_code {
            "Code".into()
        } else if self.cell.is_some() {
            "TableText".into()
        } else if self.quote > 0 {
            "Quote".into()
        } else {
            String::new()
        };
        let in_cell = self.cell.is_some();
        let depth = if in_cell { 0 } else { self.lists.len() };
        let left = 360 + 360 * depth;

        let mut ppr = String::new();
        if !style.is_empty() {
            let _ = write!(ppr, r#"<w:pStyle w:val="{}"/>"#, style);
        }
        if depth > 0 && self.pending_item {
            let _ = write!(ppr, r#"<w:tabs><w:tab w:val="left" w:pos="{}"/></w:tabs>"#, left);
        }
        // A list reads as one block, and text right after a table needs air.
        match (depth > 0, self.last_was_table && !in_cell) {
            (true, true) => ppr.push_str(r#"<w:spacing w:before="160" w:after="60"/>"#),
            (true, false) => ppr.push_str(r#"<w:spacing w:after="60"/>"#),
            (false, true) => ppr.push_str(r#"<w:spacing w:before="160"/>"#),
            _ => {}
        }
        if depth > 0 {
            if self.pending_item {
                let _ = write!(ppr, r#"<w:ind w:left="{}" w:hanging="360"/>"#, left);
            } else {
                let _ = write!(ppr, r#"<w:ind w:left="{}"/>"#, left);
            }
        }
        let jc = match self.cell.as_ref().map(|c| c.align) {
            Some(Alignment::Center) => Some("center"),
            Some(Alignment::Right) => Some("right"),
            _ => None,
        };
        if let Some(jc) = jc {
            let _ = write!(ppr, r#"<w:jc w:val="{}"/>"#, jc);
        }
        let mut runs = String::new();
        if self.pending_item {
            self.pending_item = false;
            let marker = match self.lists.last_mut() {
                Some(Some(n)) => {
                    let m = format!("{}.", n);
                    *n += 1;
                    m
                }
                _ => ["\u{2022}", "\u{25E6}", "\u{25AA}"][(depth.max(1) - 1) % 3].to_string(),
            };
            let _ = write!(runs, r#"<w:r><w:t>{}</w:t></w:r><w:r><w:tab/></w:r>"#, esc(&marker));
        }
        self.para = Some((ppr, runs));
    }

    fn close_para(&mut self) {
        let Some((ppr, runs)) = self.para.take() else { return };
        let xml = format!("<w:p><w:pPr>{}</w:pPr>{}</w:p>", ppr, runs);
        match self.cell.as_mut() {
            Some(c) => c.xml.push_str(&xml),
            None => {
                self.body.push_str(&xml);
                self.last_was_table = false;
            }
        }
    }

    fn run(&mut self, text: &str) {
        if text.is_empty() {
            return;
        }
        self.ensure_para();
        let f = self.fmt;
        let mut rpr = String::new();
        if f.bold || (self.in_head && self.cell.is_some()) {
            rpr.push_str("<w:b/>");
        }
        if f.italic {
            rpr.push_str("<w:i/>");
        }
        if f.strike {
            rpr.push_str("<w:strike/>");
        }
        if f.code {
            rpr.push_str(r#"<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>"#);
        }
        if f.math {
            rpr.push_str(r#"<w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/><w:i/>"#);
        }
        if f.link {
            rpr.push_str(r#"<w:rStyle w:val="Hyperlink"/>"#);
        }
        if f.sup {
            rpr.push_str(r#"<w:vertAlign w:val="superscript"/>"#);
        } else if f.sub {
            rpr.push_str(r#"<w:vertAlign w:val="subscript"/>"#);
        }
        let rpr = if rpr.is_empty() { String::new() } else { format!("<w:rPr>{}</w:rPr>", rpr) };
        let runs = &mut self.para.as_mut().expect("ensure_para opened one").1;
        // A code block keeps its line breaks inside one paragraph.
        for (i, line) in text.split('\n').enumerate() {
            if i > 0 {
                let _ = write!(runs, "<w:r>{}<w:br/></w:r>", rpr);
            }
            if !line.is_empty() {
                let _ = write!(runs, r#"<w:r>{}<w:t xml:space="preserve">{}</w:t></w:r>"#, rpr, esc(line));
            }
        }
    }

    fn raw_run(&mut self, xml: &str) {
        self.ensure_para();
        self.para.as_mut().expect("ensure_para opened one").1.push_str(xml);
    }

    fn event(&mut self, ev: Event) {
        match ev {
            Event::Start(tag) => self.start(tag),
            Event::End(tag) => self.end(tag),
            Event::Text(t) => {
                // Inside a code block the final newline would add an empty line.
                let t = if self.in_code { t.trim_end_matches('\n').to_string() } else { t.to_string() };
                self.run(&t)
            }
            Event::Code(t) => {
                self.fmt.code = true;
                self.run(&t);
                self.fmt.code = false;
            }
            Event::InlineMath(t) => {
                self.fmt.math = true;
                self.run(&t);
                self.fmt.math = false;
            }
            Event::DisplayMath(t) => {
                self.close_para();
                self.fmt.math = true;
                self.run(&t);
                self.fmt.math = false;
                self.close_para();
            }
            Event::Html(t) | Event::InlineHtml(t) => {
                if t.trim().eq_ignore_ascii_case("<br>") || t.trim().eq_ignore_ascii_case("<br/>") {
                    self.raw_run("<w:r><w:br/></w:r>");
                } else if !t.trim_start().starts_with('<') {
                    self.run(&t);
                }
            }
            Event::FootnoteReference(n) => {
                self.fmt.sup = true;
                self.run(&n);
                self.fmt.sup = false;
            }
            Event::SoftBreak => self.run(" "),
            Event::HardBreak => self.raw_run("<w:r><w:br/></w:r>"),
            Event::Rule => {
                self.close_para();
                self.body.push_str(
                    r#"<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D1D5DB"/></w:pBdr></w:pPr></w:p>"#,
                );
                self.last_was_table = false;
            }
            Event::TaskListMarker(done) => self.run(if done { "\u{2611} " } else { "\u{2610} " }),
        }
    }

    fn start(&mut self, tag: Tag) {
        match tag {
            Tag::Paragraph => {
                // A loose list item opens with a paragraph: it belongs to the
                // item's line, which may already be open and still empty.
                if !self.pending_item {
                    self.close_para();
                }
            }
            Tag::Heading { level, .. } => {
                self.close_para();
                self.heading = Some(match level {
                    HeadingLevel::H1 => 1,
                    HeadingLevel::H2 => 2,
                    HeadingLevel::H3 => 3,
                    _ => 4,
                });
            }
            Tag::BlockQuote(_) => {
                self.close_para();
                self.quote += 1;
            }
            Tag::CodeBlock(_) => {
                self.close_para();
                self.in_code = true;
            }
            Tag::List(first) => {
                self.close_para();
                self.lists.push(first);
            }
            Tag::Item => {
                self.close_para();
                self.pending_item = true;
            }
            Tag::Table(align) => {
                self.close_para();
                self.table = Some(align);
                self.rows.clear();
            }
            Tag::TableHead => {
                self.in_head = true;
                self.rows.push((true, Vec::new()));
            }
            Tag::TableRow => self.rows.push((false, Vec::new())),
            Tag::TableCell => {
                let col = self.rows.last().map_or(0, |r| r.1.len());
                let align = self.table.as_ref().and_then(|a| a.get(col).copied()).unwrap_or(Alignment::None);
                self.cell = Some(Cell { xml: String::new(), align });
            }
            Tag::Emphasis => self.fmt.italic = true,
            Tag::Strong => self.fmt.bold = true,
            Tag::Strikethrough => self.fmt.strike = true,
            Tag::Superscript => self.fmt.sup = true,
            Tag::Subscript => self.fmt.sub = true,
            Tag::Link { dest_url, .. } => {
                let url = dest_url.to_string();
                if url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:") {
                    self.links.push(url);
                    let id = LINK_REL_BASE + self.links.len() - 1;
                    self.raw_run(&format!(r#"<w:hyperlink r:id="rId{}" w:history="1">"#, id));
                    self.fmt.link = true;
                }
            }
            // An image cannot come along; its description stands in for it.
            Tag::Image { .. } => self.fmt.italic = true,
            _ => {}
        }
    }

    fn end(&mut self, tag: TagEnd) {
        match tag {
            TagEnd::Paragraph => self.close_para(),
            TagEnd::Heading(_) => {
                self.close_para();
                self.heading = None;
            }
            TagEnd::BlockQuote(_) => {
                self.close_para();
                self.quote = self.quote.saturating_sub(1);
            }
            TagEnd::CodeBlock => {
                self.close_para();
                self.in_code = false;
            }
            TagEnd::List(_) => {
                self.close_para();
                self.lists.pop();
            }
            TagEnd::Item => {
                self.close_para();
                self.pending_item = false;
            }
            TagEnd::TableHead => self.in_head = false,
            TagEnd::TableCell => {
                self.close_para();
                if let Some(mut c) = self.cell.take() {
                    if c.xml.is_empty() {
                        c.xml.push_str("<w:p/>");
                    }
                    if let Some(r) = self.rows.last_mut() {
                        r.1.push(c);
                    }
                }
            }
            TagEnd::Table => self.flush_table(),
            TagEnd::Emphasis => self.fmt.italic = false,
            TagEnd::Strong => self.fmt.bold = false,
            TagEnd::Strikethrough => self.fmt.strike = false,
            TagEnd::Superscript => self.fmt.sup = false,
            TagEnd::Subscript => self.fmt.sub = false,
            TagEnd::Link => {
                if self.fmt.link {
                    self.raw_run("</w:hyperlink>");
                    self.fmt.link = false;
                }
            }
            TagEnd::Image => self.fmt.italic = false,
            _ => {}
        }
    }

    fn flush_table(&mut self) {
        let cols = self.rows.iter().map(|r| r.1.len()).max().unwrap_or(0).max(1);
        // Text width of an A4 page with 2.5 cm margins, in twentieths of a point.
        let width = 9026 / cols;
        let mut t = String::from(
            r#"<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>
<w:top w:val="single" w:sz="4" w:color="D1D5DB"/><w:left w:val="single" w:sz="4" w:color="D1D5DB"/>
<w:bottom w:val="single" w:sz="4" w:color="D1D5DB"/><w:right w:val="single" w:sz="4" w:color="D1D5DB"/>
<w:insideH w:val="single" w:sz="4" w:color="D1D5DB"/><w:insideV w:val="single" w:sz="4" w:color="D1D5DB"/>
</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>"#,
        );
        for _ in 0..cols {
            let _ = write!(t, r#"<w:gridCol w:w="{}"/>"#, width);
        }
        t.push_str("</w:tblGrid>");
        for (head, cells) in self.rows.drain(..) {
            t.push_str("<w:tr>");
            if head {
                t.push_str("<w:trPr><w:tblHeader/></w:trPr>");
            }
            let n = cells.len();
            for c in cells {
                let shade = if head { r#"<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>"# } else { "" };
                let _ = write!(t, r#"<w:tc><w:tcPr><w:tcW w:w="{}" w:type="dxa"/>{}</w:tcPr>{}</w:tc>"#, width, shade, c.xml);
            }
            // A short row still needs every column, or Word calls the file damaged.
            for _ in n..cols {
                let _ = write!(t, r#"<w:tc><w:tcPr><w:tcW w:w="{}" w:type="dxa"/></w:tcPr><w:p/></w:tc>"#, width);
            }
            t.push_str("</w:tr>");
        }
        t.push_str("</w:tbl>");
        self.body.push_str(&t);
        self.table = None;
        self.last_was_table = true;
    }
}

/// The parts of the document, as (path in the zip, content).
fn parts(markdown: &str, title: &str) -> Vec<(&'static str, String)> {
    let mut w = Writer::default();
    let opts = Options::ENABLE_TABLES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_MATH
        | Options::ENABLE_FOOTNOTES
        | Options::ENABLE_SUPERSCRIPT
        | Options::ENABLE_SUBSCRIPT;
    for ev in Parser::new_ext(markdown, opts) {
        w.event(ev);
    }
    w.close_para();
    if w.body.is_empty() || w.last_was_table {
        // A body must end on a paragraph, and an empty one must still have one.
        w.body.push_str("<w:p/>");
    }

    let document = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>{}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1418" w:right="1418" w:bottom="1418" w:left="1418" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>"#,
        w.body
    );

    let mut doc_rels = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>"#,
    );
    for (i, url) in w.links.iter().enumerate() {
        let _ = write!(
            doc_rels,
            r#"<Relationship Id="rId{}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="{}" TargetMode="External"/>"#,
            LINK_REL_BASE + i,
            esc(url)
        );
    }
    doc_rels.push_str("</Relationships>");

    let core = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>{}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">{}</dcterms:created></cp:coreProperties>"#,
        esc(title),
        crate::core::now_utc_seconds()
    );

    vec![
        ("[Content_Types].xml", CONTENT_TYPES.to_string()),
        ("_rels/.rels", ROOT_RELS.to_string()),
        ("docProps/core.xml", core),
        ("word/document.xml", document),
        ("word/_rels/document.xml.rels", doc_rels),
        ("word/styles.xml", STYLES.to_string()),
        ("word/settings.xml", SETTINGS.to_string()),
    ]
}

/// Markdown to the bytes of a .docx file.
pub fn markdown_to_docx(markdown: &str, title: &str) -> Result<Vec<u8>, String> {
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (name, body) in parts(markdown, title) {
            z.start_file(name, opts).map_err(|e| e.to_string())?;
            z.write_all(body.as_bytes()).map_err(|e| e.to_string())?;
        }
        z.finish().map_err(|e| e.to_string())?;
    }
    Ok(buf.into_inner())
}

/// Save an answer where the user chose, as Word or as Markdown.
#[tauri::command]
pub async fn save_answer(markdown: String, title: String, format: String, path: String) -> Result<(), String> {
    let bytes = match format.as_str() {
        "docx" => markdown_to_docx(&markdown, &title)?,
        "md" => markdown.into_bytes(),
        f => return Err(format!("Cannot save as {}.", f)),
    };
    std::fs::write(&path, bytes).map_err(|e| format!("Could not save the file: {}", e))
}

/// Save a code draft where the person chose, exactly as written.
#[tauri::command]
pub async fn save_text(path: String, content: String) -> Result<(), String> {
    write_text(&path, &content)
}

/// Save a picture the window made, such as a drawn diagram.
#[tauri::command]
pub async fn save_picture(path: String, base64: String) -> Result<(), String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(base64).map_err(|e| format!("Could not save the picture: {}", e))?;
    std::fs::write(path, bytes).map_err(|e| format!("Could not save the picture: {}", e))
}

fn write_text(path: &str, content: &str) -> Result<(), String> {
    std::fs::write(path, content).map_err(|e| format!("Could not save the file: {}", e))
}

/// The kinds of file this app saves, and so the only kinds it will open.
const OPENABLE: [&str; 3] = ["docx", "md", "pdf"];

fn openable(path: &std::path::Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| OPENABLE.iter().any(|k| e.eq_ignore_ascii_case(k)))
}

/// Open a file the app just saved in the program Windows uses for it: Word
/// for a .docx. Only the three kinds the app writes, so this can never be
/// asked to start a program.
#[tauri::command]
pub fn open_saved_file(path: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    if !openable(p) {
        return Err("Only a saved Word, Markdown or PDF file can be opened.".into());
    }
    if !p.is_file() {
        return Err(format!("The file is no longer there: {}", path));
    }
    super::open::file(p)
}

/// A free path in the Downloads folder for `file_name`: "Report.pdf", else
/// "Report (2).pdf", and so on, so a download never overwrites a file.
#[tauri::command]
pub fn download_path(app: tauri::AppHandle, file_name: String) -> Result<String, String> {
    use tauri::Manager;
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    Ok(free_path(&dir, &file_name).to_string_lossy().into_owned())
}

fn free_path(dir: &std::path::Path, file_name: &str) -> std::path::PathBuf {
    let name = std::path::Path::new(file_name);
    let stem = name.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = name.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let mut path = dir.join(file_name);
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    path
}

#[cfg(test)]
mod download_tests {
    #[test]
    fn save_text_writes_the_bytes_given() {
        let dir = std::env::temp_dir().join(format!("anukri-text-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("page.html");
        super::write_text(&path.to_string_lossy(), "<p>Hi \u{2192}</p>\n").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "<p>Hi \u{2192}</p>\n");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn opens_only_what_the_app_saves() {
        use std::path::Path;
        assert!(super::openable(Path::new(r"C:\Docs\Report.docx")));
        assert!(super::openable(Path::new("Report.PDF")));
        assert!(super::openable(Path::new("notes.md")));
        assert!(!super::openable(Path::new("setup.exe")));
        assert!(!super::openable(Path::new("run.bat")));
        assert!(!super::openable(Path::new("Report.docx.exe")));
        assert!(!super::openable(Path::new("README")));
        // The command asks too. The file does not exist, so a mistake here starts nothing.
        let e = super::open_saved_file(r"C:\no such folder\setup.exe".into()).unwrap_err();
        assert!(e.contains("Only a saved"), "{e}");
    }

    #[test]
    fn never_reuses_a_taken_name() {
        let dir = std::env::temp_dir().join(format!("anukri-dl-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(super::free_path(&dir, "Report.pdf"), dir.join("Report.pdf"));
        std::fs::write(dir.join("Report.pdf"), "").unwrap();
        std::fs::write(dir.join("Report (2).pdf"), "").unwrap();
        assert_eq!(super::free_path(&dir, "Report.pdf"), dir.join("Report (3).pdf"));
        let _ = std::fs::remove_dir_all(dir);
    }
}

/// Writes what the page shows for print (the `#print-root` rules in
/// index.css) to a PDF file, through WebView2's own print engine. No print
/// window: the system print preview hangs in a Tauri webview, and a file
/// written straight to the chosen path matches how Word and Markdown save.
#[tauri::command]
pub async fn print_to_pdf(webview: tauri::Webview, path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Environment6, ICoreWebView2_2, ICoreWebView2_7,
        };
        use webview2_com::PrintToPdfCompletedHandler;
        use windows::core::{Interface, HSTRING};

        let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();
        webview
            .with_webview(move |w| {
                let fail = tx.clone();
                let start = move || -> windows::core::Result<()> {
                    let core = unsafe { w.controller().CoreWebView2()? };
                    let env = unsafe { core.cast::<ICoreWebView2_2>()?.Environment()? };
                    let settings = unsafe { env.cast::<ICoreWebView2Environment6>()?.CreatePrintSettings()? };
                    unsafe {
                        // Table headers and code blocks have a grey fill.
                        settings.SetShouldPrintBackgrounds(true)?;
                        settings.SetShouldPrintHeaderAndFooter(false)?;
                    }
                    let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, ok| {
                        let _ = tx.send(match result {
                            Err(e) => Err(e.message()),
                            Ok(()) if !ok => Err("The PDF could not be written.".into()),
                            Ok(()) => Ok(()),
                        });
                        Ok(())
                    }));
                    unsafe {
                        core.cast::<ICoreWebView2_7>()?
                            .PrintToPdf(&HSTRING::from(path.as_str()), &settings, &handler)
                    }
                };
                if let Err(e) = start() {
                    let _ = fail.send(Err(e.message()));
                }
            })
            .map_err(|e| e.to_string())?;
        tauri::async_runtime::spawn_blocking(move || rx.recv())
            .await
            .map_err(|e| e.to_string())?
            .map_err(|_| "The PDF writer stopped without an answer.".to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (webview, path);
        Err("Saving as PDF needs Windows.".into())
    }
}

const CONTENT_TYPES: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>"#;

/// Compatibility mode 15 is Word 2013 and later. Without it Word treats the
/// file as an old one and shows "Compatibility Mode" in its title bar.
const SETTINGS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>"#;

const ROOT_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>"#;

/// Calibri 11 pt body, built-in heading names so Word's navigation pane and
/// table of contents pick them up.
const STYLES: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="111827"/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="111827"/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="220" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:color w:val="1F2937"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="3"/></w:pPr><w:rPr><w:b/><w:i/><w:color w:val="1F2937"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="D1D5DB"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:i/><w:color w:val="4B5563"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:spacing w:after="120" w:line="240" w:lineRule="auto"/><w:ind w:left="120" w:right="120"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="40" w:after="40" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1D4ED8"/><w:u w:val="single"/></w:rPr></w:style>
</w:styles>"#;

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "# Seal replacement\n\nReplace the **main cylinder seal** every *1,800 hours* (p. 37).\n\n\
## Steps\n\n1. Stop the press.\n2. Fit kit `HK-7731`.\n   - Bleed twice.\n\n\
| Part | Price |\n|:--|--:|\n| HK-7731 | 412.50 |\n| Short row |\n\n\
```\nline one\nline two\n```\n\n> Check the [manual](https://example.com/m.pdf) first.\n\n---\n\nA & B < C\u{1} done.";

    fn document_xml(md: &str) -> String {
        parts(md, "t").into_iter().find(|(n, _)| *n == "word/document.xml").unwrap().1
    }

    #[test]
    fn every_part_is_well_formed_xml() {
        for (name, xml) in parts(SAMPLE, "Seal & <kit>") {
            let mut r = quick_xml::Reader::from_str(&xml);
            let mut depth = 0i32;
            loop {
                match r.read_event() {
                    Ok(quick_xml::events::Event::Start(_)) => depth += 1,
                    Ok(quick_xml::events::Event::End(_)) => depth -= 1,
                    Ok(quick_xml::events::Event::Eof) => break,
                    Err(e) => panic!("{} is not well formed: {}", name, e),
                    _ => {}
                }
                assert!(depth >= 0, "{} closes more than it opens", name);
            }
            assert_eq!(depth, 0, "{} leaves elements open", name);
        }
    }

    #[test]
    fn the_saved_file_reads_back_with_its_structure() {
        // Read with the same reader the app uses for uploads.
        let bytes = markdown_to_docx(SAMPLE, "Seal").unwrap();
        let text = &crate::core::docs::extract("a.docx", &bytes).unwrap()[0].text;
        assert!(text.contains("# Seal replacement"), "{}", text);
        assert!(text.contains("## Steps"));
        assert!(text.contains("1.\tStop the press."), "{}", text);
        assert!(text.contains("2.\tFit kit HK-7731."));
        assert!(text.contains("\u{25E6}\tBleed twice."), "nested bullet: {}", text);
        assert!(text.contains("HK-7731\n412.50") || text.contains("412.50"));
        assert!(text.contains("A & B < C done."), "escaped and control char dropped: {}", text);
    }

    #[test]
    fn tables_headings_links_and_code_are_real_word_structures() {
        let xml = document_xml(SAMPLE);
        assert!(xml.contains(r#"<w:pStyle w:val="Heading1"/>"#) && xml.contains(r#"<w:pStyle w:val="Heading2"/>"#));
        assert!(xml.contains("<w:tbl>") && xml.contains("<w:tblHeader/>"));
        assert_eq!(xml.matches("<w:gridCol ").count(), 2);
        assert_eq!(xml.matches("<w:tc>").count(), 6, "the short row is padded to two cells");
        assert!(xml.contains(r#"<w:jc w:val="right"/>"#), "the price column is right-aligned");
        assert!(xml.contains(r#"<w:hyperlink r:id="rId10""#));
        assert!(xml.contains(r#"<w:pStyle w:val="Code"/>"#) && xml.contains("<w:br/>"));
        assert!(xml.contains(r#"<w:pStyle w:val="Quote"/>"#));
        let rels = parts(SAMPLE, "t").into_iter().find(|(n, _)| n.ends_with("document.xml.rels")).unwrap().1;
        assert!(rels.contains(r#"Id="rId10""#) && rels.contains("https://example.com/m.pdf"));
    }

    #[test]
    fn word_opens_it_as_a_current_document_not_in_compatibility_mode() {
        // Without a compatibility setting Word assumes an old file and puts
        // "Compatibility Mode" in its title bar.
        let p = parts("x", "t");
        let get = |name: &str| p.iter().find(|(n, _)| *n == name).map(|(_, x)| x.clone()).unwrap_or_default();
        assert!(get("word/settings.xml").contains(r#"w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15""#));
        assert!(get("word/_rels/document.xml.rels").contains(r#"Target="settings.xml""#));
        assert!(get("[Content_Types].xml").contains(r#"PartName="/word/settings.xml""#));
    }

    #[test]
    fn an_empty_answer_is_still_a_valid_document() {
        assert!(document_xml("").contains("<w:body><w:p/><w:sectPr>"));
    }

    #[test]
    fn a_table_at_the_end_is_followed_by_a_paragraph() {
        assert!(document_xml("| a |\n|---|\n| b |").contains("</w:tbl><w:p/><w:sectPr>"));
    }
}
