//! Anukri's own engine: it runs the models for a person who has no model
//! server and does not want to know what that is (T10.29 to T10.31).
//!
//! It is llama.cpp, a program of its own beside Anukri. The person clicks once.
//! Then Anukri gets the program, a chat model that fits the computer, and the
//! model that searches documents. From then on it looks like any other model
//! server, at `AT`, and only this file knows that it is ours.
//!
//! It runs while Anukri runs. After ten quiet minutes it gives the memory back
//! until the next question.

use crate::core::fetch::{self, Part};
use crate::core::provider::{key, Ask, ChatMessage, Server};
use crate::core::sound::STOPPED;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// Where it listens: on this computer only, at a port that nobody else uses.
pub const AT: &str = "http://127.0.0.1:47873";
const PORT: &str = "47873";

/// A new version gets a folder of its own, by this name.
const BUILD: &str = "b13710";
const PROGRAM: Part = Part {
    file: "llama-b13710-bin-win-vulkan-x64.zip",
    from: "https://github.com/ggml-org/llama.cpp/releases/download/b13710/",
    bytes: 31_191_983,
    sha256: "0fc304dd213c509effb10065311497023d1e708f69e0a7aee3a666812d4fd0e4",
};
const EXE: &str = "llama-server.exe";

/// A model, and what it needs. The names have no colon, because llama.cpp
/// reads what comes after one in its own way.
struct Brain {
    name: &'static str,
    /// The model, then its eyes.
    files: &'static [Part],
    /// Gigabytes of graphics memory, with room for a long chat.
    card: u64,
    /// Gigabytes of normal memory, when it must do without the card.
    memory: u64,
}

/// The largest one first. How well each one does: docs/model-tests.md.
const CHAT: [Brain; 3] = [
    Brain {
        name: "qwen3.8-27b",
        files: &[
            Part {
                file: "Qwen3.8-27B-UD-Q4_K_M.gguf",
                from: "https://huggingface.co/unsloth/Qwen3.8-27B-GGUF/resolve/4af51b3542f775b0a8e4b310bfb3f17e01c306c9/",
                bytes: 16_564_259_744,
                sha256: "1bce504dfecd84153666928a41d8a66706f0158d3a317bc5196b72819d7dc529",
            },
            Part {
                file: "mmproj-BF16.gguf",
                from: "https://huggingface.co/unsloth/Qwen3.8-27B-GGUF/resolve/4af51b3542f775b0a8e4b310bfb3f17e01c306c9/",
                bytes: 931_146_432,
                sha256: "83ee4f4f205fa514161778c41df1ea14144faa0f713510893b63c2395f5c2d53",
            },
        ],
        card: 20,
        memory: 32,
    },
    Brain {
        name: "qwen3.5-9b",
        files: &[
            Part {
                file: "Qwen3.5-9B-Q4_K_M.gguf",
                from: "https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/3885219b6810b007914f3a7950a8d1b469d598a5/",
                bytes: 5_680_522_464,
                sha256: "03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8",
            },
            Part {
                file: "mmproj-BF16.gguf",
                from: "https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/3885219b6810b007914f3a7950a8d1b469d598a5/",
                bytes: 921_705_024,
                sha256: "853698ce7aa6c7ba732478bad280240969ddf7b0fcbf93900046f63903a83383",
            },
        ],
        card: 8,
        memory: 16,
    },
    Brain {
        name: "qwen3.5-4b",
        files: &[
            Part {
                file: "Qwen3.5-4B-Q4_K_M.gguf",
                from: "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/",
                bytes: 2_740_937_888,
                sha256: "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
            },
            Part {
                file: "mmproj-BF16.gguf",
                from: "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/",
                bytes: 675_569_344,
                sha256: "302b92d565080b9cc0281186979ae75a7429ec23d14f6f7607a035539b21f3a6",
            },
        ],
        card: 6,
        // Measured: 6 GB with the search model, and Windows needs its own.
        memory: 12,
    },
];
/// The same file as `qwen3-embedding:0.6b` in Ollama.
const SEARCH: Brain = Brain {
    name: "qwen3-embedding-0.6b",
    files: &[Part {
        file: "Qwen3-Embedding-0.6B-Q8_0.gguf",
        from: "https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/370f27d7550e0def9b39c1f16d3fbaa13aa67728/",
        bytes: 639_150_592,
        sha256: "06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439",
    }],
    card: 0,
    memory: 0,
};

impl Brain {
    fn bytes(&self) -> u64 {
        self.files.iter().map(|p| p.bytes).sum()
    }
    fn dir(&self, home: &Path) -> PathBuf {
        home.join("models").join(self.name)
    }
    fn here(&self, home: &Path) -> bool {
        self.files.iter().all(|p| p.here(&self.dir(home)))
    }
    /// Bytes that must still come in.
    fn missing(&self, home: &Path) -> u64 {
        let dir = self.dir(home);
        self.files.iter().filter(|p| !p.here(&dir)).map(|p| p.bytes - p.begun(&dir)).sum()
    }
    /// How it would do here: `Some(true)` is quick, `Some(false)` is slow, and
    /// `None` means that it does not fit.
    fn fits(&self, card: u64, memory: u64) -> Option<bool> {
        if card >= self.card {
            Some(true)
        } else {
            (memory >= self.memory).then_some(false)
        }
    }
}

/// Bytes as the gigabytes on the box: a card sold as 8 GB says a little less.
fn gb(bytes: u64) -> u64 {
    (bytes as f64 / (1u64 << 30) as f64).round() as u64
}

/// The size of a model of ours, for the list.
pub fn size_of(name: &str) -> u64 {
    CHAT.iter().chain([&SEARCH]).find(|b| b.name == name).map_or(0, Brain::bytes)
}

// ── its folder ────────────────────────────────────────────────────────────────

static HOME: OnceLock<PathBuf> = OnceLock::new();
static GETTING: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);
/// The chat model to load first.
static FIRST: Mutex<String> = Mutex::new(String::new());

fn home() -> Result<&'static Path, String> {
    HOME.get().map(PathBuf::as_path).ok_or_else(|| "The folder of the engine is not known yet.".into())
}

fn has_program(home: &Path) -> bool {
    home.join(BUILD).join(EXE).is_file()
}

/// It can run: the program, the search model and a chat model are here.
fn ready(home: &Path) -> bool {
    has_program(home) && SEARCH.here(home) && CHAT.iter().any(|b| b.here(home))
}

/// In setup. `first`: the model of a new chat, when the engine is in use.
/// Then it starts at once, so that it is awake before the first question.
pub fn begin(data: &Path, first: Option<String>) {
    let _ = HOME.set(data.join("engine"));
    if let Some(first) = first {
        *FIRST.lock().unwrap_or_else(|e| e.into_inner()) = first;
        tauri::async_runtime::spawn(async {
            if let Err(e) = ensure().await {
                eprintln!("[engine] {}", e);
            }
        });
    }
}

/// What llama.cpp has to know about the models. Only names without the whole
/// folder, because a Windows folder can have letters that it cannot read.
fn list(home: &Path, first: &str, processor: bool) -> String {
    let mut s = String::from("version = 1\n[*]\nctx-size = 32768\nparallel = 1\n");
    if processor {
        s.push_str("device = none\n");
    }
    // The model keeps the chat in half the room. On a card with 8 GB that made
    // `qwen3.5-9b` almost twice as fast: 34 tokens a second, not 19.
    for b in CHAT.iter().filter(|b| b.here(home)) {
        s.push_str(&format!("[{0}]\nmodel = models/{0}/{1}\nmmproj = models/{0}/{2}\ncache-type-k = q8_0\ncache-type-v = q8_0\n", b.name, b.files[0].file, b.files[1].file));
        if b.name == first {
            s.push_str("load-on-startup = true\n");
        }
    }
    s.push_str(&format!("[{0}]\nmodel = models/{0}/{1}\nembeddings = true\nctx-size = 4096\nbatch-size = 4096\nubatch-size = 4096\nload-on-startup = true\n", SEARCH.name, SEARCH.files[0].file));
    s
}

/// This file is here when the processor alone was faster, or the only way.
fn processor_only(home: &Path) -> PathBuf {
    home.join("processor-only")
}

// ── running ───────────────────────────────────────────────────────────────────

struct Running {
    child: std::process::Child,
    _job: job::Job,
}

/// Dropping it stops the engine.
static RUNNING: tokio::sync::Mutex<Option<Running>> = tokio::sync::Mutex::const_new(None);

/// Start it if it does not run. Everything that asks our engine comes through
/// here, so it is also back after it broke down.
pub async fn ensure() -> Result<(), String> {
    let home = home()?;
    let mut now = RUNNING.lock().await;
    // "Start like new" throws all keys away, and then the old one is of no use.
    if key::read(AT).is_some() {
        if now.as_mut().is_some_and(|r| matches!(r.child.try_wait(), Ok(None))) {
            return Ok(());
        }
        // Another window of Anukri may have it already.
        if now.is_none() && answers("v1/models").await {
            return Ok(());
        }
    }
    if !ready(home) {
        return Err("Anukri's own engine is not on this computer. Set it up in Settings, under Models.".into());
    }
    *now = None;
    *now = Some(start(home).await?);
    Ok(())
}

async fn restart(home: &Path) -> Result<(), String> {
    let mut now = RUNNING.lock().await;
    *now = None;
    *now = Some(start(home).await?);
    Ok(())
}

async fn answers(path: &str) -> bool {
    let Ok(client) = reqwest::Client::builder().timeout(Duration::from_secs(2)).build() else { return false };
    let ask = client.get(format!("{}/{}", AT, path)).bearer_auth(key::read(AT).unwrap_or_default());
    ask.send().await.is_ok_and(|r| r.status().is_success())
}

async fn start(home: &Path) -> Result<Running, String> {
    // Without a key, any web page in a browser here could ask the engine.
    let secret = match key::read(AT) {
        Some(k) => k,
        None => {
            let new = uuid::Uuid::new_v4().simple().to_string();
            key::server_key_set(AT.into(), new.clone()).await?;
            new
        }
    };
    let first = FIRST.lock().unwrap_or_else(|e| e.into_inner()).clone();
    std::fs::write(home.join("models.ini"), list(home, &first, processor_only(home).exists())).map_err(fetch::no_room)?;
    // What it says about itself. No question and no answer is in it.
    let log = std::fs::File::create(home.join("engine.log")).map_err(fetch::no_room)?;
    let mut cmd = std::process::Command::new(home.join(BUILD).join(EXE));
    cmd.current_dir(home)
        .args(["--models-preset", "models.ini", "--models-max", "2", "--sleep-idle-seconds", "600"])
        .args(["--host", "127.0.0.1", "--port", PORT, "--cors-origins", "localhost"])
        .args(["--jinja", "--offline", "--no-ui", "--no-slots"])
        // Not as an argument: those can be read by every program here.
        .env("LLAMA_API_KEY", secret)
        .stdin(std::process::Stdio::null())
        .stdout(log.try_clone().map_err(fetch::no_room)?)
        .stderr(log);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // no console window
    let failed = |why: String| format!("Anukri's own engine could not start: {}", why);
    let mut child = cmd.spawn().map_err(|e| failed(e.to_string()))?;
    let job = job::Job::around(&child).map_err(|e| {
        let _ = child.kill();
        failed(e)
    })?;
    let mut run = Running { child, _job: job };
    let begun = Instant::now();
    while begun.elapsed() < Duration::from_secs(30) {
        if let Ok(Some(end)) = run.child.try_wait() {
            return Err(failed(last_words(home).unwrap_or_else(|| end.to_string())));
        }
        if answers("health").await {
            return Ok(run);
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    Err(failed("it did not answer.".into()))
}

fn last_words(home: &Path) -> Option<String> {
    let log = std::fs::read(home.join("engine.log")).ok()?;
    let log = String::from_utf8_lossy(&log);
    log.lines().rfind(|l| !l.trim().is_empty()).map(|l| l.trim().to_string())
}

/// Windows ends everything in a job when Anukri ends, also when Anukri crashes.
/// The engine starts one more program for each model, and those are in it too.
#[cfg(windows)]
mod job {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::JobObjects::{AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE};

    pub struct Job(#[allow(dead_code)] OwnedHandle);

    impl Job {
        pub fn around(child: &std::process::Child) -> Result<Job, String> {
            let mut rules = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            rules.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            unsafe {
                let raw = CreateJobObjectW(None, None).map_err(|e| e.message())?;
                let job = Job(OwnedHandle::from_raw_handle(raw.0));
                SetInformationJobObject(raw, JobObjectExtendedLimitInformation, &rules as *const _ as _, size_of_val(&rules) as u32).map_err(|e| e.message())?;
                AssignProcessToJobObject(raw, HANDLE(child.as_raw_handle())).map_err(|e| e.message())?;
                Ok(job)
            }
        }
    }
}
// ponytail: the engine is only for Windows now, so nothing gets here.
#[cfg(not(windows))]
mod job {
    pub struct Job;
    impl Job {
        pub fn around(_: &std::process::Child) -> Result<Job, String> {
            Err("It works on Windows only, for now.".into())
        }
    }
}

// ── for the screen ────────────────────────────────────────────────────────────

/// A chat model that would run here.
#[derive(Serialize)]
pub struct Choice {
    name: &'static str,
    /// Bytes that still come in for it, with the program and the search model.
    to_get: u64,
    /// It fits on the graphics card. If not, it works, but slowly.
    quick: bool,
    here: bool,
}

#[derive(Serialize)]
pub struct Engine {
    /// It can run on this kind of computer at all.
    supported: bool,
    ready: bool,
    at: &'static str,
    /// The best one is first. Empty: this computer has too little memory.
    choices: Vec<Choice>,
    /// Free bytes on the disk.
    free: u64,
    /// Bytes that it takes there now.
    takes: u64,
}

#[tauri::command]
pub fn engine_look() -> Result<Engine, String> {
    let home = home()?;
    let rest = (if has_program(home) { 0 } else { PROGRAM.bytes - PROGRAM.begun(home) }) + SEARCH.missing(home);
    let (card, memory) = (gb(super::models::graphics_memory()), gb(space::memory()));
    let mut choices: Vec<Choice> = CHAT
        .iter()
        .filter_map(|b| Some(Choice { name: b.name, to_get: rest + b.missing(home), quick: b.fits(card, memory)?, here: b.here(home) }))
        .collect();
    // The largest quick one. When all are slow, the smallest one is the least slow.
    if choices.iter().all(|c| !c.quick) {
        choices.reverse();
    }
    let takes = CHAT.iter().chain([&SEARCH]).map(|b| b.bytes() - b.missing(home)).sum::<u64>() + if has_program(home) { PROGRAM.bytes } else { 0 };
    Ok(Engine { supported: cfg!(all(windows, target_arch = "x86_64")), ready: ready(home) && !GETTING.load(Relaxed), at: AT, choices, free: space::free(home), takes })
}

#[derive(Serialize, Clone)]
struct Getting {
    name: &'static str,
    got: u64,
    size: u64,
    /// Everything is here, and it tries itself out.
    trying: bool,
}

/// Get everything for this chat model, and try it. Goes on where it stopped
/// the last time. The screen can ask only for the models on the list here.
#[tauri::command]
pub async fn engine_set_up(app: AppHandle, name: String) -> Result<(), String> {
    let brain = CHAT.iter().find(|b| b.name == name).ok_or("Anukri does not know this model.")?;
    if GETTING.swap(true, Relaxed) {
        return Err("A model is already on its way.".into());
    }
    STOP.store(false, Relaxed);
    let done = set_up(brain, |now| {
        let _ = app.emit("engine-getting", now);
    })
    .await;
    GETTING.store(false, Relaxed);
    done
}

#[tauri::command]
pub fn engine_stop() {
    STOP.store(true, Relaxed);
}

/// Take it off this computer again, with its models.
#[tauri::command]
pub async fn engine_remove() -> Result<(), String> {
    if GETTING.load(Relaxed) {
        return Err("A model is still on its way. Stop that first.".into());
    }
    let home = home()?;
    let mut now = RUNNING.lock().await;
    if let Some(mut run) = now.take() {
        let _ = run.child.kill();
        let _ = run.child.wait();
    }
    // The programs it started take a moment to end, and hold their files.
    for tries in 0.. {
        match std::fs::remove_dir_all(home) {
            Err(e) if home.exists() && tries < 30 => {
                eprintln!("[engine] not removed yet: {}", e);
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
            Err(e) if home.exists() => return Err(format!("The engine could not be removed: {}", e)),
            _ => break,
        }
    }
    key::server_key_set(AT.into(), String::new()).await
}

async fn set_up(brain: &'static Brain, tell: impl Fn(Getting)) -> Result<(), String> {
    let home = home()?;
    let program = has_program(home);
    let missing = brain.missing(home) + SEARCH.missing(home) + if program { 0 } else { PROGRAM.bytes - PROGRAM.begun(home) };
    // The program is larger once it is unpacked, and a full disk is bad for everything else.
    let (free, needs) = (space::free(home), missing + 1_500_000_000);
    if missing > 0 && free < needs {
        return Err(format!("There is too little free space on the disk. Anukri needs {:.1} GB, and {:.1} GB is free.", needs as f64 / 1e9, free as f64 / 1e9));
    }
    let size = brain.bytes() + SEARCH.bytes() + PROGRAM.bytes;
    let say = |got: u64, trying: bool| tell(Getting { name: brain.name, got: got.min(size), size, trying });
    let mut before = 0;
    if !program {
        fetch::get_program(&PROGRAM, home, BUILD, EXE, needed, &STOP, |have| say(have, false)).await?;
    }
    before += PROGRAM.bytes;
    for b in [&SEARCH, brain] {
        for p in b.files {
            if !p.here(&b.dir(home)) {
                fetch::get(p, &b.dir(home), &STOP, |have| say(before + have, false)).await?;
            }
            before += p.bytes;
        }
    }
    say(size, true);
    *FIRST.lock().unwrap_or_else(|e| e.into_inner()) = brain.name.into();
    try_out(home, brain).await
}

/// What the server needs out of the zip, which has many more programs in it.
fn needed(file: &str) -> bool {
    file.starts_with("LICENSE") || (file.ends_with(".dll") && file != "ggml-rpc.dll" && (!file.ends_with("-impl.dll") || file == "llama-server-impl.dll"))
}

/// Ask it something for real. The first question also prepares the card, which
/// takes up to half a minute, so that nobody waits for it later.
///
/// A model that does not fit on the card can be faster without it: a graphics
/// chip inside the processor often is slower than the processor. So both are
/// measured, and the faster one stays.
async fn try_out(home: &Path, brain: &Brain) -> Result<(), String> {
    let alone = processor_only(home);
    let strong = gb(super::models::graphics_memory()) >= brain.card;
    if strong {
        let _ = std::fs::remove_file(&alone);
        match one_try(home, brain).await {
            Err(e) if e != STOPPED => eprintln!("[engine] not on the card: {}", e),
            done => return done.map(|_| ()),
        }
    }
    std::fs::write(&alone, "").map_err(fetch::no_room)?;
    let without = one_try(home, brain).await;
    if strong {
        return without.map(|_| ());
    }
    stopped()?;
    std::fs::remove_file(&alone).map_err(|e| e.to_string())?;
    // One that takes longer than this, with its preparation, is not the faster one.
    let with_card = tokio::time::timeout(Duration::from_secs(40), one_try(home, brain)).await.unwrap_or_else(|_| Err("It took too long.".into()));
    eprintln!("[engine] with the card: {:?}, without: {:?}", with_card, without);
    match (&with_card, &without) {
        (Ok(a), Ok(b)) if a <= b => return Ok(()),
        (Ok(_), Err(_)) => return Ok(()),
        _ => stopped()?,
    }
    std::fs::write(&alone, "").map_err(fetch::no_room)?;
    without?;
    restart(home).await
}

fn stopped() -> Result<(), String> {
    if STOP.load(Relaxed) {
        Err(STOPPED.into())
    } else {
        Ok(())
    }
}

/// How long it takes to read about 500 tokens and to say a word.
async fn one_try(home: &Path, brain: &Brain) -> Result<Duration, String> {
    tokio::select! {
        took = ask_for_real(home, brain) => took,
        // An answer can take long, and Stop must work meanwhile.
        stop = async { while !STOP.load(Relaxed) { tokio::time::sleep(Duration::from_millis(200)).await } } => { let () = stop; Err(STOPPED.into()) }
    }
}

async fn ask_for_real(home: &Path, brain: &Brain) -> Result<Duration, String> {
    restart(home).await?;
    let server = Server::at(AT).await;
    let mut took = Duration::ZERO;
    // The first time does not count: it loads the model.
    for start in ["First", "Second"] {
        let text: String = (1..30).map(|n| format!("{} note {}: the pump was checked on day {}. ", start, n * 7, n)).collect();
        let ask = Ask {
            model: brain.name.into(),
            messages: vec![ChatMessage::new("user", format!("{}\nSay hello in one word.", text))],
            no_thoughts: true,
            most: Some(16),
            ..Default::default()
        };
        let begun = Instant::now();
        if server.ask(&ask).await?.text.trim().is_empty() {
            return Err("The model gave no answer.".into());
        }
        took = begun.elapsed();
    }
    if server.vectors(SEARCH.name, &["hello".into()]).await?.first().is_none_or(Vec::is_empty) {
        return Err("The model that searches documents gave no answer.".into());
    }
    Ok(took)
}

#[cfg(windows)]
mod space {
    use std::path::Path;
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    /// Bytes of normal memory in this computer.
    pub fn memory() -> u64 {
        let mut m = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        unsafe { GlobalMemoryStatusEx(&mut m) }.map_or(0, |_| m.ullTotalPhys)
    }

    /// Bytes that are free for this person on the disk of this folder.
    pub fn free(dir: &Path) -> u64 {
        let there = dir.ancestors().find(|d| d.exists()).unwrap_or(dir);
        let mut free = 0;
        unsafe { GetDiskFreeSpaceExW(&HSTRING::from(there), Some(&mut free), None, None) }.map_or(0, |_| free)
    }
}
#[cfg(not(windows))]
mod space {
    pub fn memory() -> u64 {
        0
    }
    pub fn free(_: &std::path::Path) -> u64 {
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_model_is_offered_only_where_it_runs() {
        let on = |card, memory| CHAT.iter().map(|b| b.fits(card, memory)).collect::<Vec<_>>();
        assert_eq!(on(24, 32), [Some(true); 3]);
        assert_eq!(on(12, 32), [Some(false), Some(true), Some(true)]);
        // An office laptop, then an old one.
        assert_eq!(on(0, 16), [None, Some(false), Some(false)]);
        assert_eq!(on(0, 8), [None, None, None]);
        // A good card needs no more normal memory than that.
        assert_eq!(on(8, 8), [None, Some(true), Some(true)]);
    }

    #[test]
    fn the_list_has_only_what_is_here_and_no_whole_folder() {
        let home = std::env::temp_dir().join(format!("anukri-engine-{}", uuid::Uuid::new_v4()));
        let make = |b: &Brain| {
            std::fs::create_dir_all(b.dir(&home)).unwrap();
            for p in b.files {
                std::fs::File::create(b.dir(&home).join(p.file)).unwrap().set_len(if b.name == SEARCH.name { p.bytes } else { 1 }).unwrap();
            }
        };
        make(&SEARCH);
        make(&CHAT[2]);
        // A model that is only half here does not count.
        assert!(SEARCH.here(&home) && !CHAT[2].here(&home) && !ready(&home));
        let s = list(&home, CHAT[2].name, true);
        assert!(!s.contains("qwen3.5-4b") && s.contains("[qwen3-embedding-0.6b]\nmodel = models/qwen3-embedding-0.6b/"), "{s}");
        assert!(s.contains("device = none") && !list(&home, "", false).contains("device"));
        assert!(!s.contains(&*home.to_string_lossy()) && s.is_ascii());
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn only_the_server_is_taken_out_of_the_zip() {
        for yes in ["ggml-vulkan.dll", "ggml-cpu-zen4.dll", "llama-server-impl.dll", "libomp.dll", "mtmd.dll", "LICENSE-LLVM-OpenMP"] {
            assert!(needed(yes), "{yes}");
        }
        for no in ["llama-cli.exe", "llama-connect.exe", "llama-cli-impl.dll", "ggml-rpc.dll"] {
            assert!(!needed(no), "{no}");
        }
    }

    #[test]
    fn the_search_model_is_the_one_that_anukri_asks_for() {
        let ours = crate::core::provider::Model { id: SEARCH.name.into(), ..Default::default() };
        assert_eq!(crate::core::provider::same(&[ours], crate::core::jobs::DEFAULT_EMBED_MODEL).as_deref(), Some(SEARCH.name));
        assert!(crate::core::provider::root(AT) == AT && AT.ends_with(PORT));
        assert_eq!(size_of("qwen3.5-4b"), 3_416_507_232);
    }
}
