//! Single, non-streaming calls to Ollama.
//!
//! The agent loop streams, and lives in `run.rs`. Everything else the core
//! needs from the model is one request and one answer: compacting a memory
//! block, and embedding text for document search.

use serde_json::{json, Value};
use std::time::Duration;

/// The default embedding model. Small (639 MB), multilingual, and it keeps
/// related and unrelated text well apart (0.82 against 0.23 cosine on a quick
/// check on 2026-12-10).
pub const DEFAULT_EMBED_MODEL: &str = "qwen3-embedding:0.6b";

/// The default Ollama address, used when no setting says otherwise.
pub const DEFAULT_ENDPOINT: &str = "http://127.0.0.1:11434";

fn client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("Could not build the HTTP client: {}", e))
}

fn url(endpoint: &str, path: &str) -> String {
    format!("{}/{}", endpoint.trim_end_matches('/'), path)
}

/// The Ollama paths the screen may call: the connection check, the model
/// list and details, and the small one-shot chats (titles, summaries, graph).
const SCREEN_PATHS: [&str; 4] = ["api/version", "api/tags", "api/show", "api/chat"];

/// Ollama calls for the screen. They go through Rust because a call from the
/// webview carries its origin, and Ollama refuses the installed app's origin
/// (`http://tauri.localhost`) with 403. Only `SCREEN_PATHS` are allowed, so the
/// screen cannot use this to reach anything else.
#[tauri::command]
pub async fn ollama_call(endpoint: String, path: String, body: Option<Value>) -> Result<Value, String> {
    if !SCREEN_PATHS.contains(&path.as_str()) {
        return Err(format!("Not an allowed Ollama path: {}", path));
    }
    let req = match body {
        Some(b) => client(300)?.post(url(&endpoint, &path)).json(&b),
        None => client(5)?.get(url(&endpoint, &path)),
    };
    let res = req.send().await.map_err(|e| format!("Could not reach Ollama at {}: {}", endpoint, e))?;
    let status = res.status();
    if !status.is_success() {
        return Err(format!("HTTP {}", status.as_u16()));
    }
    res.json().await.map_err(|e| format!("Bad reply from Ollama: {}", e))
}

/// Whether the server has this model. A server that does not answer counts as
/// yes: then the real call fails with the real reason.
pub async fn has_model(endpoint: &str, model: &str) -> bool {
    let Ok(client) = client(5) else { return true };
    let Ok(res) = client.get(url(endpoint, "api/tags")).send().await else { return true };
    let Ok(v) = res.json::<Value>().await else { return true };
    let Some(models) = v["models"].as_array() else { return true };
    models.iter().filter_map(|m| m["name"].as_str()).any(|n| n == model || n.strip_suffix(":latest") == Some(model))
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

fn small_job(model: &str, num_ctx: usize, system: &str, user: &str) -> Value {
    json!({
        "model": model,
        "stream": false,
        "think": false,
        "options": { "temperature": 0, "num_ctx": num_ctx },
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": user },
        ],
    })
}

/// `chat_once` with a chosen window. Ollama loads a model again when the
/// window changes, so a job for the chat's own model must ask for the chat's.
pub async fn chat_once_in(endpoint: &str, model: &str, num_ctx: usize, system: &str, user: &str) -> Result<String, String> {
    one_reply(endpoint, small_job(model, num_ctx, system, user), false).await
}

/// Ask once for an answer in the shape of `schema`. Ollama holds the model to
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
    let mut body = small_job(model, num_ctx, system, user);
    body["format"] = schema;
    let out = one_reply(endpoint, body, false).await?;
    serde_json::from_str(&out).map_err(|e| format!("The model's answer was not in the asked shape: {}", e))
}

/// Whether a model can look at pictures.
pub async fn can_see(endpoint: &str, model: &str) -> bool {
    let Ok(client) = client(5) else { return false };
    let Ok(res) = client.post(url(endpoint, "api/show")).json(&json!({ "model": model })).send().await else { return false };
    let v: Value = res.json().await.unwrap_or_default();
    v["capabilities"].as_array().is_some_and(|c| c.iter().any(|c| c == "vision"))
}

const READ_PAGE: &str = "Write down all the text in this picture, exactly as it stands there, in its own language. \
Keep the lines, and write a table as a Markdown table. Do not correct, translate or explain anything. Where you cannot \
read a word, write [?]. Reply with the text only.";

/// The text on one scanned page, read by a chat model that can see. `picture`
/// is the page as base64.
pub async fn read_page(endpoint: &str, model: &str, num_ctx: usize, picture: &str) -> Result<String, String> {
    let body = json!({
        "model": model,
        "stream": false,
        "think": false,
        "options": { "temperature": 0, "num_ctx": num_ctx, "num_predict": 4096 },
        "messages": [{ "role": "user", "content": READ_PAGE, "images": [picture] }],
    });
    Ok(said_once(&one_reply(endpoint, body, true).await?))
}

/// The model that reads text from a picture of a page, for a chat model that
/// cannot see. It reads print well, and gets lost in handwriting (T9.78,
/// `docs/model-tests.md`).
pub const OCR_MODEL: &str = "glm-ocr";

/// `read_page` with `OCR_MODEL`, which knows only this one prompt (R1.15).
pub async fn read_picture(endpoint: &str, picture: &str) -> Result<String, String> {
    let body = json!({
        "model": OCR_MODEL,
        "stream": false,
        // When it is done it starts again, and goes round until it runs out of
        // room. A full page is about 1500 tokens, so this is room for one.
        "options": { "temperature": 0, "num_ctx": 16384, "num_predict": 4096, "stop": ["\n```"] },
        "messages": [{ "role": "user", "content": "OCR:", "images": [picture] }],
    });
    Ok(said_once(&one_reply(endpoint, body, true).await?))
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
async fn one_reply(endpoint: &str, body: Value, cut_is_fine: bool) -> Result<String, String> {
    let res = client(300)?
        .post(url(endpoint, "api/chat"))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Could not reach the model at {}: {}", endpoint, e))?;
    let status = res.status();
    let v: Value = res.json().await.map_err(|e| format!("Bad reply from the model: {}", e))?;
    if !status.is_success() {
        return Err(format!(
            "The model refused ({}): {}",
            status,
            v.get("error").and_then(|e| e.as_str()).unwrap_or("no detail")
        ));
    }
    if !cut_is_fine && v.get("done_reason").and_then(|d| d.as_str()) == Some("length") {
        return Err("The model ran out of room before it finished.".into());
    }
    Ok(v["message"]["content"].as_str().unwrap_or_default().trim().to_string())
}

/// Tokens the embedding model reads at once. The longest passage is far less.
const EMBED_CTX: u32 = 4096;

/// Embed a batch of texts. Returns one vector per input, in order.
pub async fn embed(endpoint: &str, model: &str, inputs: &[String]) -> Result<Vec<Vec<f32>>, String> {
    if inputs.is_empty() {
        return Ok(vec![]);
    }
    let res = client(600)?
        .post(url(endpoint, "api/embed"))
        // A passage is a page at most. Left to the server, this small model took
        // room for 32K tokens, 4.6 GB, beside the chat model on the same card.
        .json(&json!({ "model": model, "input": inputs, "options": { "num_ctx": EMBED_CTX } }))
        .send()
        .await
        .map_err(|e| format!("Could not reach the embedding model at {}: {}", endpoint, e))?;
    let status = res.status();
    let v: Value = res.json().await.map_err(|e| format!("Bad reply from the embedding model: {}", e))?;
    if !status.is_success() {
        let detail = v.get("error").and_then(|e| e.as_str()).unwrap_or("no detail");
        return Err(if detail.contains("not found") {
            format!(
                "The embedding model \"{}\" is not on the server. Run `ollama pull {}` there.",
                model, model
            )
        } else {
            format!("The embedding model refused ({}): {}", status, detail)
        });
    }
    let out: Vec<Vec<f32>> = v["embeddings"]
        .as_array()
        .map(|rows| {
            rows.iter()
                .map(|r| {
                    r.as_array()
                        .map(|xs| xs.iter().filter_map(|x| x.as_f64()).map(|x| x as f32).collect())
                        .unwrap_or_default()
                })
                .collect()
        })
        .unwrap_or_default();
    if out.len() != inputs.len() || out.iter().any(|e| e.is_empty()) {
        return Err(format!(
            "The embedding model returned {} vectors for {} texts.",
            out.len(),
            inputs.len()
        ));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_the_model_says_again_is_kept_once() {
        assert_eq!(said_once("7.4 Oil\nClean it.\n\nUse a brush.\n7.4 Oil\nClean it.\n\nUse"), "7.4 Oil\nClean it.\n\nUse a brush.");
        assert_eq!(said_once("```markdown\nA\nB\nC"), "A\nB\nC");
        assert_eq!(said_once("A\nB\nA\nC"), "A\nB\nA\nC", "one line that comes back is part of the page");
        assert_eq!(said_once("A\nA\nA"), "A");
        assert_eq!(said_once(""), "");
    }

    #[test]
    fn the_screen_cannot_call_other_paths() {
        for path in ["api/pull", "api/delete", "../x", "https://example.com"] {
            let r = tauri::async_runtime::block_on(ollama_call(DEFAULT_ENDPOINT.into(), path.into(), None));
            assert!(r.unwrap_err().starts_with("Not an allowed Ollama path"), "{path}");
        }
    }
}
