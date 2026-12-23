//! The voice pack: what turns speech into text (R1.13).
//!
//! It is not part of the app, because it is larger than the app and most
//! people do not need it. The app gets it once, when someone asks for it: the
//! Whisper model, and the small program that runs it (whisper.cpp). A computer
//! with an NVIDIA card gets the version that uses the card, which is about
//! fifteen times as fast.
//!
//! Every file has a fixed address and a fixed SHA-256. A file that does not
//! match is thrown away, so nothing runs that is not exactly what was tested.

use crate::core::docs::Page;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// One file of the pack.
struct Part {
    file: &'static str,
    from: &'static str,
    bytes: u64,
    sha256: &'static str,
}

const MODEL: Part = Part {
    file: "ggml-large-v3-turbo-q5_0.bin",
    from: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/",
    bytes: 574_041_195,
    sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
};
const PROGRAM: Part = Part {
    file: "whisper-bin-x64.zip",
    from: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/",
    bytes: 9_168_428,
    sha256: "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b",
};
const PROGRAM_NVIDIA: Part = Part {
    file: "whisper-bin-win-cuda-12.4.0-x64.zip",
    from: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/",
    bytes: 735_571_214,
    sha256: "34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039",
};

const EXE: &str = "whisper-cli.exe";
/// The event a page listens to while the pack comes in.
const EVENT: &str = "voice-pack";

static GETTING: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);
static GOT: AtomicU64 = AtomicU64::new(0);

fn home(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(crate::data_dir(app)?.join("voice"))
}

/// The NVIDIA driver puts this file there, so with it the card can be used.
fn has_nvidia() -> bool {
    std::env::var_os("SystemRoot").is_some_and(|r| Path::new(&r).join("System32").join("nvcuda.dll").is_file())
}

fn program() -> &'static Part {
    if has_nvidia() {
        &PROGRAM_NVIDIA
    } else {
        &PROGRAM
    }
}

fn has_model(dir: &Path) -> bool {
    std::fs::metadata(dir.join(MODEL.file)).is_ok_and(|m| m.len() == MODEL.bytes)
}

fn has_program(dir: &Path) -> bool {
    dir.join("program").join(EXE).is_file()
}

fn size_of(path: PathBuf) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

#[derive(Serialize, Clone)]
pub struct VoicePack {
    /// Everything is here, so recordings can be read.
    ready: bool,
    /// The app can use it on this computer at all.
    supported: bool,
    /// It is coming in now.
    getting: bool,
    /// Bytes that are here, and bytes in all.
    got: u64,
    size: u64,
    /// It runs on the NVIDIA card.
    fast: bool,
}

fn pack(app: &AppHandle) -> Result<VoicePack, String> {
    let dir = home(app)?;
    let (model, prog) = (has_model(&dir), has_program(&dir));
    let getting = GETTING.load(Relaxed);
    let part = |p: &Part, here: bool| if here { p.bytes } else { size_of(dir.join(p.file).with_extension("part")).min(p.bytes) };
    Ok(VoicePack {
        ready: model && prog && !getting,
        supported: cfg!(all(windows, target_arch = "x86_64")),
        getting,
        got: if getting { GOT.load(Relaxed) } else { part(&MODEL, model) + part(program(), prog) },
        size: MODEL.bytes + program().bytes,
        fast: has_nvidia(),
    })
}

#[tauri::command]
pub fn voice_pack(app: AppHandle) -> Result<VoicePack, String> {
    pack(&app)
}

/// Get what is missing. Goes on where it stopped the last time.
#[tauri::command]
pub async fn voice_pack_get(app: AppHandle) -> Result<VoicePack, String> {
    if !pack(&app)?.supported {
        return Err("The voice pack works on Windows computers with an Intel or AMD processor only, for now.".into());
    }
    if GETTING.swap(true, Relaxed) {
        return Err("The voice pack is already on its way.".into());
    }
    STOP.store(false, Relaxed);
    let done = get(&app).await;
    GETTING.store(false, Relaxed);
    let now = pack(&app)?;
    let _ = app.emit(EVENT, &now);
    done.map(|_| now)
}

#[tauri::command]
pub fn voice_pack_stop() {
    STOP.store(true, Relaxed);
}

/// Take the pack off this computer again.
#[tauri::command]
pub async fn voice_pack_remove(app: AppHandle) -> Result<VoicePack, String> {
    let busy = std::fs::read_dir(home(&app)?.join("work")).is_ok_and(|mut d| d.next().is_some());
    if GETTING.load(Relaxed) || busy {
        return Err("The voice pack is in use. Try again when it is done.".into());
    }
    let dir = home(&app)?;
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("The voice pack could not be removed: {}", e))?;
    }
    pack(&app)
}

async fn get(app: &AppHandle) -> Result<(), String> {
    let dir = home(app)?;
    std::fs::create_dir_all(&dir).map_err(no_room)?;
    let prog = program();
    let mut before = 0;
    if has_model(&dir) {
        before += MODEL.bytes;
    } else {
        let part = fetch(app, &MODEL, &dir, before).await?;
        std::fs::rename(part, dir.join(MODEL.file)).map_err(no_room)?;
        before += MODEL.bytes;
    }
    if !has_program(&dir) {
        let zip = fetch(app, prog, &dir, before).await?;
        let to = dir.clone();
        tauri::async_runtime::spawn_blocking(move || {
            // Unpacked beside its place first, so half a program never counts as one.
            let new = to.join("program.new");
            let _ = std::fs::remove_dir_all(&new);
            unpack(&zip, &new)?;
            let _ = std::fs::remove_dir_all(to.join("program"));
            std::fs::rename(&new, to.join("program")).map_err(no_room)?;
            let _ = std::fs::remove_file(zip);
            Ok::<_, String>(())
        })
        .await
        .map_err(|e| e.to_string())??;
    }
    Ok(())
}

fn no_room(e: std::io::Error) -> String {
    format!("The voice pack could not be saved. It needs about 3 GB of free space. ({})", e)
}

/// Where a part comes from. While the app is being built, a check can point it
/// at a server on this computer instead.
fn address(p: &Part) -> String {
    #[cfg(debug_assertions)]
    if let Ok(base) = std::env::var("ANUKRI_VOICE_FROM") {
        return format!("{}{}", base, p.file);
    }
    format!("{}{}", p.from, p.file)
}

/// Download one part to `<name>.part`, and check it. `before` is what came in
/// ahead of it, for the progress.
async fn fetch(app: &AppHandle, p: &Part, dir: &Path, before: u64) -> Result<PathBuf, String> {
    let to = dir.join(p.file).with_extension("part");
    let mut have = size_of(to.clone());
    if have > p.bytes {
        let _ = std::fs::remove_file(&to);
        have = 0;
    }
    let tell = |have: u64| {
        GOT.store(before + have, Relaxed);
        if let Ok(now) = pack(app) {
            let _ = app.emit(EVENT, &now);
        }
    };
    tell(have);
    if have < p.bytes {
        let lost = |e: reqwest::Error| {
            eprintln!("[voice] {}: {}", p.file, e);
            "The download stopped. Check the internet connection, then try again. It goes on where it stopped.".to_string()
        };
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .read_timeout(Duration::from_secs(60))
            .build()
            .map_err(lost)?;
        let mut ask = client.get(address(p));
        if have > 0 {
            ask = ask.header("Range", format!("bytes={}-", have));
        }
        let mut res = ask.send().await.map_err(lost)?.error_for_status().map_err(lost)?;
        // A server that starts over sends 200, not 206.
        if res.status() != reqwest::StatusCode::PARTIAL_CONTENT {
            have = 0;
        }
        let mut f = std::fs::OpenOptions::new().create(true).write(true).append(have > 0).truncate(have == 0).open(&to).map_err(no_room)?;
        let mut told = std::time::Instant::now();
        loop {
            // Stop works while nothing comes in, too.
            let next = tokio::select! {
                c = res.chunk() => Some(c.map_err(lost)?),
                _ = tokio::time::sleep(Duration::from_millis(500)) => None,
            };
            if STOP.load(Relaxed) {
                return Err(crate::core::sound::STOPPED.into());
            }
            let bytes = match next {
                Some(Some(b)) => b,
                Some(None) => break,
                None => continue,
            };
            f.write_all(&bytes).map_err(no_room)?;
            have += bytes.len() as u64;
            if have > p.bytes {
                break;
            }
            if told.elapsed() > Duration::from_millis(250) {
                told = std::time::Instant::now();
                tell(have);
            }
        }
        f.flush().map_err(no_room)?;
        tell(have);
    }
    let (file, want) = (to.clone(), p.sha256);
    let good = tauri::async_runtime::spawn_blocking(move || sha256(&file).map(|s| s == want))
        .await
        .map_err(|e| e.to_string())?
        .map_err(no_room)?;
    if !good {
        // A part that is only short can still go on; a wrong one cannot.
        if have >= p.bytes {
            let _ = std::fs::remove_file(&to);
            return Err("The download arrived damaged and was thrown away. Try again.".into());
        }
        return Err("The download stopped early. Try again. It goes on where it stopped.".into());
    }
    Ok(to)
}

fn sha256(path: &Path) -> std::io::Result<String> {
    let mut f = std::fs::File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{:02x}", b)).collect())
}

/// Take the one program we run, and the libraries it needs, out of the zip.
/// Only plain names, so nothing can land outside the folder.
fn unpack(zip: &Path, to: &Path) -> Result<(), String> {
    let bad = |e: zip::result::ZipError| format!("The voice pack could not be opened: {}", e);
    std::fs::create_dir_all(to).map_err(no_room)?;
    let mut z = zip::ZipArchive::new(std::fs::File::open(zip).map_err(no_room)?).map_err(bad)?;
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(bad)?;
        let name = f.name().map_err(bad)?.rsplit(['/', '\\']).next().unwrap_or_default().to_string();
        let library = name.ends_with(".dll") && !["llama.dll", "parakeet.dll", "SDL2.dll"].contains(&name.as_str());
        if name != EXE && !library {
            continue;
        }
        let mut out = std::fs::File::create(to.join(&name)).map_err(no_room)?;
        std::io::copy(&mut f, &mut out).map_err(no_room)?;
    }
    if !to.join(EXE).is_file() {
        return Err("The voice pack has no program in it.".into());
    }
    Ok(())
}

// ── listening ─────────────────────────────────────────────────────────────────

/// One recording at a time: two would fight over the card.
static LISTENING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

/// What was said, and when: milliseconds from the start.
pub type Line = (u64, String);

/// Turn a recording into text, one page for each minute. `go_on` gets the part
/// that is done, 0 to 1, and stops the work when it gives false.
pub async fn listen(app: &AppHandle, recording: &Path, go_on: impl Fn(f64) -> bool + Send + Sync + 'static) -> Result<Vec<Page>, String> {
    let _turn = LISTENING.acquire().await.map_err(|e| e.to_string())?;
    let work = work(app)?;
    let go_on = std::sync::Arc::new(go_on);

    // Windows looks at the end of a file's name to know what it is, and a
    // stored file has no name.
    let named = work.0.join("in.m4a");
    if std::fs::hard_link(recording, &named).is_err() {
        std::fs::copy(recording, &named).map_err(|e| format!("Could not open the stored file: {}", e))?;
    }
    let (wav, tell) = (work.0.join("in.wav"), go_on.clone());
    tauri::async_runtime::spawn_blocking(move || {
        crate::core::sound::take(&named, &wav, crate::core::sound::Kind::Wav, &|p| tell(p * 0.05))
    })
    .await
    .map_err(|e| e.to_string())??;

    let lines = hear(app, &work, "auto", &*go_on).await?;
    if lines.is_empty() {
        return Err("Anukri heard no words in this recording.".into());
    }
    Ok(minutes(&lines))
}

/// A folder for one recording, gone when the work is over.
pub struct Work(pub PathBuf);

/// Room to listen in, once the pack is here.
pub fn work(app: &AppHandle) -> Result<Work, String> {
    if !pack(app)?.ready {
        return Err("Anukri needs its voice pack to listen. Get it in Settings, under Voice, then try again.".into());
    }
    let w = home(app)?.join("work").join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&w).map_err(|e| e.to_string())?;
    Ok(Work(w))
}

/// The words in the `in.wav` of a work folder. `language` is a code such as
/// "en", or "auto".
pub async fn hear(app: &AppHandle, work: &Work, language: &str, go_on: &(dyn Fn(f64) -> bool + Send + Sync)) -> Result<Vec<Line>, String> {
    let dir = home(app)?;
    match run(&dir, &work.0, language, true, go_on).await {
        // The card can be full, with a large chat model on it.
        Err(e) if has_nvidia() && e != crate::core::sound::STOPPED => {
            eprintln!("[voice] on the card: {}. Again without it.", e);
            run(&dir, &work.0, language, false, go_on).await
        }
        other => other,
    }
}

/// The same on the graphics card only. For words while somebody talks, the
/// processor is too slow: 10 seconds for 8 seconds of sound.
pub async fn hear_fast(app: &AppHandle, work: &Work, language: &str, go_on: &(dyn Fn(f64) -> bool + Send + Sync)) -> Result<Vec<Line>, String> {
    run(&home(app)?, &work.0, language, true, go_on).await
}

/// Is there a card for `hear_fast`?
pub fn fast() -> bool {
    has_nvidia()
}

impl Drop for Work {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Work that the app was closed in the middle of.
pub fn sweep(data: &Path) {
    let _ = std::fs::remove_dir_all(data.join("voice").join("work"));
    for e in std::fs::read_dir(data.join("objects")).into_iter().flatten().flatten() {
        // Sound that was still being saved. A finished one has no ending.
        if e.path().extension().is_some_and(|x| x == "m4a") {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

async fn run(dir: &Path, work: &Path, language: &str, card: bool, go_on: &(dyn Fn(f64) -> bool + Send + Sync)) -> Result<Vec<Line>, String> {
    use tokio::io::{AsyncBufReadExt, BufReader};
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(4, 16);
    let mut cmd = tokio::process::Command::new(dir.join("program").join(EXE));
    // Names without a folder, because this program cannot read every letter a
    // Windows folder can have.
    cmd.current_dir(work)
        .args(["-m", &format!("../../{}", MODEL.file), "-f", "in.wav", "-oj", "-of", "out", "-pp"])
        // No memory of the line before: with it, a long silence
        // can make the model say the same line for minutes.
        .args(["-l", if language.chars().all(|c| c.is_ascii_lowercase()) { language } else { "auto" }, "-mc", "0", "-t", &threads.to_string()])
        .kill_on_drop(true)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped());
    if !card {
        cmd.arg("-ng");
    }
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // no console window
    let out = work.join("out.json");
    let _ = std::fs::remove_file(&out);
    let mut child = cmd.spawn().map_err(|e| format!("The voice pack could not start: {}. Remove it in Settings, under Voice, and get it again.", e))?;
    let mut err = BufReader::new(child.stderr.take().ok_or("The voice pack gives no answer.")?);
    let (mut last, mut done, mut raw) = (String::new(), 0.05, Vec::new());
    let mut tick = tokio::time::interval(Duration::from_millis(500));
    loop {
        tokio::select! {
            n = err.read_until(b'\n', &mut raw) => {
                if n.map_err(|e| e.to_string())? == 0 {
                    break;
                }
                let line = String::from_utf8_lossy(&raw).trim().to_string();
                raw.clear();
                if let Some(p) = percent(&line) {
                    done = 0.05 + 0.95 * p;
                } else if !line.is_empty() {
                    last = line;
                }
            }
            // On a clock of its own, because the program can be silent for long.
            _ = tick.tick() => {
                if !go_on(done) {
                    // Gone before its folder is cleaned: Windows keeps a folder in use.
                    let _ = child.kill().await;
                    return Err(crate::core::sound::STOPPED.into());
                }
            }
        }
    }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    let said = std::fs::read(&out).unwrap_or_default();
    if !status.success() || said.is_empty() {
        eprintln!("[voice] {}: {}", status, last);
        return Err("The voice pack could not read this recording.".into());
    }
    lines(&String::from_utf8_lossy(&said))
}

/// "whisper_print_progress_callback: progress =  45%"
fn percent(line: &str) -> Option<f64> {
    let n: f64 = line.split_once("progress =")?.1.trim().trim_end_matches('%').parse().ok()?;
    Some((n / 100.0).clamp(0.0, 1.0))
}

/// The lines in the program's answer, without what is not speech.
fn lines(json: &str) -> Result<Vec<Line>, String> {
    let v: serde_json::Value = serde_json::from_str(json).map_err(|e| format!("The voice pack gave an answer that cannot be read: {}", e))?;
    let mut out: Vec<Line> = Vec::new();
    for s in v["transcription"].as_array().into_iter().flatten() {
        let text = s["text"].as_str().unwrap_or_default().split_whitespace().collect::<Vec<_>>().join(" ");
        let (from, to) = (s["offsets"]["from"].as_u64().unwrap_or(0), s["offsets"]["to"].as_u64().unwrap_or(0));
        if text == "[BLANK_AUDIO]" || !text.chars().any(char::is_alphanumeric) || made_up(&text, to.saturating_sub(from)) {
            continue;
        }
        // The same line again and again is the model in a loop, not a person.
        if out.len() >= 2 && out[out.len() - 2..].iter().all(|(_, t)| *t == text) {
            continue;
        }
        out.push((from, text));
    }
    Ok(out)
}

/// Whisper writes "Thank you." for silence, and stretches it over the whole of
/// it. Nobody speaks that slowly.
// ponytail: a rule on speed. If made-up lines still come through, whisper.cpp
// can skip silence itself with a small extra model (`--vad`).
fn made_up(text: &str, ms: u64) -> bool {
    ms >= 8_000 && (text.chars().count() as u64) * 1000 < ms * 3 / 2
}

/// One page for each minute that has words, each line with its time.
fn minutes(lines: &[Line]) -> Vec<Page> {
    let mut pages: Vec<Page> = Vec::new();
    for (ms, text) in lines {
        let number = (ms / 60_000) as usize + 1;
        let line = format!("[{}] {}", clock(ms / 1000), text);
        match pages.last_mut() {
            Some(p) if p.number == number => {
                p.text.push('\n');
                p.text.push_str(&line);
            }
            _ => pages.push(Page { number, text: line }),
        }
    }
    pages
}

/// "1:07", or "1:02:07" from an hour on.
pub fn clock(secs: u64) -> String {
    let (h, m, s) = (secs / 3600, secs / 60 % 60, secs % 60);
    if h > 0 {
        format!("{}:{:02}:{:02}", h, m, s)
    } else {
        format!("{}:{:02}", m, s)
    }
}

/// Files dropped on the window come in pieces, because the web view cannot
/// give their place on the disk. Guards the open pieces.
static PIECES: Mutex<()> = Mutex::new(());

fn piece_path(app: &AppHandle, id: &str, name: &str) -> Result<PathBuf, String> {
    let id = uuid::Uuid::parse_str(id).map_err(|_| "That is not a stored file.")?;
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).filter(|e| crate::core::docs::RECORDINGS.contains(&e.as_str()));
    Ok(home(app)?.join("work").join(format!("{}.{}", id, ext.ok_or("Anukri cannot listen to this kind of file.")?)))
}

/// One piece of a dropped recording, as raw bytes.
#[tauri::command]
pub fn recording_piece(request: tauri::ipc::Request<'_>, app: AppHandle) -> Result<(), String> {
    let head = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Nothing arrived.".into()) };
    let path = piece_path(&app, &head("x-id"), &head("x-name"))?;
    let _one = PIECES.lock().unwrap_or_else(|e| e.into_inner());
    std::fs::create_dir_all(path.parent().ok_or("No folder.")?).map_err(|e| e.to_string())?;
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(path).map_err(|e| e.to_string())?;
    f.write_all(bytes).map_err(|e| format!("The recording could not be saved: {}", e))
}

/// Where the recording is: the place the person chose, or the pieces that came in.
pub fn recording_at(app: &AppHandle, id: &str, name: &str, chosen: Option<&str>) -> Result<(PathBuf, bool), String> {
    use tauri_plugin_fs::FsExt;
    match chosen {
        Some(p) => {
            // Only what the person chose in the file window.
            let p = PathBuf::from(p);
            if !app.fs_scope().is_allowed(&p) || !p.is_file() {
                return Err("This file cannot be opened.".into());
            }
            Ok((p, false))
        }
        None => Ok((piece_path(app, id, name)?, true)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn speech_becomes_a_page_for_each_minute() {
        let json = r#"{"transcription":[
            {"offsets":{"from":0,"to":900},"text":" Good morning."},
            {"offsets":{"from":59000,"to":60100},"text":" The valve"},
            {"offsets":{"from":61500,"to":63000},"text":" opens at 330 bar."},
            {"offsets":{"from":70000,"to":71000},"text":" [BLANK_AUDIO]"},
            {"offsets":{"from":80000,"to":109980},"text":" Thank you."},
            {"offsets":{"from":110000,"to":120000},"text":" ."},
            {"offsets":{"from":3727000,"to":3728000},"text":" Thanks."},
            {"offsets":{"from":3729000,"to":3730000},"text":" Thanks."},
            {"offsets":{"from":3731000,"to":3732000},"text":" Thanks."}]}"#;
        let pages = minutes(&lines(json).unwrap());
        assert_eq!(pages[0], Page { number: 1, text: "[0:00] Good morning.\n[0:59] The valve".into() });
        assert_eq!(pages[1], Page { number: 2, text: "[1:01] opens at 330 bar.".into() });
        // An hour on, and the third time of the same line is left out.
        assert_eq!(pages[2], Page { number: 63, text: "[1:02:07] Thanks.\n[1:02:09] Thanks.".into() });
        assert!(lines("not json").is_err());
        assert_eq!(percent("whisper_print_progress_callback: progress =  45%"), Some(0.45));
        assert_eq!(percent("load_backend: loaded"), None);
    }

    #[test]
    fn only_the_program_and_its_libraries_are_unpacked() {
        let dir = std::env::temp_dir().join(format!("anukri-voice-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let zip = dir.join("p.zip");
        let mut z = zip::ZipWriter::new(std::fs::File::create(&zip).unwrap());
        for n in ["Release/whisper-cli.exe", "Release/ggml.dll", "Release/llama.dll", "Release/other.exe", "../../evil.dll"] {
            z.start_file(n, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(b"x").unwrap();
        }
        z.finish().unwrap();
        unpack(&zip, &dir.join("program")).unwrap();
        let mut got: Vec<_> = std::fs::read_dir(dir.join("program")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        got.sort();
        assert_eq!(got, ["evil.dll", "ggml.dll", "whisper-cli.exe"]);
        assert!(!dir.parent().unwrap().join("evil.dll").exists());
        assert_eq!(sha256(&dir.join("program").join("ggml.dll")).unwrap(), "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
