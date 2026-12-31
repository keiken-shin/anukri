//! The small jobs that Anukri gives a model: one question and one answer.
//!
//! The agent loop streams, and lives in `run.rs`. Everything else is here:
//! compacting a memory block, an answer in a fixed shape, a scanned page, and
//! turning text into numbers for the document search.

use crate::core::provider::{self, ollama, Ask, ChatMessage, No, Server};
use serde_json::Value;
use std::sync::Mutex;

/// The default embedding model. Small (639 MB), multilingual, and it keeps
/// related and unrelated text well apart (0.82 against 0.23 cosine on a quick
/// check on 2026-12-10).
pub const DEFAULT_EMBED_MODEL: &str = "qwen3-embedding:0.6b";

/// Who can search next to a server that has no model for it: Ollama, or a
/// second llama.cpp at port 8081. On the same computer as that server, or here.
fn search_homes(endpoint: &str) -> Vec<String> {
    let url = tauri::Url::parse(endpoint).ok();
    // Only next to a plain address. One with https must not lead to one without.
    let there = url.filter(|u| u.scheme() == "http").and_then(|u| u.host_str().map(|h| format!("http://{}", h)));
    let mut homes: Vec<String> = there.iter().flat_map(|h| [format!("{h}:11434"), format!("{h}:8081")]).collect();
    homes.extend([ollama::HOME.to_string(), "http://127.0.0.1:8081".to_string()]);
    homes
}

/// Servers that have the search model, but were not started to search with it.
/// They are asked last: one that has to load the model only to refuse can
/// throw the chat model out for it, at every question.
// ponytail: a mended server is noticed only by `search_try`, or when there is no
// other. Until then the other one does the search, with the same model.
static REFUSED: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn refuses(server: &Server) -> bool {
    REFUSED.lock().is_ok_and(|r| r.contains(&server.at))
}

/// Where documents are searched: the address, and what the model is called
/// there. A server like llama.cpp runs one model, the one that chats. Then
/// another one can do the searching next to it.
pub async fn search_home(endpoint: &str, model: &str) -> Option<(Server, String)> {
    home_of(endpoint, search_homes(endpoint), model).await
}

async fn home_of(endpoint: &str, others: Vec<String>, model: &str) -> Option<(Server, String)> {
    let server = Server::at(endpoint).await;
    let own = server.find(model).await.map(|name| (server, name));
    if own.as_ref().is_some_and(|(server, _)| !refuses(server)) {
        return own;
    }
    first_with(others, model).await.filter(|(other, _)| own.is_none() || !refuses(other)).or(own)
}

/// The first of these that has the model, and one that refuses to search only
/// when there is no other. All are asked at the same time: where
/// nobody listens, Windows takes seconds to say so.
async fn first_with(homes: Vec<String>, model: &str) -> Option<(Server, String)> {
    let mut looks = tokio::task::JoinSet::new();
    for at in homes {
        let model = model.to_string();
        looks.spawn(async move {
            let home = Server::at(&at).await;
            let name = provider::same(&home.models().await.ok()?, &model)?;
            Some((home, name))
        });
    }
    let mut last = None;
    while let Some(look) = looks.join_next().await {
        match look {
            Ok(Some(found)) if refuses(&found.0) => last = Some(found),
            Ok(Some(found)) => return Some(found),
            _ => {}
        }
    }
    last
}

/// Ask once, without reasoning, and return the visible answer.
///
/// Thinking is switched off: these are small mechanical jobs, and a thinking
/// model spends its output budget on hidden reasoning first, which the Phase 0
/// gate found can leave the answer empty.
pub async fn chat_once(endpoint: &str, model: &str, system: &str, user: &str) -> Result<String, String> {
    one_reply(endpoint, small_job(model, SMALL_CTX, system, user), false).await
}

/// Room for a small job.
pub const SMALL_CTX: usize = 8192;

fn small_job(model: &str, room: usize, system: &str, user: &str) -> Ask {
    Ask {
        model: model.into(),
        messages: vec![ChatMessage::new("system", system), ChatMessage::new("user", user)],
        room,
        no_thoughts: true,
        temperature: Some(0.0),
        ..Default::default()
    }
}

/// `chat_once` with a chosen window. Ollama loads a model again when the
/// window changes, so a job for the chat's own model must ask for the chat's.
pub async fn chat_once_in(endpoint: &str, model: &str, num_ctx: usize, system: &str, user: &str) -> Result<String, String> {
    one_reply(endpoint, small_job(model, num_ctx, system, user), false).await
}

/// The first lines of an answer, up to `most` tokens: a small model that was asked
/// for two lines copied the whole page. A model that cannot answer without
/// thinking first may use all of that for its thoughts, so it gets all the room.
pub async fn first_lines(endpoint: &str, model: &str, num_ctx: usize, most: usize, system: &str, user: &str) -> Result<String, String> {
    let ask = Ask { most: Some(most), ..small_job(model, num_ctx, system, user) };
    let said = Server::at(endpoint).await.ask(&ask).await?;
    match said.end.as_deref() {
        Some("length") if said.text.trim().is_empty() => chat_once_in(endpoint, model, num_ctx, system, user).await,
        Some("length") => Ok(whole_lines(&said.text).to_string()),
        _ => Ok(said.text.trim().to_string()),
    }
}

/// Without a last line that was cut off. One line alone stays as it is.
fn whole_lines(text: &str) -> &str {
    let text = text.trim();
    text.rsplit_once('\n').map_or(text, |(whole, _)| whole.trim_end())
}

/// Ask once for an answer in the shape of `schema`. The server holds the model to
/// it, so what comes back always parses, though what it says still needs
/// checking.
pub async fn chat_json(
    endpoint: &str,
    model: &str,
    num_ctx: usize,
    system: &str,
    user: &str,
    schema: Value,
) -> Result<Value, String> {
    let ask = Ask { shape: Some(schema), ..small_job(model, num_ctx, system, user) };
    let out = one_reply(endpoint, ask, false).await?;
    serde_json::from_str(&out).map_err(|e| format!("The model's answer was not in the asked shape: {}", e))
}

const READ_PAGE: &str = "Write down all the text in this picture, exactly as it stands there, in its own language. \
Keep the lines, and write a table as a Markdown table. Do not correct, translate or explain anything. Where you cannot \
read a word, write [?]. Reply with the text only.";

/// Tokens for the text of one page. A full page is about 1500.
const PAGE: usize = 4096;

fn see(what: &str, picture: &str) -> ChatMessage {
    ChatMessage { images: Some(vec![picture.into()]), ..ChatMessage::new("user", what) }
}

/// The text on one scanned page, read by a chat model that can see. `picture`
/// is the page as base64.
pub async fn read_page(endpoint: &str, model: &str, num_ctx: usize, picture: &str) -> Result<String, String> {
    let ask = Ask { messages: vec![see(READ_PAGE, picture)], most: Some(PAGE), ..small_job(model, num_ctx, "", "") };
    Ok(said_once(&one_reply(endpoint, ask, true).await?))
}

/// The model that reads text from a picture of a page, for a chat model that
/// cannot see. It reads print well, and gets lost in handwriting (T9.78,
/// `docs/model-tests.md`).
pub const OCR_MODEL: &str = "glm-ocr";

/// `read_page` with `OCR_MODEL`, which knows only this one prompt (R1.15).
/// `model` is what the server calls it.
pub async fn read_picture(endpoint: &str, model: &str, picture: &str) -> Result<String, String> {
    let ask = Ask {
        model: model.into(),
        messages: vec![see("OCR:", picture)],
        room: 16384,
        temperature: Some(0.0),
        // When it is done it starts again, and goes round until it runs out of
        // room, so it gets room for one page.
        most: Some(PAGE),
        stop: vec!["\n```".into()],
        ..Default::default()
    };
    Ok(said_once(&one_reply(endpoint, ask, true).await?))
}

/// The page without the model's repeats of it: up to where its first two lines
/// come again, and without a code fence around it.
fn said_once(text: &str) -> String {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim_start().starts_with("```")).collect();
    let mut filled = lines.iter().enumerate().filter(|(_, l)| !l.trim().is_empty()).map(|(i, _)| i);
    let (Some(a), Some(b)) = (filled.next(), filled.next()) else { return lines.join("\n") };
    let again = (a + 1..lines.len()).find(|&i| lines[i..].starts_with(&lines[a..=b]));
    lines[..again.unwrap_or(lines.len())].join("\n").trim().to_string()
}

/// `cut_is_fine`: keep what there is when the model ran out of room.
async fn one_reply(endpoint: &str, ask: Ask, cut_is_fine: bool) -> Result<String, String> {
    let said = Server::at(endpoint).await.ask(&ask).await?;
    if !cut_is_fine && said.end.as_deref() == Some("length") {
        return Err("The model ran out of room before it finished.".into());
    }
    Ok(said.text.trim().to_string())
}

/// Embed a batch of texts. Returns one vector per input, in order.
pub async fn embed(endpoint: &str, model: &str, inputs: &[String]) -> Result<Vec<Vec<f32>>, String> {
    if inputs.is_empty() {
        return Ok(vec![]);
    }
    Ok(embed_at(endpoint, search_homes(endpoint), model, inputs).await?.1)
}

/// Also says which server did it.
async fn embed_at(endpoint: &str, others: Vec<String>, model: &str, inputs: &[String]) -> Result<(String, Vec<Vec<f32>>), String> {
    let (at, out) = loop {
        let Some((server, name)) = home_of(endpoint, others.clone(), model).await else {
            return Err(no_home(endpoint, model).await);
        };
        // Before the question: a search at the same time can find it out, too.
        let known = refuses(&server);
        match server.vectors(&name, inputs).await {
            Err(No::Cannot(_)) if !known => REFUSED.lock().map_err(|e| e.to_string())?.push(server.at),
            Err(No::Cannot(_)) => {
                return Err(format!("The model server at {} has {}, but does not run it for search. Start llama.cpp with `--embeddings`, or write `embeddings = true` under this model in its models file.", server.at, name))
            }
            other => break (server.at, other?),
        }
    };
    if out.len() != inputs.len() || out.iter().any(|e| e.is_empty()) {
        return Err(format!("The embedding model returned {} vectors for {} texts.", out.len(), inputs.len()));
    }
    Ok((at, out))
}

/// Search once for real, and say where it ran: a server can have the model and
/// still refuse to search with it.
#[tauri::command]
pub async fn search_try(endpoint: String, db: tauri::State<'_, crate::db::Database>) -> Result<String, String> {
    try_at(&endpoint, search_homes(&endpoint), &crate::core::docs::embed_model(&db)).await
}

async fn try_at(endpoint: &str, others: Vec<String>, model: &str) -> Result<String, String> {
    // One that refused can be mended by now.
    REFUSED.lock().map_err(|e| e.to_string())?.clear();
    Ok(embed_at(endpoint, others, model, &["hello".into()]).await?.0)
}

/// What to do when no server has the search model.
async fn no_home(endpoint: &str, model: &str) -> String {
    if Server::at(endpoint).await.gets_models() {
        format!("The embedding model \"{0}\" is not on the server. Run `ollama pull {0}` there.", model)
    } else {
        format!("Your model server has no model that can search documents. Add {} to it, or run that model on this computer too, with Ollama or with a second llama.cpp at port 8081.", model)
    }
}

/// One small job for the screen: the summary of a chat or a file.
#[tauri::command]
pub async fn ask_once(endpoint: String, model: String, system: String, user: String, db: tauri::State<'_, crate::db::Database>) -> Result<String, String> {
    chat_once_in(&endpoint, &model, crate::core::run::num_ctx_setting(&db), &system, &user).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
    use std::sync::Arc;

    #[test]
    fn a_line_that_was_cut_off_goes() {
        assert_eq!(whole_lines("- one [1]\n- two [1]\n- thr"), "- one [1]\n- two [1]");
        assert_eq!((whole_lines("- only on"), whole_lines(" ")), ("- only on", ""));
    }

    #[test]
    fn the_search_runs_next_to_the_server_or_here() {
        let near = search_homes("http://gpu-pc:8080/v1");
        assert_eq!(near[..2], ["http://gpu-pc:11434", "http://gpu-pc:8081"]);
        assert!(near.contains(&ollama::HOME.to_string()));
        assert!(search_homes("https://models.example.com").iter().all(|h| h.contains("127.0.0.1")));
    }

    /// A llama.cpp that has the search model. `searches`: it was started for that.
    fn llama_cpp(searches: bool) -> String {
        llama_cpp_with(Arc::new(searches.into()))
    }

    fn llama_cpp_with(searches: Arc<AtomicBool>) -> String {
        use std::io::{Read, Write};
        let door = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("http://{}", door.local_addr().unwrap());
        std::thread::spawn(move || {
            for s in door.incoming() {
                let (mut s, mut buf) = (s.unwrap(), [0; 4000]);
                let n = s.read(&mut buf).unwrap_or(0);
                let asked = String::from_utf8_lossy(&buf[..n]).to_string();
                let (status, body) = match asked.split(' ').nth(1).unwrap_or_default() {
                    "/props" => ("200 OK", r#"{"default_generation_settings":{"n_ctx":4096}}"#),
                    "/v1/models" => ("200 OK", r#"{"data":[{"id":"company-ai"},{"id":"Qwen/Qwen3-Embedding-0.6B-GGUF:Q4_K_M"}]}"#),
                    "/v1/embeddings" if searches.load(Relaxed) => ("200 OK", r#"{"data":[{"embedding":[1.0,0.5]}]}"#),
                    "/v1/embeddings" => ("501 Not Implemented", r#"{"error":{"code":501,"message":"This server does not support embeddings. Start it with `--embeddings`","type":"not_supported_error"}}"#),
                    _ => ("404 Not Found", "{}"),
                };
                let _ = write!(s, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            }
        });
        at
    }

    #[tokio::test]
    async fn a_server_that_refuses_to_search_is_passed_over() {
        let (chat, second, search) = (llama_cpp(false), llama_cpp(false), llama_cpp(true));
        let found = embed_at(&chat, vec![second, search.clone()], DEFAULT_EMBED_MODEL, &["oil".into()]).await;
        assert_eq!(found, Ok((search, vec![vec![1.0, 0.5]])));
    }

    #[tokio::test]
    async fn a_try_finds_out_that_a_server_was_mended() {
        let mended = Arc::new(AtomicBool::new(false));
        let (chat, other) = (llama_cpp_with(mended.clone()), llama_cpp(true));
        let attempt = || try_at(&chat, vec![other.clone()], DEFAULT_EMBED_MODEL);
        assert_eq!(attempt().await, Ok(other.clone()));
        mended.store(true, Relaxed);
        assert_eq!(attempt().await, Ok(chat.clone()));
    }

    #[tokio::test]
    async fn two_searches_at_once_both_pass_it_over() {
        let (chat, others) = (llama_cpp(false), vec![llama_cpp(true)]);
        let text = ["oil".to_string()];
        let one = || embed_at(&chat, others.clone(), DEFAULT_EMBED_MODEL, &text);
        let (a, b) = tokio::join!(one(), one());
        assert!(a.is_ok() && b.is_ok(), "{a:?} {b:?}");
    }

    #[tokio::test]
    async fn a_server_that_refuses_to_search_says_what_to_change() {
        let why = embed_at(&llama_cpp(false), vec![], DEFAULT_EMBED_MODEL, &["oil".into()]).await.unwrap_err();
        assert!(why.contains("Qwen/Qwen3-Embedding-0.6B-GGUF:Q4_K_M") && why.contains("embeddings = true"), "{why}");
    }

    #[test]
    fn a_page_the_model_says_again_is_kept_once() {
        assert_eq!(said_once("7.4 Oil\nClean it.\n\nUse a brush.\n7.4 Oil\nClean it.\n\nUse"), "7.4 Oil\nClean it.\n\nUse a brush.");
        assert_eq!(said_once("```markdown\nA\nB\nC"), "A\nB\nC");
        assert_eq!(said_once("A\nB\nA\nC"), "A\nB\nA\nC", "one line that comes back is part of the page");
        assert_eq!(said_once("A\nA\nA"), "A");
        assert_eq!(said_once(""), "");
    }
}
