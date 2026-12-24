//! How an attached file looks: its name and size, the pages of a PDF as
//! pictures, and one picture out of a video. Windows draws both, so the app
//! brings no library of its own for it.

use super::docs::{self, DocumentRow};
use crate::db::Database;
use tauri::ipc::Response;

/// What a file's card in the chat shows.
#[derive(serde::Serialize)]
pub struct Look {
    #[serde(flatten)]
    document: DocumentRow,
    /// Its first words, for a small sheet of a file that has no pages.
    start: String,
}

#[tauri::command]
pub async fn file_look(object_id: String, db: tauri::State<'_, Database>) -> Result<Look, String> {
    let document = docs::document(&db, &object_id).ok_or("This document is not in Anukri any more.")?;
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let start: String = conn
        .query_row("SELECT substr(coalesce(text, ''), 1, 900) FROM documents WHERE object_id = ?1", [&object_id], |r| r.get(0))
        .unwrap_or_default();
    let start = start.lines().filter(|l| !(l.starts_with("[page ") && l.ends_with(']'))).collect::<Vec<_>>().join("\n");
    Ok(Look { document, start })
}

/// The size of each page of a PDF, so the list has its full length before any
/// page is drawn.
#[tauri::command]
pub async fn pdf_pages(object_id: String, app: tauri::AppHandle) -> Result<Vec<(f32, f32)>, String> {
    off_thread(move || draw::with_pdf(&app, &object_id, draw::sizes)).await
}

/// One page of a PDF as a PNG. The first page is 0. `width` is in the pixels of
/// a page on the screen: Windows makes it larger by the scale of the display.
#[tauri::command]
pub async fn pdf_page(object_id: String, page: u32, width: u32, app: tauri::AppHandle) -> Result<Response, String> {
    let width = width.clamp(64, 2400);
    off_thread(move || draw::with_pdf(&app, &object_id, |pdf| draw::page(pdf, page, width))).await.map(Response::new)
}

/// A picture from near the start of a video, as a BMP, and how far it must be
/// turned to the right (a phone held upright). The page keeps a small copy.
#[tauri::command]
pub async fn video_picture(object_id: String, name: String, path: Option<String>, app: tauri::AppHandle) -> Result<(u32, String), String> {
    use base64::Engine;
    let (from, _) = super::voice::recording_at(&app, &object_id, &name, path.as_deref())?;
    let (turn, bmp) = off_thread(move || draw::frame(&from)).await?;
    Ok((turn, base64::engine::general_purpose::STANDARD.encode(bmp)))
}

async fn off_thread<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

/// A picture without packing, 24 bits, from the top line down.
/// `at(x, y)` gives blue, green, red.
#[cfg_attr(not(windows), allow(dead_code))]
fn bmp(width: u32, height: u32, at: impl Fn(u32, u32) -> [u8; 3]) -> Vec<u8> {
    let line = (width * 3).next_multiple_of(4);
    let size = line * height;
    let mut out = Vec::with_capacity(54 + size as usize);
    out.extend(b"BM");
    out.extend((54 + size).to_le_bytes());
    out.extend([0; 4]);
    out.extend(54u32.to_le_bytes());
    out.extend(40u32.to_le_bytes());
    out.extend((width as i32).to_le_bytes());
    out.extend((-(height as i32)).to_le_bytes());
    out.extend([1, 0, 24, 0]);
    out.extend([0; 4]);
    out.extend(size.to_le_bytes());
    out.extend([0; 16]);
    for y in 0..height {
        for x in 0..width {
            out.extend(at(x, y));
        }
        out.resize(54 + (line * (y + 1)) as usize, 0);
    }
    out
}

#[cfg(windows)]
mod draw {
    use std::path::Path;
    use std::sync::{Mutex, Once};
    use windows::core::{Result as Win, GUID, HSTRING};
    use windows::Data::Pdf::{PdfDocument, PdfPageRenderOptions};
    use windows::Storage::Streams::{DataReader, DataWriter, InMemoryRandomAccessStream};
    use windows::Win32::Media::MediaFoundation::*;

    /// The last PDF that was open. Its pages are asked for one by one, and
    /// reading a large file again for each would be slow.
    static OPEN: Mutex<Option<(String, PdfDocument)>> = Mutex::new(None);

    /// Windows keeps the kept PDF alive only while this is on.
    fn start() {
        static ONCE: Once = Once::new();
        ONCE.call_once(|| {
            if let Err(e) = unsafe { windows::Win32::System::Com::CoIncrementMTAUsage() } {
                eprintln!("[looks] {}", e);
            }
        });
    }

    fn open(bytes: &[u8]) -> Win<PdfDocument> {
        let stream = InMemoryRandomAccessStream::new()?;
        let writer = DataWriter::CreateDataWriter(&stream)?;
        writer.WriteBytes(bytes)?;
        writer.StoreAsync()?.join()?;
        writer.DetachStream()?;
        stream.Seek(0)?;
        PdfDocument::LoadFromStreamAsync(&stream)?.join()
    }

    pub fn with_pdf<T>(app: &tauri::AppHandle, id: &str, work: impl FnOnce(&PdfDocument) -> Win<T>) -> Result<T, String> {
        use tauri::Manager;
        start();
        let bad = |e: windows::core::Error| format!("Windows cannot show this PDF: {}", e);
        let mut kept = OPEN.lock().unwrap_or_else(|e| e.into_inner());
        if kept.as_ref().is_none_or(|(k, _)| k != id) {
            let bytes = super::docs::source_bytes(app, &app.state::<crate::db::Database>(), id)?;
            *kept = Some((id.to_string(), open(&bytes).map_err(bad)?));
        }
        let (_, pdf) = kept.as_ref().ok_or("No PDF.")?;
        work(pdf).map_err(bad)
    }

    pub fn sizes(pdf: &PdfDocument) -> Win<Vec<(f32, f32)>> {
        (0..pdf.PageCount()?).map(|n| pdf.GetPage(n)?.Size().map(|s| (s.Width, s.Height))).collect()
    }

    pub fn page(pdf: &PdfDocument, n: u32, width: u32) -> Win<Vec<u8>> {
        let how = PdfPageRenderOptions::new()?;
        how.SetDestinationWidth(width)?;
        let out = InMemoryRandomAccessStream::new()?;
        pdf.GetPage(n)?.RenderWithOptionsToStreamAsync(&out, &how)?.join()?;
        let size = out.Size()? as u32;
        let reader = DataReader::CreateDataReader(&out.GetInputStreamAt(0)?)?;
        reader.LoadAsync(size)?.join()?;
        let mut png = vec![0; size as usize];
        reader.ReadBytes(&mut png)?;
        Ok(png)
    }

    pub fn frame(from: &Path) -> Result<(u32, Vec<u8>), String> {
        crate::core::sound::media_parts()?;
        start();
        unsafe { read_frame(from) }.map_err(|e| format!("No picture in this video: {}", e))
    }

    unsafe fn read_frame(from: &Path) -> Win<(u32, Vec<u8>)> {
        const SIGHT: u32 = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
        MFStartup(MF_VERSION, MFSTARTUP_FULL)?;
        let mut how = None;
        MFCreateAttributes(&mut how, 1)?;
        if let Some(h) = &how {
            // Else it gives only the colors the video was packed in.
            h.SetUINT32(&MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, 1)?;
        }
        let reader = MFCreateSourceReaderFromURL(&HSTRING::from(from), how.as_ref())?;
        reader.SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false)?;
        reader.SetStreamSelection(SIGHT, true)?;
        let turn = reader.GetNativeMediaType(SIGHT, 0)?.GetUINT32(&MF_MT_VIDEO_ROTATION).unwrap_or(0);
        let form = MFCreateMediaType()?;
        form.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        form.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_RGB32)?;
        reader.SetCurrentMediaType(SIGHT, None, &form)?;

        // A little way in: the first picture of a video is often black.
        let length = reader
            .GetPresentationAttribute(MF_SOURCE_READER_MEDIASOURCE.0 as u32, &MF_PD_DURATION)
            .ok()
            .and_then(|v| u64::try_from(&v).ok())
            .unwrap_or(0);
        // It is fine when it cannot jump: then it is the first picture.
        let _ = reader.SetCurrentPosition(&GUID::zeroed(), &((length / 10).min(30_000_000) as i64).into());

        // Some videos send a few empty answers first.
        for _ in 0..200 {
            let (mut flags, mut sample) = (0u32, None);
            reader.ReadSample(SIGHT, 0, None, Some(&mut flags), None, Some(&mut sample))?;
            if let Some(s) = sample {
                return Ok((turn, small(&reader.GetCurrentMediaType(SIGHT)?, &s.ConvertToContiguousBuffer()?)?));
            }
            if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                break;
            }
        }
        Err(windows::core::Error::empty())
    }

    /// The frame, made smaller by whole steps to at most 640 on its long side.
    unsafe fn small(form: &IMFMediaType, buffer: &IMFMediaBuffer) -> Win<Vec<u8>> {
        let size = form.GetUINT64(&MF_MT_FRAME_SIZE)?;
        let (width, height) = ((size >> 32) as u32, size as u32);
        let stride = form.GetUINT32(&MF_MT_DEFAULT_STRIDE).map(|s| s as i32).unwrap_or(width as i32 * 4);
        // A coder works in blocks of 16 lines, so 1080 lines can come as 1088.
        let mut area = MFVideoArea::default();
        let bytes = std::slice::from_raw_parts_mut(&mut area as *mut _ as *mut u8, size_of::<MFVideoArea>());
        let seen = match form.GetBlob(&MF_MT_MINIMUM_DISPLAY_APERTURE, bytes, None) {
            Ok(()) if area.Area.cx > 0 && area.Area.cy > 0 => (width.min(area.Area.cx as u32), height.min(area.Area.cy as u32)),
            _ => (width, height),
        };
        let step = seen.0.max(seen.1).div_ceil(640).max(1);

        let (mut p, mut n) = (std::ptr::null_mut(), 0u32);
        buffer.Lock(&mut p, None, Some(&mut n))?;
        let line = stride.unsigned_abs() as usize;
        let done = if line >= width as usize * 4 && n as usize >= line * height as usize {
            let all = std::slice::from_raw_parts(p, n as usize);
            Ok(super::bmp((seen.0 / step).max(1), (seen.1 / step).max(1), |x, y| {
                let mut sum = [0u32; 3];
                for dy in 0..step {
                    // Below zero: the lines are stored from the bottom up.
                    let row = if stride < 0 { height - 1 - (y * step + dy) } else { y * step + dy };
                    for dx in 0..step {
                        let i = row as usize * line + (x * step + dx) as usize * 4;
                        (0..3).for_each(|c| sum[c] += all[i + c] as u32);
                    }
                }
                sum.map(|s| (s / (step * step)) as u8)
            }))
        } else {
            Err(windows::core::Error::empty())
        };
        let _ = buffer.Unlock();
        done
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn a_pdf_page_becomes_a_picture() {
            start();
            let mut pdf = b"%PDF-1.4\n".to_vec();
            let mut at = vec![];
            for (i, o) in ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 300]>>"].iter().enumerate() {
                at.push(pdf.len());
                pdf.extend(format!("{} 0 obj\n{}\nendobj\n", i + 1, o).bytes());
            }
            let xref = pdf.len();
            pdf.extend(b"xref\n0 4\n0000000000 65535 f \n");
            at.iter().for_each(|a| pdf.extend(format!("{:010} 00000 n \n", a).bytes()));
            pdf.extend(format!("trailer\n<</Size 4/Root 1 0 R>>\nstartxref\n{}\n%%EOF", xref).bytes());

            let doc = open(&pdf).unwrap();
            let s = sizes(&doc).unwrap();
            assert_eq!(s.len(), 1);
            assert!((s[0].1 / s[0].0 - 1.5).abs() < 0.01);
            let png = page(&doc, 0, 100).unwrap();
            assert_eq!(&png[1..4], b"PNG");
            let side = |at: usize| u32::from_be_bytes(png[at..at + 4].try_into().unwrap());
            assert!(side(16) >= 100 && side(20).abs_diff(side(16) * 3 / 2) <= 1, "{} x {}", side(16), side(20));
            assert!(page(&doc, 5, 100).is_err());
            assert!(open(b"not a pdf").is_err());
        }

        /// ANUKRI_VIDEO=<file> cargo test --lib live_frame -- --ignored
        #[test]
        #[ignore]
        fn live_frame() {
            let from = std::env::var("ANUKRI_VIDEO").unwrap();
            let (turn, bmp) = frame(Path::new(&from)).unwrap();
            println!("turn {}, {} bytes", turn, bmp.len());
            std::fs::write(format!("{}.bmp", from), bmp).unwrap();
        }
    }
}

#[cfg(not(windows))]
mod draw {
    const NOT_HERE: &str = "Anukri can draw this only on Windows for now.";
    pub struct Pdf;
    pub fn with_pdf<T>(_: &tauri::AppHandle, _: &str, _: impl FnOnce(&Pdf) -> Result<T, String>) -> Result<T, String> {
        Err(NOT_HERE.into())
    }
    pub fn sizes(_: &Pdf) -> Result<Vec<(f32, f32)>, String> {
        Err(NOT_HERE.into())
    }
    pub fn page(_: &Pdf, _: u32, _: u32) -> Result<Vec<u8>, String> {
        Err(NOT_HERE.into())
    }
    pub fn frame(_: &std::path::Path) -> Result<(u32, Vec<u8>), String> {
        Err(NOT_HERE.into())
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_bmp_has_whole_lines() {
        // Three pixels are 9 bytes, and a line must be a multiple of 4.
        let b = super::bmp(3, 2, |x, y| [x as u8, y as u8, 7]);
        assert_eq!(b.len(), 54 + 12 * 2);
        assert_eq!(&b[2..6], &(b.len() as u32).to_le_bytes());
        assert_eq!(&b[54..66], &[0, 0, 7, 1, 0, 7, 2, 0, 7, 0, 0, 0]);
        assert_eq!(&b[66..69], &[0, 1, 7]);
    }
}
