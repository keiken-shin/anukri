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

/// Ask once, without reasoning, and return the visible answer.
///
/// Thinking is switched off: these are small mechanical jobs, and a thinking
/// model spends its output budget on hidden reasoning first, which the Phase 0
/// gate found can leave the answer empty.
pub async fn chat_once(endpoint: &str, model: &str, system: &str, user: &str) -> Result<String, String> {
    let body = json!({
        "model": model,
        "stream": false,
        "think": false,
        "options": { "temperature": 0, "num_ctx": 8192 },
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": user },
        ],
    });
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
    if v.get("done_reason").and_then(|d| d.as_str()) == Some("length") {
        return Err("The model ran out of room before it finished.".into());
    }
    Ok(v["message"]["content"].as_str().unwrap_or_default().trim().to_string())
}

/// Embed a batch of texts. Returns one vector per input, in order.
pub async fn embed(endpoint: &str, model: &str, inputs: &[String]) -> Result<Vec<Vec<f32>>, String> {
    if inputs.is_empty() {
        return Ok(vec![]);
    }
    let res = client(600)?
        .post(url(endpoint, "api/embed"))
        .json(&json!({ "model": model, "input": inputs }))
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
    fn the_screen_cannot_call_other_paths() {
        for path in ["api/pull", "api/delete", "../x", "https://example.com"] {
            let r = tauri::async_runtime::block_on(ollama_call(DEFAULT_ENDPOINT.into(), path.into(), None));
            assert!(r.unwrap_err().starts_with("Not an allowed Ollama path"), "{path}");
        }
    }
}
