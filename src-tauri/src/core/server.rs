//! The two kinds of model server Anukri can talk to (T9.79).
//!
//! The app speaks Ollama's language everywhere. A server that speaks the
//! OpenAI format instead (LM Studio, llama.cpp, vLLM, Jan) goes through this
//! file: the request is put into its words, and the reply back into Ollama's.
//! Nothing else in the app has to know which one it is.
//!
//! Which kind it is, the server says itself. The person only gives an address.

use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Ollama,
    LmStudio,
    LlamaCpp,
    /// Another one that speaks the OpenAI format.
    Other,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Ollama => "Ollama",
            Kind::LmStudio => "LM Studio",
            Kind::LlamaCpp => "llama.cpp",
            Kind::Other => "Model server",
        }
    }
}

/// What is known about one model of a server that is not Ollama.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Model {
    pub id: String,
    pub bytes: u64,
    pub family: String,
    /// What it could take, and what the server gives it now.
    pub most: Option<u64>,
    pub given: Option<u64>,
    /// None: the server does not say what it can do.
    pub can: Option<Vec<&'static str>>,
}

/// The address without what people copy along with it.
pub fn root(endpoint: &str) -> &str {
    let e = endpoint.trim().trim_end_matches('/');
    e.strip_suffix("/v1").unwrap_or(e)
}

pub fn url(endpoint: &str, path: &str) -> String {
    format!("{}/{}", root(endpoint), path)
}

fn client(wait: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder().timeout(wait).build().map_err(|e| format!("Could not build the HTTP client: {}", e))
}

const NEEDS_KEY: &str = "This server asks for a key. Anukri cannot send one yet.";

async fn get(endpoint: &str, path: &str, wait: Duration) -> Result<Value, String> {
    let res = client(wait)?.get(url(endpoint, path)).send().await.map_err(|e| format!("Could not reach the models at {}: {}", endpoint, e))?;
    match res.status().as_u16() {
        200..=299 => {}
        401 | 403 => return Err(NEEDS_KEY.into()),
        n => return Err(format!("HTTP {}", n)),
    }
    res.json().await.map_err(|e| format!("Bad reply from {}: {}", endpoint, e))
}

// ── which kind ────────────────────────────────────────────────────────────────

static KNOWN: Mutex<Option<HashMap<String, Kind>>> = Mutex::new(None);

/// Ask the server what it is.
pub async fn look(endpoint: &str, wait: Duration) -> Result<Kind, String> {
    let kind = match get(endpoint, "api/version", wait).await {
        // LM Studio answers every path, with an error in the text.
        Ok(v) if v["version"].is_string() => Kind::Ollama,
        Err(e) if e.starts_with("Could not") => return Err(e),
        _ => {
            let list = get(endpoint, "v1/models", wait).await;
            if let Err(e) = &list {
                if e == NEEDS_KEY {
                    return Err(e.clone());
                }
            }
            let list = list.unwrap_or_default();
            let data = list["data"].as_array().ok_or("Something answers at this address, but it is not a model server.")?;
            if get(endpoint, "api/v0/models", wait).await.is_ok_and(|v| v["data"].is_array()) {
                Kind::LmStudio
            } else if data.iter().any(|m| m["owned_by"] == "llamacpp") || get(endpoint, "props", wait).await.is_ok_and(|v| v["default_generation_settings"].is_object()) {
                Kind::LlamaCpp
            } else {
                Kind::Other
            }
        }
    };
    if let Ok(mut known) = KNOWN.lock() {
        known.get_or_insert_with(HashMap::new).insert(root(endpoint).to_string(), kind);
    }
    Ok(kind)
}

/// The kind of this server. One that cannot be reached counts as Ollama: then
/// the real call fails, with the real reason.
pub async fn kind(endpoint: &str) -> Kind {
    let known = KNOWN.lock().ok().and_then(|k| k.as_ref().and_then(|k| k.get(root(endpoint)).copied()));
    match known {
        Some(k) => k,
        None => look(endpoint, Duration::from_secs(5)).await.unwrap_or(Kind::Ollama),
    }
}

/// Where these programs listen when nobody changed it.
const USUAL: [&str; 5] = [
    "http://127.0.0.1:11434", // Ollama
    "http://127.0.0.1:1234",  // LM Studio
    "http://127.0.0.1:8080",  // llama.cpp
    "http://127.0.0.1:1337",  // Jan
    "http://127.0.0.1:8000",  // vLLM
];

/// The model servers that run on this computer now: name and address.
#[tauri::command]
pub async fn find_servers() -> Vec<(&'static str, &'static str)> {
    let looks = USUAL.map(|at| tauri::async_runtime::spawn(async move { look(at, Duration::from_millis(1200)).await.ok().map(|k| (k.name(), at)) }));
    let mut found = Vec::new();
    for l in looks {
        found.extend(l.await.ok().flatten());
    }
    found
}

// ── its models ────────────────────────────────────────────────────────────────

/// The models of a server that is not Ollama.
pub async fn models(endpoint: &str) -> Result<Vec<Model>, String> {
    let wait = Duration::from_secs(5);
    match kind(endpoint).await {
        Kind::LmStudio => {
            // The new list says what each model can do. Older versions have only v0.
            if let Ok(v) = get(endpoint, "api/v1/models", wait).await {
                if let Some(list) = v["models"].as_array() {
                    return Ok(list.iter().filter_map(lm_studio_model).collect());
                }
            }
            let v = get(endpoint, "api/v0/models", wait).await?;
            Ok(v["data"].as_array().into_iter().flatten().filter_map(lm_studio_model).collect())
        }
        k => {
            let v = get(endpoint, "v1/models", wait).await?;
            let mut list: Vec<Model> = v["data"].as_array().into_iter().flatten().filter_map(plain_model).collect();
            // llama.cpp says the rest about the one model it runs elsewhere.
            if let (Kind::LlamaCpp, [one]) = (k, &mut list[..]) {
                if let Ok(p) = get(endpoint, "props", wait).await {
                    one.given = p["default_generation_settings"]["n_ctx"].as_u64().or(one.given);
                    if one.can.is_none() {
                        one.can = Some(if p["modalities"]["vision"] == true { vec!["completion", "tools", "vision"] } else { vec!["completion", "tools"] });
                    }
                }
            }
            Ok(list)
        }
    }
}

const SEARCHES: &[&str] = &["embedding"];

fn lm_studio_model(m: &Value) -> Option<Model> {
    let id = m["key"].as_str().or(m["id"].as_str())?.to_string();
    let kind = m["type"].as_str().unwrap_or_default();
    let can = if kind.starts_with("embedding") {
        SEARCHES.to_vec()
    } else {
        let mut can = vec!["completion"];
        let caps = &m["capabilities"];
        let has = |new: &str, old: &str| caps[new] == true || caps.as_array().is_some_and(|c| c.iter().any(|c| c == old));
        if kind == "vlm" || has("vision", "vision") {
            can.push("vision");
        }
        if has("trained_for_tool_use", "tool_use") {
            can.push("tools");
        }
        can
    };
    let given = m["loaded_instances"].as_array().and_then(|l| l.iter().filter_map(|i| i["config"]["context_length"].as_u64()).min());
    Some(Model {
        id,
        bytes: m["size_bytes"].as_u64().unwrap_or(0),
        family: m["architecture"].as_str().or(m["arch"].as_str()).unwrap_or_default().to_string(),
        most: m["max_context_length"].as_u64(),
        given: given.or(m["loaded_context_length"].as_u64()),
        can: Some(can),
    })
}

fn plain_model(m: &Value) -> Option<Model> {
    let id = m["id"].as_str()?.to_string();
    let searches = id.to_lowercase().contains("embed");
    // Newer llama.cpp says here what it takes in.
    let takes = m["architecture"]["input_modalities"].as_array();
    let sees = takes.is_some_and(|t| t.iter().any(|t| t == "image"));
    let talks = if sees { vec!["completion", "tools", "vision"] } else { vec!["completion", "tools"] };
    Some(Model {
        bytes: m["meta"]["size"].as_u64().unwrap_or(0),
        // vLLM, then llama.cpp.
        given: m["max_model_len"].as_u64().or(m["meta"]["n_ctx"].as_u64()),
        most: m["meta"]["n_ctx_train"].as_u64(),
        can: if searches { Some(SEARCHES.to_vec()) } else { takes.map(|_| talks) },
        id,
        ..Default::default()
    })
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

/// What this server calls a model, if it has it.
pub fn same(list: &[Model], name: &str) -> Option<String> {
    let find = plain_name(name);
    list.iter().find(|m| m.id == name).or_else(|| list.iter().find(|m| plain_name(&m.id) == find)).map(|m| m.id.clone())
}

/// How many tokens this server gives a model, when it is less than Anukri can
/// choose. Ollama takes what it is told, so it has no limit here.
pub async fn room(endpoint: &str, model: &str) -> Option<usize> {
    if kind(endpoint).await == Kind::Ollama {
        return None;
    }
    let given = |list: Vec<Model>| list.into_iter().find(|m| m.id == model).and_then(|m| m.given);
    if let Some(n) = given(models(endpoint).await.ok()?) {
        return Some(n as usize);
    }
    if kind(endpoint).await != Kind::LmStudio {
        return None;
    }
    // LM Studio loads a model at its first question, and only then says how
    // much room it has. The load comes now or a moment later: the same wait.
    let first = json!({ "model": model, "max_tokens": 1, "messages": [{ "role": "user", "content": "Hi" }] });
    let _ = client(Duration::from_secs(300)).ok()?.post(url(endpoint, "v1/chat/completions")).json(&first).send().await;
    given(models(endpoint).await.ok()?).map(|n| n as usize)
}

/// Ollama's own answers to `api/version`, `api/tags` and `api/show`, for a
/// server that has none.
pub async fn as_ollama(endpoint: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
    if path == "api/version" {
        return Ok(json!({ "version": "", "server": kind(endpoint).await.name() }));
    }
    let list = models(endpoint).await?;
    if path == "api/tags" {
        let of = |m: &Model| json!({ "name": m.id, "size": m.bytes, "modified_at": "", "details": { "family": m.family } });
        return Ok(json!({ "models": list.iter().map(of).collect::<Vec<_>>() }));
    }
    let wanted = body.and_then(|b| b["model"].as_str()).unwrap_or_default();
    let m = list.iter().find(|m| m.id == wanted).ok_or("The server does not have this model.")?;
    Ok(json!({ "capabilities": m.can, "model_info": { "server.context_length": m.given.or(m.most) } }))
}

// ── a question, in the other words ────────────────────────────────────────────

fn picture_url(base64: &str) -> String {
    let kind = match base64.get(..4) {
        Some("iVBO") => "png",
        Some("UklG") => "webp",
        _ => "jpeg",
    };
    format!("data:image/{};base64,{}", kind, base64)
}

/// The messages with pictures, tool calls and tool results in the OpenAI form.
///
/// There every result names the call it belongs to, and every call must have a
/// result. Ollama goes by the order, so the names are made here. A result
/// whose call was cut off the start of the chat becomes plain text.
fn messages(list: &[Value]) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::with_capacity(list.len());
    let mut waiting: std::collections::VecDeque<String> = Default::default();
    let mut n = 0;
    let unanswered = |waiting: &mut std::collections::VecDeque<String>, out: &mut Vec<Value>| {
        for id in waiting.drain(..) {
            out.push(json!({ "role": "tool", "tool_call_id": id, "content": "This did not run." }));
        }
    };
    for m in list {
        let content = m["content"].as_str().unwrap_or_default();
        if m["role"] == "tool" {
            out.push(match waiting.pop_front() {
                Some(id) => json!({ "role": "tool", "tool_call_id": id, "content": content }),
                None => json!({ "role": "user", "content": format!("(From a tool that ran earlier:)\n{}", content) }),
            });
            continue;
        }
        unanswered(&mut waiting, &mut out);
        let mut o = json!({ "role": m["role"], "content": content });
        if let Some(pictures) = m["images"].as_array().filter(|p| !p.is_empty()) {
            let mut parts = vec![json!({ "type": "text", "text": content })];
            parts.extend(pictures.iter().filter_map(Value::as_str).map(|p| json!({ "type": "image_url", "image_url": { "url": picture_url(p) } })));
            o["content"] = json!(parts);
        }
        if let Some(calls) = m["tool_calls"].as_array().filter(|c| !c.is_empty()) {
            let calls: Vec<Value> = calls
                .iter()
                .map(|c| {
                    n += 1;
                    let id = format!("call_{}", n);
                    waiting.push_back(id.clone());
                    let args = match &c["function"]["arguments"] {
                        Value::String(s) => s.clone(),
                        Value::Null => "{}".into(),
                        v => v.to_string(),
                    };
                    json!({ "id": id, "type": "function", "function": { "name": c["function"]["name"], "arguments": args } })
                })
                .collect();
            o["tool_calls"] = json!(calls);
        }
        out.push(o);
    }
    unanswered(&mut waiting, &mut out);
    out
}

/// A body for `api/chat` as one for `v1/chat/completions`.
pub fn question(body: &Value) -> Value {
    let mut o = Map::new();
    o.insert("model".into(), body["model"].clone());
    o.insert("messages".into(), json!(messages(body["messages"].as_array().map_or(&[], |m| m))));
    let stream = body["stream"] == true;
    o.insert("stream".into(), json!(stream));
    if stream {
        o.insert("stream_options".into(), json!({ "include_usage": true }));
    }
    if body["tools"].as_array().is_some_and(|t| !t.is_empty()) {
        o.insert("tools".into(), body["tools"].clone());
    }
    // `num_ctx` has no word here: the server was started with its own.
    for (theirs, ours) in [("temperature", "temperature"), ("max_tokens", "num_predict"), ("stop", "stop")] {
        if !body["options"][ours].is_null() {
            o.insert(theirs.into(), body["options"][ours].clone());
        }
    }
    if body["think"] == false {
        // Each server has its own switch, and skips the one it does not know.
        o.insert("chat_template_kwargs".into(), json!({ "enable_thinking": false }));
        o.insert("reasoning_effort".into(), json!("none"));
    }
    if body["format"].is_object() {
        o.insert("response_format".into(), json!({ "type": "json_schema", "json_schema": { "name": "answer", "strict": true, "schema": body["format"] } }));
    }
    Value::Object(o)
}

/// Take one switch for thinking out of a question. False: it has none left.
pub fn without_a_switch(question: &mut Value) -> bool {
    let Some(q) = question.as_object_mut() else { return false };
    q.remove("reasoning_effort").is_some() || q.remove("chat_template_kwargs").is_some()
}

/// Why a server said no, in its own words.
pub fn reason(v: &Value) -> Option<&str> {
    v["error"].as_str().or(v["error"]["message"].as_str())
}

fn thoughts(m: &Value) -> &str {
    m["reasoning_content"].as_str().or(m["reasoning"].as_str()).unwrap_or_default()
}

fn why_done(reason: &Value) -> &str {
    if reason == "length" { "length" } else { "stop" }
}

/// A whole reply from `v1/chat/completions`, as `api/chat` gives it.
pub fn answer(v: &Value) -> Value {
    let c = &v["choices"][0];
    let m = &c["message"];
    // A server that does not take the thoughts apart leaves them in the text.
    let text = m["content"].as_str().unwrap_or_default();
    let text = text.split_once("</think>").map_or(text, |(_, said)| said);
    json!({
        "model": v["model"],
        "message": { "role": "assistant", "content": text, "thinking": thoughts(m), "tool_calls": m["tool_calls"] },
        "done": true,
        "done_reason": why_done(&c["finish_reason"]),
        "prompt_eval_count": v["usage"]["prompt_tokens"],
        "eval_count": v["usage"]["completion_tokens"],
    })
}

/// Turns the pieces of a streamed reply into the lines Ollama streams. A tool
/// call comes in crumbs here, so the calls are given out whole, at the end.
#[derive(Default)]
pub struct Pieces {
    calls: Vec<(String, String)>,
    reason: Value,
    usage: Value,
}

impl Pieces {
    pub fn line(&mut self, line: &str) -> Option<Value> {
        let v: Value = serde_json::from_str(line.strip_prefix("data:")?.trim()).ok()?;
        if reason(&v).is_some() {
            return Some(v);
        }
        if v["usage"].is_object() {
            self.usage = v["usage"].clone();
        }
        let c = &v["choices"][0];
        if !c["finish_reason"].is_null() {
            self.reason = c["finish_reason"].clone();
        }
        let d = &c["delta"];
        for call in d["tool_calls"].as_array().into_iter().flatten() {
            let i = call["index"].as_u64().map_or(self.calls.len(), |i| i as usize).min(self.calls.len());
            if i == self.calls.len() {
                self.calls.push(Default::default());
            }
            self.calls[i].0.push_str(call["function"]["name"].as_str().unwrap_or_default());
            self.calls[i].1.push_str(call["function"]["arguments"].as_str().unwrap_or_default());
        }
        let (text, thinking) = (d["content"].as_str().unwrap_or_default(), thoughts(d));
        (!text.is_empty() || !thinking.is_empty()).then(|| json!({ "message": { "content": text, "thinking": thinking } }))
    }

    pub fn end(self) -> Value {
        let calls: Vec<Value> = self
            .calls
            .into_iter()
            .filter(|(name, _)| !name.is_empty())
            // As an object, the way it is saved for a chat with Ollama.
            .map(|(name, args)| json!({ "function": { "name": name, "arguments": serde_json::from_str::<Value>(&args).unwrap_or_else(|_| json!({})) } }))
            .collect();
        json!({
            "message": { "content": "", "tool_calls": calls },
            "done": true,
            "done_reason": why_done(&self.reason),
            "prompt_eval_count": self.usage["prompt_tokens"],
            "eval_count": self.usage["completion_tokens"],
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_is_taken_as_people_copy_it() {
        assert_eq!(url("http://localhost:1234/v1/", "v1/models"), "http://localhost:1234/v1/models");
        assert_eq!(url(" http://gpu:11434/ ", "api/tags"), "http://gpu:11434/api/tags");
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
    }

    #[test]
    fn calls_and_results_are_tied_together() {
        let call = |name: &str| json!({ "function": { "name": name, "arguments": { "path": "." } } });
        let out = messages(&[
            json!({ "role": "tool", "content": "cut off from its call" }),
            json!({ "role": "user", "content": "Look" }),
            json!({ "role": "assistant", "content": "", "tool_calls": [call("a"), call("b"), call("c")] }),
            json!({ "role": "tool", "content": "one" }),
            json!({ "role": "tool", "content": "two" }),
            json!({ "role": "user", "content": "And now?" }),
        ]);
        assert_eq!(out[0]["role"], "user");
        let calls = out[2]["tool_calls"].as_array().unwrap();
        assert_eq!(calls[0]["function"]["arguments"], r#"{"path":"."}"#);
        assert_eq!((&out[3]["tool_call_id"], &out[4]["tool_call_id"]), (&calls[0]["id"], &calls[1]["id"]));
        assert_eq!((&out[5]["role"], &out[5]["tool_call_id"]), (&json!("tool"), &calls[2]["id"]), "the one that never ran");
        assert_eq!(out[6]["content"], "And now?");
    }

    #[test]
    fn a_picture_and_the_switches_are_put_in_their_words() {
        let q = question(&json!({ "model": "m", "stream": false, "think": false, "format": { "type": "object" },
            "options": { "temperature": 0, "num_ctx": 8192, "num_predict": 9, "stop": ["x"] },
            "messages": [{ "role": "user", "content": "Read", "images": ["iVBORw0"] }] }));
        assert_eq!(q["messages"][0]["content"][1]["image_url"]["url"], "data:image/png;base64,iVBORw0");
        assert_eq!((&q["max_tokens"], &q["temperature"], &q["stop"][0]), (&json!(9), &json!(0), &json!("x")));
        assert_eq!(q["chat_template_kwargs"]["enable_thinking"], false);
        assert_eq!(q["response_format"]["json_schema"]["schema"]["type"], "object");
        let mut q = q;
        assert!(without_a_switch(&mut q) && q.get("chat_template_kwargs").is_some(), "one at a time");
        assert!(without_a_switch(&mut q) && !without_a_switch(&mut q));
        assert!(q.get("options").is_none() && q.get("stream_options").is_none() && q.get("tools").is_none());
    }

    #[test]
    fn a_stream_in_crumbs_comes_out_whole() {
        let mut p = Pieces::default();
        assert_eq!(p.line(": keep-alive"), None);
        assert_eq!(p.line(r#"data: {"choices":[{"delta":{"reasoning_content":"Hm"}}]}"#).unwrap()["message"]["thinking"], "Hm");
        assert_eq!(p.line(r#"data: {"choices":[{"delta":{"content":"Hi"}}]}"#).unwrap()["message"]["content"], "Hi");
        for l in [
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"x","function":{"name":"list_dir","arguments":""}}]}}]}"#,
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"path\":"}}]}}]}"#,
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\".\"}"}},{"index":1,"function":{"name":"b","arguments":"{}"}}]}}]}"#,
            r#"data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}"#,
            r#"data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":3}}"#,
            "data: [DONE]",
        ] {
            assert_eq!(p.line(l), None);
        }
        let end = p.end();
        assert_eq!(end["message"]["tool_calls"][0]["function"], json!({ "name": "list_dir", "arguments": { "path": "." } }));
        assert_eq!(end["message"]["tool_calls"][1]["function"]["name"], "b");
        assert_eq!((&end["done_reason"], &end["prompt_eval_count"], &end["eval_count"]), (&json!("stop"), &json!(7), &json!(3)));
        assert_eq!(reason(&Pieces::default().line(r#"data: {"error":{"message":"too long"}}"#).unwrap()), Some("too long"));
    }

    #[test]
    fn lm_studio_says_what_a_model_can_do() {
        let new = lm_studio_model(&json!({ "type": "llm", "key": "qwen/qwen3.5-9b", "size_bytes": 5, "architecture": "qwen35", "max_context_length": 262144,
            "loaded_instances": [{ "id": "x", "config": { "context_length": 4096 } }], "capabilities": { "vision": true, "trained_for_tool_use": true } })).unwrap();
        assert_eq!((new.given, new.most, new.can), (Some(4096), Some(262144), Some(vec!["completion", "vision", "tools"])));
        let old = lm_studio_model(&json!({ "id": "text-embedding-nomic", "type": "embeddings", "state": "not-loaded", "max_context_length": 2048 })).unwrap();
        assert_eq!((old.given, old.can), (None, Some(vec!["embedding"])));
    }
}
