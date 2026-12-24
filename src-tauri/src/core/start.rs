//! What a person sees when Anukri cannot start.
//!
//! The packed app has no console, so a program that ends too early looks like
//! nothing at all: a click, and no window. Here it says why, and it keeps a
//! small log of the last start, also for the crashes that nobody can catch.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::Instant;

/// The window is there. A later panic is a fault in one job, not the end.
static STARTED: AtomicBool = AtomicBool::new(false);
static BEGAN: OnceLock<Instant> = OnceLock::new();

/// The log of the last start. It holds steps and versions, nothing of a person.
fn log() -> PathBuf {
    std::env::temp_dir().join("anukri-start.log")
}

pub fn note(step: &str) {
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(log()) {
        let _ = writeln!(f, "{:>6} ms  {}", BEGAN.get_or_init(Instant::now).elapsed().as_millis(), step);
    }
}

/// First of all in `run`.
pub fn watch() {
    let _ = std::fs::remove_file(log());
    note(&format!("Anukri {} starts", env!("CARGO_PKG_VERSION")));
    note(&format!("WebView2 {}", tauri::webview_version().unwrap_or_else(|e| format!("is missing: {}", e))));
    let usual = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |p| {
        usual(p);
        // Other threads do single jobs, and their faults are handled there.
        if !STARTED.load(Ordering::Relaxed) && std::thread::current().name() == Some("main") {
            let why = p.payload().downcast_ref::<String>().cloned().or_else(|| p.payload().downcast_ref::<&str>().map(|s| s.to_string()));
            let why = why.unwrap_or_else(|| "No reason was given.".into());
            note(&format!("stopped: {}", why));
            say(&format!("{}\n\nMore is in {}", why, log().display()));
        }
    }));
}

pub fn done() {
    STARTED.store(true, Ordering::Relaxed);
    note("the window is there");
}

#[cfg(windows)]
fn say(why: &str) {
    use windows::core::{w, HSTRING};
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
    unsafe { MessageBoxW(None, &HSTRING::from(why), w!("Anukri could not start"), MB_OK | MB_ICONERROR) };
}

#[cfg(not(windows))]
fn say(why: &str) {
    eprintln!("Anukri could not start: {}", why);
}
