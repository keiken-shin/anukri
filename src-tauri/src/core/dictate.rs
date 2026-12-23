//! Dictation (T8.20): you talk, and the words land in the chat box.
//!
//! The microphone is read here and not in the page: Windows asks nothing on
//! top, and the sound never goes through the web view. It is written to a file
//! only because the speech model reads files, and that file is gone as soon as
//! the words are there.

use crate::core::{sound, voice};
use serde::Serialize;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

/// A forgotten microphone stops by itself. Must match `LONGEST` in `dictationStore.ts`.
const LONGEST: f64 = 600.0;

struct Open {
    stop: Arc<AtomicBool>,
    /// True when somebody spoke.
    done: oneshot::Receiver<Result<bool, String>>,
    work: voice::Work,
}

static OPEN: Mutex<Option<Open>> = Mutex::new(None);

fn open() -> std::sync::MutexGuard<'static, Option<Open>> {
    OPEN.lock().unwrap_or_else(|e| e.into_inner())
}

/// What the page shows while you talk.
#[derive(Serialize, Clone)]
struct Now {
    secs: f64,
    level: f32,
}

/// Open the microphone. Comes back when it hears, so nobody talks to a
/// microphone that is still starting.
#[tauri::command]
pub async fn dictate_start(app: AppHandle) -> Result<(), String> {
    let work = voice::work(&app)?;
    let before = open().take();
    close(before).await;
    let (stop, to) = (Arc::new(AtomicBool::new(false)), work.0.join("in.wav"));
    let (tell_done, done) = oneshot::channel();
    let (tell_ready, ready) = oneshot::channel();
    let mine = stop.clone();
    std::thread::spawn(move || {
        let ready = Mutex::new(Some(tell_ready));
        let heard = Mutex::new((Vec::new(), Instant::now()));
        let out = listen(&to, &|secs, level| {
            if let Some(r) = ready.lock().unwrap_or_else(|e| e.into_inner()).take() {
                let _ = r.send(Ok(()));
            }
            let mut heard = heard.lock().unwrap_or_else(|e| e.into_inner());
            heard.0.push(level);
            if heard.1.elapsed() > Duration::from_millis(70) {
                heard.1 = Instant::now();
                let _ = app.emit("dictating", Now { secs, level });
            }
            secs < LONGEST && !mine.load(Relaxed)
        });
        if let (Err(e), Some(r)) = (&out, ready.lock().unwrap_or_else(|e| e.into_inner()).take()) {
            let _ = r.send(Err(e.clone()));
        }
        let levels = heard.into_inner().unwrap_or_else(|e| e.into_inner()).0;
        let _ = tell_done.send(out.map(|_| spoke(levels)));
    });
    let opened = tokio::time::timeout(Duration::from_secs(8), ready).await;
    let one = Open { stop, done, work };
    match opened {
        Ok(Ok(Ok(()))) => {
            *open() = Some(one);
            Ok(())
        }
        other => {
            close(Some(one)).await;
            Err(match other {
                Ok(Ok(Err(e))) => e,
                _ => "The microphone does not answer. Check that it is connected and chosen in Windows.".into(),
            })
        }
    }
}

/// Close the microphone. With `keep`, gives the words back.
#[tauri::command]
pub async fn dictate_stop(keep: bool, language: Option<String>, app: AppHandle) -> Result<Option<String>, String> {
    let Some(one) = open().take() else { return Ok(None) };
    if !keep {
        close(Some(one)).await;
        return Ok(None);
    }
    one.stop.store(true, Relaxed);
    let spoken = tokio::time::timeout(Duration::from_secs(8), one.done)
        .await
        .map_err(|_| "The microphone does not answer.")?
        .map_err(|e| e.to_string())??;
    let lines = if spoken { voice::hear(&app, &one.work, language.as_deref().unwrap_or("auto"), &|_| true).await? } else { vec![] };
    if lines.is_empty() {
        return Err("Anukri heard no words. Check that the right microphone is chosen in Windows.".into());
    }
    Ok(Some(lines.into_iter().map(|(_, t)| t).collect::<Vec<_>>().join(" ")))
}

/// Stop, and wait until the file is let go, so its folder can be removed.
async fn close(one: Option<Open>) {
    if let Some(one) = one {
        one.stop.store(true, Relaxed);
        let _ = tokio::time::timeout(Duration::from_secs(8), one.done).await;
        drop(one.work);
    }
}

/// The microphone, or for a check of a build in progress, a WAV file (16 kHz,
/// one channel) in its place, at the speed of speech.
fn listen(to: &Path, go_on: &dyn Fn(f64, f32) -> bool) -> Result<f64, String> {
    #[cfg(debug_assertions)]
    if let Ok(from) = std::env::var("ANUKRI_MIC_FROM") {
        let wav = std::fs::read(from).map_err(|e| e.to_string())?;
        std::fs::write(to, &wav).map_err(|e| e.to_string())?;
        let mut secs = 0.0;
        for piece in wav[44..].chunks(1600) {
            std::thread::sleep(Duration::from_millis(50));
            secs += 0.05;
            if !go_on(secs, sound::loudness(piece)) {
                break;
            }
        }
        return Ok(secs);
    }
    sound::record(to, go_on)
}

/// Did somebody speak? Speech is clearly louder than its own pauses, and the
/// noise of a room is not. Without this the speech model writes "Thank you."
/// for a quiet room.
// ponytail: two fixed numbers. If soft voices are missed, lower them here.
fn spoke(mut levels: Vec<f32>) -> bool {
    levels.sort_by(f32::total_cmp);
    let at = |part: f32| levels.get((levels.len() as f32 * part) as usize).copied().unwrap_or(0.0);
    let (pause, voice) = (at(0.1), at(0.95));
    voice >= 0.004 && voice >= pause * 2.0
}

#[cfg(test)]
mod tests {
    use super::spoke;

    #[test]
    fn a_room_is_not_a_voice() {
        assert!(!spoke(vec![]));
        assert!(!spoke(vec![0.0; 100]), "a muted microphone");
        assert!(!spoke((0..100).map(|i| 0.02 + (i % 7) as f32 * 0.001).collect()), "a fan");
        // One short word in three seconds, and somebody who talks on and on.
        assert!(spoke((0..60).map(|i| if (20..27).contains(&i) { 0.05 } else { 0.003 }).collect()));
        assert!(spoke((0..200).map(|i| if i % 6 == 0 { 0.004 } else { 0.08 }).collect()));
    }
}
