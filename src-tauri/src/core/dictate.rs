//! Dictation (T8.20): you talk, and the words land in the chat box.
//!
//! The microphone is read here and not in the page: Windows asks nothing on
//! top, and the sound never goes through the web view. It is written to a file
//! only because the speech model reads files, and that file is gone as soon as
//! the words are there.

use crate::core::voice::Line;
use crate::core::{ledger, sound, voice};
use crate::db::Database;
use serde::Serialize;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

/// A forgotten microphone stops by itself. Must match `LONGEST` in `dictationStore.ts`.
const LONGEST: f64 = 600.0;
/// Bytes of sound in a second: 16 kHz, one channel, 16 bits.
const SECOND: usize = 32_000;

struct Open {
    stop: Arc<AtomicBool>,
    done: oneshot::Receiver<Result<f64, String>>,
    heard: Arc<Mutex<Vec<u8>>>,
    language: String,
    work: voice::Work,
    /// Writes the words while you talk, where the computer is fast enough.
    follow: Option<tauri::async_runtime::JoinHandle<()>>,
}

static OPEN: Mutex<Option<Open>> = Mutex::new(None);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// What the page shows while you talk.
#[derive(Serialize, Clone)]
struct Now {
    secs: f64,
    level: f32,
}

/// The microphones that are connected now.
#[tauri::command]
pub async fn microphones() -> Result<Vec<sound::Microphone>, String> {
    tauri::async_runtime::spawn_blocking(sound::microphones).await.map_err(|e| e.to_string())?
}

/// Open the microphone. Comes back when it hears, so nobody talks to a
/// microphone that is still starting.
#[tauri::command]
pub async fn dictate_start(app: AppHandle) -> Result<(), String> {
    let work = voice::work(&app)?;
    let before = lock(&OPEN).take();
    close(before).await;
    let (language, microphone) = {
        let db = app.state::<Database>();
        (ledger::setting(&db, "dictation_language").unwrap_or("auto".into()), ledger::setting(&db, "microphone").unwrap_or_default())
    };
    let (stop, heard, to) = (Arc::new(AtomicBool::new(false)), Arc::new(Mutex::new(Vec::new())), work.0.join("in.wav"));
    let (tell_done, done) = oneshot::channel();
    let (tell_ready, ready) = oneshot::channel();
    let (mine, keep, page) = (stop.clone(), heard.clone(), app.clone());
    std::thread::spawn(move || {
        let ready = Mutex::new(Some(tell_ready));
        let told = Mutex::new(Instant::now());
        let out = listen(&to, &microphone, &|secs, pcm| {
            if let Some(r) = lock(&ready).take() {
                let _ = r.send(Ok(()));
            }
            lock(&keep).extend_from_slice(pcm);
            let mut told = lock(&told);
            if told.elapsed() > Duration::from_millis(70) {
                *told = Instant::now();
                let _ = page.emit("dictating", Now { secs, level: sound::loudness(pcm) });
            }
            secs < LONGEST && !mine.load(Relaxed)
        });
        if let (Err(e), Some(r)) = (&out, lock(&ready).take()) {
            let _ = r.send(Err(e.clone()));
        }
        let _ = tell_done.send(out);
    });
    let opened = tokio::time::timeout(Duration::from_secs(8), ready).await;
    let mut one = Open { stop, done, heard, language, work, follow: None };
    match opened {
        Ok(Ok(Ok(()))) => {
            if voice::fast() {
                one.follow = Some(tauri::async_runtime::spawn(follow(app, one.heard.clone(), one.stop.clone(), one.language.clone())));
            }
            *lock(&OPEN) = Some(one);
            Ok(())
        }
        other => {
            close(Some(one)).await;
            Err(match other {
                Ok(Ok(Err(e))) => e,
                _ => "The microphone does not answer. Check that it is connected.".into(),
            })
        }
    }
}

/// Close the microphone. With `keep`, gives the words back.
#[tauri::command]
pub async fn dictate_stop(keep: bool, app: AppHandle) -> Result<Option<String>, String> {
    let Some(mut one) = lock(&OPEN).take() else { return Ok(None) };
    if !keep {
        close(Some(one)).await;
        return Ok(None);
    }
    one.stop.store(true, Relaxed);
    let said = async {
        tokio::time::timeout(Duration::from_secs(8), &mut one.done)
            .await
            .map_err(|_| "The microphone does not answer.")?
            .map_err(|e| e.to_string())??;
        let spoken = spoke(&lock(&one.heard));
        // All of it once more, and not the words shown so far: the model hears
        // better with what comes before and after.
        if spoken { voice::hear(&app, &one.work, &one.language, &|_| true).await } else { Ok(vec![]) }
    }
    .await;
    if let Some(f) = one.follow.take() {
        let _ = f.await;
    }
    let lines = said?;
    if lines.is_empty() {
        return Err("Anukri heard no words. Check that the right microphone is chosen in Settings, under Voice.".into());
    }
    Ok(Some(text(&lines)))
}

/// Stop, and wait until the file is let go, so its folder can be removed.
async fn close(one: Option<Open>) {
    if let Some(one) = one {
        one.stop.store(true, Relaxed);
        let _ = tokio::time::timeout(Duration::from_secs(8), one.done).await;
        if let Some(f) = one.follow {
            let _ = f.await;
        }
        drop(one.work);
    }
}

/// Show the words while you talk: about each second, read what was said since
/// the last settled line, and tell the page.
async fn follow(app: AppHandle, heard: Arc<Mutex<Vec<u8>>>, stop: Arc<AtomicBool>, language: String) {
    let Ok(work) = voice::work(&app) else { return };
    let (mut settled, mut from, mut seen) = (String::new(), 0, 0);
    while !stop.load(Relaxed) {
        let new = {
            let heard = lock(&heard);
            (heard.len() >= seen + SECOND).then(|| {
                seen = heard.len();
                heard[from..].to_vec()
            })
        };
        let Some(pcm) = new else {
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        if !spoke(&pcm) {
            // A long pause. The last second can hold the start of a word.
            if pcm.len() > 10 * SECOND {
                from = seen - SECOND;
            }
            continue;
        }
        let read = match std::fs::write(work.0.join("in.wav"), sound::wav(&pcm)) {
            Ok(()) => voice::hear_fast(&app, &work, &language, &|_| !stop.load(Relaxed)).await,
            Err(e) => Err(e.to_string()),
        };
        let lines = match read {
            Ok(lines) => lines,
            Err(e) => {
                // Only the preview is gone. The words still come at the end.
                if e != sound::STOPPED {
                    eprintln!("[dictate] no words while talking: {}", e);
                }
                return;
            }
        };
        let _ = app.emit("dictated", format!("{}{}", settled, text(&lines)));
        let (sure, bytes) = settle(&lines, pcm.len());
        settled += &sure;
        from += bytes;
    }
}

/// The lines that will not change any more, and how much of the sound they
/// take. The last line can still grow, so it is read again next time. The
/// model reads 30 seconds at once, so the rest must stay shorter than that.
fn settle(lines: &[Line], bytes: usize) -> (String, usize) {
    match lines {
        [sure @ .., last] if !sure.is_empty() && bytes > 12 * SECOND => (text(sure) + " ", (last.0 as usize * (SECOND / 1000)).min(bytes)),
        _ if bytes > 25 * SECOND => (text(lines) + " ", bytes),
        _ => (String::new(), 0),
    }
}

fn text(lines: &[Line]) -> String {
    lines.iter().map(|(_, t)| t.as_str()).collect::<Vec<_>>().join(" ")
}

/// The microphone, or for a check of a build in progress, a WAV file (16 kHz,
/// one channel) in its place, at the speed of speech.
fn listen(to: &Path, microphone: &str, go_on: &dyn Fn(f64, &[u8]) -> bool) -> Result<f64, String> {
    #[cfg(debug_assertions)]
    if let Ok(from) = std::env::var("ANUKRI_MIC_FROM") {
        let wav = std::fs::read(from).map_err(|e| e.to_string())?;
        let mut end = 44;
        for piece in wav[44..].chunks(SECOND / 20) {
            std::thread::sleep(Duration::from_millis(50));
            end += piece.len();
            if !go_on((end - 44) as f64 / SECOND as f64, piece) {
                break;
            }
        }
        std::fs::write(to, sound::wav(&wav[44..end])).map_err(|e| e.to_string())?;
        return Ok((end - 44) as f64 / SECOND as f64);
    }
    sound::record(to, microphone, go_on)
}

/// Did somebody speak? Speech is clearly louder than its own pauses, and the
/// noise of a room is not. Without this the speech model writes "Thank you."
/// for a quiet room. Each three seconds count for themselves, so one short
/// sentence after a long wait is heard.
// ponytail: two fixed numbers. If soft voices are missed, lower them here.
fn spoke(pcm: &[u8]) -> bool {
    let levels: Vec<f32> = pcm.chunks(SECOND / 10).map(sound::loudness).collect();
    let voice = |part: &[f32]| {
        let mut part = part.to_vec();
        part.sort_by(f32::total_cmp);
        let at = |p: f32| part.get((part.len() as f32 * p) as usize).copied().unwrap_or(0.0);
        at(0.95) >= 0.004 && at(0.95) >= at(0.1) * 2.0
    };
    voice(&levels) || levels.chunks(30).any(voice)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A tenth of a second for each number, as loud as it says.
    fn sound(levels: impl IntoIterator<Item = f32>) -> Vec<u8> {
        levels.into_iter().flat_map(|l| ((l * 32768.0) as i16).to_le_bytes().repeat(SECOND / 20)).collect()
    }

    #[test]
    fn a_room_is_not_a_voice() {
        assert!(!spoke(&[]));
        assert!(!spoke(&sound([0.0; 100])), "a muted microphone");
        assert!(!spoke(&sound((0..100).map(|i| 0.02 + (i % 7) as f32 * 0.001))), "a fan");
        // One short word in six seconds, one after a long wait, and somebody who talks on and on.
        assert!(spoke(&sound((0..60).map(|i| if (20..27).contains(&i) { 0.05 } else { 0.003 }))));
        assert!(spoke(&sound((0..600).map(|i| if (550..560).contains(&i) { 0.05 } else { 0.003 }))));
        assert!(spoke(&sound((0..200).map(|i| if i % 6 == 0 { 0.004 } else { 0.08 }))));
    }

    #[test]
    fn a_line_settles_when_the_next_one_has_begun() {
        let lines: Vec<Line> = vec![(0, "One.".into()), (6_000, "Two.".into()), (11_000, "Thr".into())];
        assert_eq!(settle(&lines, 10 * SECOND), (String::new(), 0), "still short");
        assert_eq!(settle(&lines, 13 * SECOND), ("One. Two. ".into(), 11 * SECOND));
        // One line that goes on and on is cut before the model loses its start.
        assert_eq!(settle(&lines[..1], 20 * SECOND), (String::new(), 0));
        assert_eq!(settle(&lines[..1], 26 * SECOND), ("One. ".into(), 26 * SECOND));
        assert_eq!(settle(&[], 13 * SECOND), (String::new(), 0));
    }
}
