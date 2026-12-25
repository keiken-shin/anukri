//! Getting a first model, from inside Anukri (T8.23).
//!
//! Ollama does the download. Anukri only says which model fits this computer,
//! asks for it, and shows how far it is. The screen can ask only for the
//! models on the list here.

use crate::core::jobs::DEFAULT_EMBED_MODEL;
use crate::core::provider::Server;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// A model to get. The size is what comes in, from its page in the Ollama library.
#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct Offer {
    name: &'static str,
    bytes: u64,
}

/// Chat models, and the graphics memory each one needs with room for a long
/// chat. The first one that fits is offered. All of them can use tools and
/// look at pictures. How well each one does: docs/model-tests.md.
const CHAT: [(u64, Offer); 3] = [
    (20, Offer { name: "qwen3.8:27b", bytes: 17_740_000_000 }),
    (8, Offer { name: "qwen3.5:9b", bytes: 6_550_000_000 }),
    (0, Offer { name: "qwen3.5:4b", bytes: 3_320_000_000 }),
];
/// Finds the passages in documents. Without it, documents cannot be searched.
const SEARCH: Offer = Offer { name: DEFAULT_EMBED_MODEL, bytes: 640_000_000 };

/// The event a page listens to while a model comes in.
const EVENT: &str = "model-getting";
static GETTING: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);

#[derive(Serialize)]
pub struct Advice {
    chat: Offer,
    search: Offer,
    /// The search model is on the server already.
    search_here: bool,
    /// Memory of the graphics card, in bytes. 0 when it is not known, or when
    /// the models run on another computer.
    graphics: u64,
}

#[derive(Serialize, Clone)]
struct Getting {
    name: &'static str,
    got: u64,
    size: u64,
}

fn that_fits(graphics: u64) -> Offer {
    // A card sold as 8 GB says a little less.
    let gb = (graphics as f64 / (1u64 << 30) as f64).round() as u64;
    CHAT.iter().find(|(needs, _)| gb >= *needs).map_or(CHAT[2].1, |(_, o)| *o)
}

fn is_here(endpoint: &str) -> bool {
    tauri::Url::parse(endpoint).ok().and_then(|u| u.host_str().map(str::to_string)).is_some_and(|h| ["127.0.0.1", "localhost", "[::1]"].contains(&h.as_str()))
}

/// The memory of the largest graphics card.
#[cfg(windows)]
pub fn graphics_memory() -> u64 {
    use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1};
    let Ok(factory) = (unsafe { CreateDXGIFactory1::<IDXGIFactory1>() }) else { return 0 };
    (0..)
        .map_while(|i| unsafe { factory.EnumAdapters1(i) }.ok())
        .filter_map(|a| unsafe { a.GetDesc1() }.ok())
        .map(|d| d.DedicatedVideoMemory as u64)
        .max()
        .unwrap_or(0)
}
// ponytail: other systems get the smallest model. Ask Metal or nvidia-smi when
// Anukri ships for them.
#[cfg(not(windows))]
pub fn graphics_memory() -> u64 {
    0
}

/// Which models to get for this computer.
#[tauri::command]
pub async fn model_advice(endpoint: String) -> Advice {
    let graphics = if is_here(&endpoint) { graphics_memory() } else { 0 };
    Advice { chat: that_fits(graphics), search: SEARCH, search_here: crate::core::jobs::search_home(&endpoint, SEARCH.name).await.is_some(), graphics }
}

/// What Ollama says while a model comes in: one JSON object on each line, and
/// a model is several files.
#[derive(Default)]
struct Reply {
    rest: Vec<u8>,
    files: HashMap<String, u64>,
    done: bool,
}

impl Reply {
    fn read(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.rest.extend_from_slice(bytes);
        while let Some(end) = self.rest.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = self.rest.drain(..=end).collect();
            let Ok(v) = serde_json::from_slice::<Value>(&line) else { continue };
            if let Some(e) = v["error"].as_str() {
                return Err(format!("Ollama could not get the model: {}", e));
            }
            if let (Some(file), Some(got)) = (v["digest"].as_str(), v["completed"].as_u64()) {
                self.files.insert(file.to_string(), got);
            }
            self.done |= v["status"] == "success";
        }
        Ok(())
    }
    fn got(&self) -> u64 {
        self.files.values().sum()
    }
}

/// Ask Ollama to get a model, and wait until it is there. Asked again after a
/// stop, Ollama goes on where it was.
#[tauri::command]
pub async fn model_get(app: AppHandle, endpoint: String, name: String) -> Result<(), String> {
    let offer = CHAT.iter().map(|(_, o)| *o).chain([SEARCH]).find(|o| o.name == name).ok_or("Anukri cannot get this model.")?;
    if GETTING.swap(true, Relaxed) {
        return Err("A model is already on its way.".into());
    }
    STOP.store(false, Relaxed);
    let done = get(&Server::at(&endpoint).await, offer, |got| {
        let _ = app.emit(EVENT, Getting { name: offer.name, got: got.min(offer.bytes), size: offer.bytes });
    })
    .await;
    GETTING.store(false, Relaxed);
    done
}

#[tauri::command]
pub fn model_stop() {
    STOP.store(true, Relaxed);
}

async fn get(server: &Server, offer: Offer, tell: impl Fn(u64)) -> Result<(), String> {
    let lost = |e: reqwest::Error| {
        eprintln!("[models] {}: {}", offer.name, e);
        "The download stopped. Check that Ollama is running, then try again. It goes on where it stopped.".to_string()
    };
    tell(0);
    // At the end Ollama checks the whole file, and says nothing meanwhile.
    let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(5)).read_timeout(Duration::from_secs(600)).build().map_err(lost)?;
    let ask = server.signed(client.post(format!("{}/api/pull", server.at))).json(&json!({ "model": offer.name }));
    let mut res = ask.send().await.map_err(lost)?;
    let mut reply = Reply::default();
    let mut told = std::time::Instant::now();
    loop {
        // Stop works while nothing comes in, too. Ollama stops when nobody listens.
        let next = tokio::select! {
            c = res.chunk() => Some(c.map_err(lost)?),
            _ = tokio::time::sleep(Duration::from_millis(300)) => None,
        };
        if STOP.load(Relaxed) {
            return Err(crate::core::sound::STOPPED.into());
        }
        match next {
            Some(Some(bytes)) => reply.read(&bytes)?,
            Some(None) => break,
            None => continue,
        }
        if told.elapsed() > Duration::from_millis(250) {
            told = std::time::Instant::now();
            tell(reply.got());
        }
    }
    // The last line can come without a line end.
    reply.read(b"\n")?;
    if reply.done {
        return Ok(());
    }
    Err("The download stopped early. Try again. It goes on where it stopped.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[test]
    fn the_model_fits_the_card() {
        let gb = |n: f64| that_fits((n * (1u64 << 30) as f64) as u64).name;
        assert_eq!(gb(23.6), "qwen3.8:27b");
        assert_eq!(gb(16.0), "qwen3.5:9b");
        assert_eq!(gb(7.8), "qwen3.5:9b", "a card sold as 8 GB");
        assert_eq!(gb(4.0), "qwen3.5:4b");
        assert_eq!(gb(0.0), "qwen3.5:4b");
    }

    #[test]
    fn only_this_computer_counts_as_here() {
        assert!(is_here("http://127.0.0.1:11434") && is_here("http://localhost:11434/"));
        assert!(!is_here("http://gpu-server:11434") && !is_here("nonsense"));
    }

    #[test]
    fn the_files_of_a_model_add_up() {
        let mut r = Reply::default();
        r.read(b"{\"status\":\"pulling manifest\"}\n{\"status\":\"pulling a\",\"digest\":\"a\",\"total\":10,\"comp").unwrap();
        assert_eq!(r.got(), 0);
        r.read(b"leted\":4}\n{\"digest\":\"b\",\"total\":5,\"completed\":5}\n{\"digest\":\"a\",\"total\":10,\"completed\":9}\n").unwrap();
        assert_eq!((r.got(), r.done), (14, false));
        r.read(b"{\"status\":\"success\"}\n").unwrap();
        assert!(r.done);
        assert!(r.read(b"{\"error\":\"no space left\"}\n").unwrap_err().ends_with("no space left"));
    }

    /// A server that gives one answer, and then hangs up.
    fn answers(body: &'static str) -> String {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("http://{}", l.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let _ = s.read(&mut [0u8; 4096]);
            let _ = write!(s, "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}", body.len(), body);
        });
        at
    }

    #[test]
    fn a_model_counts_as_here_only_after_success() {
        let ask = |body| tauri::async_runtime::block_on(get(&Server::with(&answers(body), &crate::core::provider::ollama::Ollama), SEARCH, |_| {}));
        assert_eq!(ask("{\"status\":\"pulling manifest\"}\n{\"status\":\"success\"}"), Ok(()));
        assert!(ask("{\"digest\":\"a\",\"completed\":4}\n").unwrap_err().contains("stopped early"));
        assert!(ask("{\"error\":\"file does not exist\"}\n").unwrap_err().contains("file does not exist"));
    }
}
