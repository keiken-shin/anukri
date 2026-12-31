//! Every program that can run a model for Anukri (T9.88).
//!
//! `Server` is what they share: an address, a key, sending a question and
//! reading the answer. `Provider` is what can differ. Its defaults are the
//! OpenAI format, because most programs speak it, so a new one says only what
//! it does in another way. To add one: implement `Provider` in its own file,
//! and put it in `ALL`.
//!
//! Which provider is at an address, the server says itself. The person only
//! gives the address. Nothing outside this folder may ask which one it is.

pub mod key;
pub mod ollama;
pub mod openai;

use crate::core::engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::sync::Mutex;
use std::time::Duration;

/// In the order they are tried: the last one knows everybody that is left.
static ALL: [&dyn Provider; 5] = [&ollama::Ollama, &openai::Own, &openai::LmStudio, &openai::LlamaCpp, &openai::OpenAi];

/// Where these programs listen when nobody changed it.
const USUAL: [&str; 5] = [
    ollama::HOME,
    "http://127.0.0.1:1234", // LM Studio
    "http://127.0.0.1:8080", // llama.cpp
    "http://127.0.0.1:1337", // Jan
    "http://127.0.0.1:8000", // vLLM
];

const QUICK: Duration = Duration::from_secs(5);

/// llama.cpp says 503 to everything until its model is loaded.
const NOT_READY: &str = "The model server is still loading its model, or has too much to do. Try again in a moment.";

// ── what goes in and what comes out, the same for all ─────────────────────────

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
    /// Pictures, as base64.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub images: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Value>,
    /// The message in our database. For us only: no server gets it.
    #[serde(default, skip_serializing)]
    pub id: Option<String>,
}

impl ChatMessage {
    pub fn new(role: &str, content: impl Into<String>) -> Self {
        Self { role: role.into(), content: content.into(), ..Default::default() }
    }
}

/// One question to a model.
#[derive(Debug, Clone, Default)]
pub struct Ask {
    pub model: String,
    pub messages: Vec<ChatMessage>,
    pub tools: Vec<Value>,
    /// Tokens it may read and write, for a server that takes this from us.
    pub room: usize,
    /// Answer at once, without reasoning first.
    pub no_thoughts: bool,
    pub temperature: Option<f64>,
    /// Tokens it may write.
    pub most: Option<usize>,
    pub stop: Vec<String>,
    /// The JSON schema that the answer must fit.
    pub shape: Option<Value>,
}

/// An answer, or a part of one that is still coming.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Piece {
    pub text: String,
    pub thinking: String,
    /// Tool calls, whole: `{ "function": { "name", "arguments" } }`.
    pub calls: Vec<Value>,
    /// Tokens read and written.
    pub read: Option<u64>,
    pub wrote: Option<u64>,
    /// Why it ended. "length": it ran out of room.
    pub end: Option<String>,
}

/// What a streamed answer said that is only whole at its end.
#[derive(Debug, Default)]
pub struct Crumbs {
    pub calls: Vec<(String, String)>,
    pub last: Piece,
}

/// What is known about one model.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Model {
    pub id: String,
    pub bytes: u64,
    pub family: String,
    /// Tokens it could take, and what the server gives it now.
    pub most: Option<u64>,
    pub given: Option<u64>,
    /// "completion", "vision", "tools", "embedding". None: the server does not say.
    pub can: Option<Vec<String>>,
}

impl Model {
    fn does(&self, what: &str) -> bool {
        self.can.as_ref().is_some_and(|c| c.iter().any(|c| c == what))
    }

    /// A model that searches documents cannot talk, and one that only reads
    /// scanned pages (`glm-ocr`, PaddleOCR) says it can, but it cannot. Neither
    /// may be picked for a chat. One that does not say what it can do is kept.
    fn talks(&self) -> bool {
        !self.id.to_lowercase().contains("ocr") && (self.can.as_ref().is_none_or(|c| c.is_empty()) || self.does("completion"))
    }
}

/// Why a server did not answer.
#[derive(Debug, Clone, PartialEq)]
pub enum No {
    Away(String),
    Key,
    /// It understood, and does not want this question.
    Refused(String),
    /// It was not started for this kind of question, like a llama.cpp without
    /// `--embeddings` that is asked to search.
    Cannot(String),
    Other(String),
}

impl fmt::Display for No {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            No::Away(why) | No::Refused(why) | No::Cannot(why) | No::Other(why) => f.write_str(why),
            No::Key => f.write_str("This server asks for a key, and does not take the one it got. Set the key in Settings, under Models."),
        }
    }
}

impl From<No> for String {
    fn from(no: No) -> String {
        no.to_string()
    }
}

// ── what can differ ───────────────────────────────────────────────────────────

pub type Later<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

pub trait Provider: Send + Sync {
    fn name(&self) -> &'static str;
    /// Whether this is the program at the address.
    fn knows<'a>(&'a self, server: &'a Server) -> Later<'a, Result<bool, No>>;

    /// It takes the size of the window from us. The others have their own.
    fn takes_room(&self) -> bool {
        false
    }
    /// It can be asked to get a model.
    fn gets_models(&self) -> bool {
        false
    }

    fn models<'a>(&'a self, server: &'a Server) -> Later<'a, Result<Vec<Model>, No>> {
        Box::pin(openai::models(server))
    }
    /// How many tokens a model gets, when the server decides that.
    fn room<'a>(&'a self, server: &'a Server, model: &'a str) -> Later<'a, Option<usize>> {
        Box::pin(openai::room(self.models(server), model))
    }

    fn chat_path(&self) -> &'static str {
        "v1/chat/completions"
    }
    fn chat_body(&self, ask: &Ask, stream: bool) -> Value {
        openai::question(ask, stream)
    }
    /// Take something out of a refused question that this server may not know.
    /// False: there is nothing left to take out.
    fn simpler(&self, body: &mut Value) -> bool {
        openai::without_a_switch(body)
    }
    /// A whole answer.
    fn answer(&self, v: &Value) -> Piece {
        openai::answer(v)
    }
    /// One line of a streamed answer.
    fn line(&self, line: &str, crumbs: &mut Crumbs) -> Result<Option<Piece>, String> {
        openai::line(line, crumbs)
    }

    fn search_path(&self) -> &'static str {
        "v1/embeddings"
    }
    fn search_body(&self, model: &str, texts: &[String]) -> Value {
        serde_json::json!({ "model": model, "input": texts })
    }
    /// The numbers for each text, in the order of the texts.
    fn vectors<'a>(&self, v: &'a Value) -> Vec<&'a Value> {
        v["data"].as_array().into_iter().flatten().map(|d| &d["embedding"]).collect()
    }
}

// ── what they share ───────────────────────────────────────────────────────────

#[derive(Clone)]
pub struct Server {
    /// The address, without what people copy along with it.
    pub at: String,
    key: Option<String>,
    provider: &'static dyn Provider,
}

/// Which provider was found at an address.
static KNOWN: Mutex<Option<HashMap<String, usize>>> = Mutex::new(None);

pub fn root(endpoint: &str) -> &str {
    let e = endpoint.trim().trim_end_matches('/');
    match e.strip_suffix("/v1").unwrap_or(e) {
        "" => ollama::HOME,
        e => e,
    }
}

/// Why a server said no, in its own words.
fn reason(v: &Value) -> Option<&str> {
    v["error"].as_str().or(v["error"]["message"].as_str())
}

impl Server {
    pub(super) fn with(endpoint: &str, provider: &'static dyn Provider) -> Server {
        let at = root(endpoint).to_string();
        Server { key: key::read(&at), at, provider }
    }

    /// The server at this address. One that cannot be reached counts as
    /// Ollama: then the real call fails, with the real reason.
    pub async fn at(endpoint: &str) -> Server {
        if root(endpoint) == engine::AT {
            // When it cannot start, the real call says why.
            let _ = engine::ensure().await;
        }
        let known = KNOWN.lock().ok().and_then(|k| k.as_ref()?.get(root(endpoint)).copied());
        match known {
            Some(i) => Server::with(endpoint, ALL[i]),
            None => Server::look(endpoint, QUICK).await.unwrap_or_else(|_| Server::with(endpoint, ALL[0])),
        }
    }

    /// Ask the server again what it is: another program can run there now.
    pub async fn look(endpoint: &str, wait: Duration) -> Result<Server, No> {
        if root(endpoint) == engine::AT {
            engine::ensure().await.map_err(No::Away)?;
        }
        for (i, provider) in ALL.into_iter().enumerate() {
            let server = Server::with(endpoint, provider);
            let knows = tokio::time::timeout(wait, provider.knows(&server)).await.unwrap_or_else(|_| Err(No::Away(format!("No answer from {}.", server.at))));
            match knows {
                Ok(true) => {
                    if let Ok(mut known) = KNOWN.lock() {
                        known.get_or_insert_with(HashMap::new).insert(server.at.clone(), i);
                    }
                    return Ok(server);
                }
                Err(No::Other(why)) if why == NOT_READY => return Err(No::Other(why)),
                Ok(false) | Err(No::Refused(_) | No::Cannot(_) | No::Other(_)) => {}
                Err(no) => return Err(no),
            }
        }
        Err(No::Other("Something answers at this address, but it is not a model server.".into()))
    }

    fn request(&self, method: reqwest::Method, path: &str, wait: Option<Duration>) -> Result<reqwest::RequestBuilder, No> {
        let mut client = reqwest::Client::builder();
        if let Some(wait) = wait {
            client = client.timeout(wait);
        }
        let client = client.build().map_err(|e| No::Other(format!("Could not build the HTTP client: {}", e)))?;
        Ok(self.signed(client.request(method, format!("{}/{}", self.at, path))))
    }

    /// With the key of this address, if it has one.
    pub fn signed(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        match &self.key {
            Some(key) => req.bearer_auth(key),
            None => req,
        }
    }

    fn away(&self, e: reqwest::Error) -> No {
        No::Away(format!("Could not reach the model at {}: {}", self.at, e))
    }

    async fn json(&self, req: reqwest::RequestBuilder) -> Result<Value, No> {
        let res = self.answered(req.send().await.map_err(|e| self.away(e))?).await?;
        res.json().await.map_err(|e| No::Other(format!("Bad reply from {}: {}", self.at, e)))
    }

    async fn answered(&self, res: reqwest::Response) -> Result<reqwest::Response, No> {
        let status = res.status();
        if status.is_success() {
            return Ok(res);
        }
        if matches!(status.as_u16(), 401 | 403) {
            return Err(No::Key);
        }
        if status.as_u16() == 503 {
            return Err(No::Other(NOT_READY.into()));
        }
        let text = res.text().await.unwrap_or_default();
        let v: Value = serde_json::from_str(&text).unwrap_or_default();
        let why = reason(&v).map_or_else(|| text.chars().take(300).collect(), String::from);
        let why = format!("The model server refused ({}): {}", status, why);
        Err(match status.as_u16() {
            400..=499 => No::Refused(why),
            501 => No::Cannot(why),
            _ => No::Other(why),
        })
    }

    /// A quick question about the server itself.
    pub async fn get(&self, path: &str) -> Result<Value, No> {
        self.json(self.request(reqwest::Method::GET, path, Some(QUICK))?).await
    }

    pub async fn post(&self, path: &str, body: &Value, wait: Duration) -> Result<Value, No> {
        self.json(self.request(reqwest::Method::POST, path, Some(wait))?.json(body)).await
    }

    /// Ask, and wait for the whole answer.
    pub async fn ask(&self, ask: &Ask) -> Result<Piece, String> {
        let mut body = self.provider.chat_body(ask, false);
        loop {
            match self.post(self.provider.chat_path(), &body, Duration::from_secs(300)).await {
                Ok(v) => return Ok(self.provider.answer(&v)),
                Err(No::Refused(_)) if self.provider.simpler(&mut body) => {}
                Err(no) => return Err(no.into()),
            }
        }
    }

    /// Ask, and hear the answer piece by piece. Dropping this stops the model.
    pub async fn stream(&self, ask: &Ask, mut hear: impl FnMut(Piece)) -> Result<(), String> {
        let body = self.provider.chat_body(ask, true);
        let req = self.request(reqwest::Method::POST, self.provider.chat_path(), None)?.json(&body);
        let mut res = self.answered(req.send().await.map_err(|e| self.away(e))?).await?;
        let mut crumbs = Crumbs::default();
        // Bytes, not text: a chunk can end in the middle of a letter.
        let mut rest: Vec<u8> = Vec::new();
        let mut take = |line: &[u8]| -> Result<(), String> {
            let piece = self.provider.line(String::from_utf8_lossy(line).trim(), &mut crumbs);
            if let Some(piece) = piece.map_err(|why| format!("The model stopped: {}", why))? {
                hear(piece);
            }
            Ok(())
        };
        while let Some(chunk) = res.chunk().await.map_err(|e| format!("The model stream broke: {}", e))? {
            rest.extend_from_slice(&chunk);
            while let Some(nl) = rest.iter().position(|b| *b == b'\n') {
                let line: Vec<u8> = rest.drain(..=nl).collect();
                take(&line)?;
            }
        }
        // Whatever is left with no line end is still a line.
        take(&rest)?;
        hear(crumbs.whole());
        Ok(())
    }

    /// Turn texts into numbers that can be compared.
    pub async fn vectors(&self, model: &str, texts: &[String]) -> Result<Vec<Vec<f32>>, No> {
        let v = self.post(self.provider.search_path(), &self.provider.search_body(model, texts), Duration::from_secs(600)).await?;
        let numbers = |row: &Value| row.as_array().into_iter().flatten().filter_map(Value::as_f64).map(|x| x as f32).collect();
        Ok(self.provider.vectors(&v).into_iter().map(numbers).collect())
    }

    pub async fn models(&self) -> Result<Vec<Model>, No> {
        self.provider.models(self).await
    }

    /// What the server calls this model, if it has it. A server that does not
    /// answer counts as yes: then the real call fails with the real reason.
    pub async fn find(&self, model: &str) -> Option<String> {
        self.models().await.map_or(Some(model.to_string()), |list| same(&list, model))
    }

    pub async fn can_see(&self, model: &str) -> bool {
        self.models().await.unwrap_or_default().iter().any(|m| m.id == model && m.does("vision"))
    }

    pub async fn room(&self, model: &str) -> Option<usize> {
        self.provider.room(self, model).await
    }

    pub fn gets_models(&self) -> bool {
        self.provider.gets_models()
    }
}

impl Crumbs {
    /// The end of the answer, with the tool calls whole.
    fn whole(self) -> Piece {
        let calls = self.calls.into_iter().filter(|(name, _)| !name.is_empty());
        // As an object, the way calls are saved with a chat.
        let calls = calls.map(|(name, args)| {
            let args = serde_json::from_str::<Value>(&args).unwrap_or_else(|_| serde_json::json!({}));
            serde_json::json!({ "function": { "name": name, "arguments": args } })
        });
        Piece { calls: calls.collect(), end: Some(self.last.end.unwrap_or_else(|| "stop".into())), ..self.last }
    }
}

/// A model name down to what it is, so the same model is known under the name
/// that each server gives it: `qwen3-embedding:0.6b`, and
/// `text-embedding-qwen3-embedding-0.6b`, and `Qwen3-Embedding-0.6B-Q8_0.gguf`.
fn plain_name(name: &str) -> String {
    let n = name.rsplit(['/', '\\']).next().unwrap_or(name).to_lowercase();
    let n = n.trim_end_matches(".gguf").trim_end_matches(":latest");
    let n = n.strip_prefix("text-embedding-").unwrap_or(n);
    let mut parts: Vec<&str> = n.split(['-', '@', ':', '.']).collect();
    // How finely it is stored (q4_k_m, f16), not which model it is.
    let fine = |p: &str| {
        let mut c = p.chars();
        matches!(c.next(), Some('q' | 'f')) && c.next().is_some_and(|d| d.is_ascii_digit()) || p == "bf16" || p == "gguf"
    };
    while parts.len() > 1 && parts.last().is_some_and(|p| fine(p)) {
        parts.pop();
    }
    parts.concat()
}

/// What this list calls a model, if it has it.
pub fn same(list: &[Model], name: &str) -> Option<String> {
    let find = plain_name(name);
    list.iter().find(|m| m.id == name).or_else(|| list.iter().find(|m| plain_name(&m.id) == find)).map(|m| m.id.clone())
}

// ── for the screen ────────────────────────────────────────────────────────────

/// What the screen has to know about a server. It never asks which one it is,
/// only what it can do.
#[derive(Serialize)]
pub struct About {
    name: &'static str,
    takes_room: bool,
    gets_models: bool,
    /// It asks for a key, and has none or a wrong one from us.
    wants_key: bool,
    /// The chat models.
    models: Vec<Model>,
}

/// Look at a server: what it is, and which models it has for a chat. This goes
/// through Rust because Ollama refuses calls from the installed app's page.
#[tauri::command]
pub async fn server_look(endpoint: String) -> Result<About, String> {
    let locked = |name| About { name, takes_room: false, gets_models: false, wants_key: true, models: vec![] };
    let server = match Server::look(&endpoint, QUICK).await {
        Err(No::Key) => return Ok(locked("Model server")),
        other => other?,
    };
    let p = server.provider;
    match server.models().await {
        Err(No::Key) => Ok(locked(p.name())),
        list => Ok(About {
            name: p.name(),
            takes_room: p.takes_room(),
            gets_models: p.gets_models(),
            wants_key: false,
            models: list?.into_iter().filter(Model::talks).collect(),
        }),
    }
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Found {
    name: &'static str,
    at: String,
    wants_key: bool,
}

/// The model servers that run now: on this computer, or at an address as a
/// person types it. Without a port there, the usual ones are tried.
#[tauri::command]
pub async fn find_servers(typed: Option<String>) -> Result<Vec<Found>, String> {
    let (places, wait) = match &typed {
        None => (USUAL.map(String::from).to_vec(), Duration::from_millis(1200)),
        Some(t) => (places(t)?, QUICK),
    };
    let looks: Vec<_> = places
        .into_iter()
        .map(|at| tauri::async_runtime::spawn(async move { (Server::look(&at, wait).await, root(&at).to_string()) }))
        .collect();
    let (mut found, mut other) = (Vec::new(), None);
    for l in looks {
        match l.await.map_err(|e| e.to_string())? {
            (Ok(s), at) => found.push(Found { name: s.provider.name(), at, wants_key: false }),
            // Here it is only an offer, and one with a key would not work at once.
            (Err(No::Key), at) if typed.is_some() => found.push(Found { name: "Model server", at, wants_key: true }),
            (Err(No::Other(why)), _) => other = Some(why),
            _ => {}
        }
    }
    match typed {
        Some(t) if found.is_empty() => Err(other.unwrap_or_else(|| format!("No model server answers at {}.", t.trim()))),
        _ => Ok(found),
    }
}

/// Where to look for the address that a person typed.
fn places(typed: &str) -> Result<Vec<String>, String> {
    let typed = typed.trim();
    let full = if typed.contains("://") { typed.to_string() } else { format!("http://{}", typed) };
    let url = tauri::Url::parse(&full).ok().filter(|u| matches!(u.scheme(), "http" | "https"));
    let Some((url, host)) = url.and_then(|u| u.host_str().map(String::from).map(|h| (u, h))) else {
        return Err("This does not look like an address. It is a name or a number, like gpu-pc or 192.168.1.20.".into());
    };
    if url.port().is_some() || url.scheme() == "https" {
        return Ok(vec![full]);
    }
    let ports = USUAL.iter().filter_map(|u| u.rsplit(':').next());
    Ok(ports.map(|p| format!("http://{}:{}", host, p)).chain([full]).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_is_taken_as_people_copy_it() {
        assert_eq!(root("http://localhost:1234/v1/"), "http://localhost:1234");
        assert_eq!(root(" http://gpu:11434/ "), "http://gpu:11434");
        assert_eq!(root(""), ollama::HOME);
    }

    #[tokio::test]
    async fn an_address_without_a_port_is_tried_at_the_usual_ones() {
        let gpu = places(" gpu-pc ").unwrap();
        assert!(gpu.contains(&"http://gpu-pc:11434".into()) && gpu.contains(&"http://gpu-pc:8080".into()) && gpu.ends_with(&["http://gpu-pc".into()]));
        assert!(places("[fe80::1]").unwrap().contains(&"http://[fe80::1]:11434".into()));
        assert_eq!(places("192.168.1.20:9000").unwrap(), ["http://192.168.1.20:9000"]);
        assert_eq!(places("https://models.example.com/v1").unwrap(), ["https://models.example.com/v1"]);
        for wrong in ["", "two words", "ftp://gpu", "http://"] {
            assert!(places(wrong).is_err(), "{wrong}");
        }
        // One that is still loading its model.
        let busy = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = busy.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            use std::io::{Read, Write};
            let (mut s, _) = busy.accept().unwrap();
            let _ = s.read(&mut [0; 2000]);
            let _ = s.write_all(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
        });
        assert_eq!(find_servers(Some(at)).await.unwrap_err(), NOT_READY);
        assert_eq!(find_servers(Some("127.0.0.1:9".into())).await.unwrap_err(), "No model server answers at 127.0.0.1:9.");
    }

    #[test]
    fn one_model_has_many_names() {
        let of = |id: &str| Model { id: id.into(), ..Default::default() };
        let ours = "qwen3-embedding:0.6b";
        for theirs in ["text-embedding-qwen3-embedding-0.6b", "Qwen3-Embedding-0.6B-Q8_0.gguf", "Qwen/Qwen3-Embedding-0.6B", "text-embedding-qwen3-embedding-0.6b@q8_0", "/models/qwen3-embedding-0.6b-f16.gguf"] {
            assert_eq!(same(&[of("other"), of(theirs)], ours).as_deref(), Some(theirs), "{}", plain_name(theirs));
        }
        for other in ["qwen3-embedding-4b", "qwen3-0.6b", "text-embedding-nomic-embed-text-v1.5"] {
            assert_eq!(same(&[of(other)], ours), None, "{}", other);
        }
        assert_eq!(same(&[of("glm-ocr:latest")], "glm-ocr").as_deref(), Some("glm-ocr:latest"));
    }

    #[test]
    fn only_models_that_talk_are_offered_for_a_chat() {
        let of = |id: &str, can: Option<&[&str]>| Model { id: id.into(), can: can.map(|c| c.iter().map(|c| c.to_string()).collect()), ..Default::default() };
        assert!(of("qwen", Some(&["completion", "vision"])).talks() && of("unknown", None).talks());
        assert!(!of("qwen3-embedding", Some(&["embedding"])).talks() && !of("glm-ocr", Some(&["completion"])).talks());
    }

    /// A server that is not there, for real: every provider goes through here.
    #[tokio::test]
    async fn a_server_that_is_away_says_so() {
        // Port 9 of this computer: nothing listens there.
        assert!(matches!(Server::look("http://127.0.0.1:9", Duration::from_secs(4)).await, Err(No::Away(_))));
        let why = Server::at("http://127.0.0.1:9").await.ask(&Ask::default()).await.unwrap_err();
        assert!(why.starts_with("Could not reach the model at http://127.0.0.1:9"), "{why}");
    }
}
