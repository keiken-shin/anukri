//! The small jobs that Anukri gives a model: one question and one answer.
//!
//! The agent loop streams, and lives in `run.rs`. Everything else is here:
//! compacting a memory block, an answer in a fixed shape, a scanned page, and
//! turning text into numbers for the document search.

use crate::core::provider::{self, ollama, Ask, ChatMessage, Server};
use serde_json::Value;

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

/// Where documents are searched: the address, and what the model is called
/// there. A server like llama.cpp runs one model, the one that chats. Then
/// another one can do the searching next to it.
pub async fn search_home(endpoint: &str, model: &str) -> Option<(Server, String)> {
    let server = Server::at(endpoint).await;
    if let Some(name) = server.find(model).await {
        return Some((server, name));
    }
    first_with(search_homes(endpoint), model).await
}

/// The first of these that has the model. All are asked at the same time: where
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
    while let Some(look) = looks.join_next().await {
        if let Ok(Some(found)) = look {
            return Some(found);
        }
    }
    None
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
    let Some((server, name)) = search_home(endpoint, model).await else {
        return Err(if Server::at(endpoint).await.gets_models() {
            format!("The embedding model \"{0}\" is not on the server. Run `ollama pull {0}` there.", model)
        } else {
            format!("Your model server has no model that can search documents. Add {} to it, or run that model on this computer too, with Ollama or with a second llama.cpp at port 8081.", model)
        });
    };
    let out = server.vectors(&name, inputs).await?;
    if out.len() != inputs.len() || out.iter().any(|e| e.is_empty()) {
        return Err(format!("The embedding model returned {} vectors for {} texts.", out.len(), inputs.len()));
    }
    Ok(out)
}

/// One small job for the screen: the summary of a chat or a file.
#[tauri::command]
pub async fn ask_once(endpoint: String, model: String, system: String, user: String, db: tauri::State<'_, crate::db::Database>) -> Result<String, String> {
    chat_once_in(&endpoint, &model, crate::core::run::num_ctx_setting(&db), &system, &user).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_search_runs_next_to_the_server_or_here() {
        let near = search_homes("http://gpu-pc:8080/v1");
        assert_eq!(near[..2], ["http://gpu-pc:11434", "http://gpu-pc:8081"]);
        assert!(near.contains(&ollama::HOME.to_string()));
        assert!(search_homes("https://models.example.com").iter().all(|h| h.contains("127.0.0.1")));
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
