//! The OpenAI format, which most programs speak, and the ones that add a
//! little of their own to it. The functions here are the defaults of
//! `Provider`: what a new provider gets when it says nothing else.

use super::{Ask, ChatMessage, Crumbs, Later, Model, No, Piece, Provider, Server};
use crate::core::engine;
use serde_json::{json, Map, Value};
use std::collections::VecDeque;
use std::future::Future;

/// Any server with this format: vLLM, Jan, and others.
pub struct OpenAi;

impl Provider for OpenAi {
    fn name(&self) -> &'static str {
        "Model server"
    }
    fn knows<'a>(&'a self, server: &'a Server) -> Later<'a, Result<bool, No>> {
        Box::pin(async { Ok(server.get("v1/models").await?["data"].is_array()) })
    }
}

/// The engine that Anukri brings itself (`core/engine.rs`).
pub struct Own;

impl Provider for Own {
    fn name(&self) -> &'static str {
        "Anukri's engine"
    }
    fn knows<'a>(&'a self, server: &'a Server) -> Later<'a, Result<bool, No>> {
        Box::pin(async { Ok(server.at == engine::AT && server.get("health").await?["status"] == "ok") })
    }
    fn models<'a>(&'a self, server: &'a Server) -> Later<'a, Result<Vec<Model>, No>> {
        Box::pin(async {
            let list = models(server).await?;
            Ok(list.into_iter().map(|m| Model { bytes: engine::size_of(&m.id), ..m }).collect())
        })
    }
}

pub struct LmStudio;

impl Provider for LmStudio {
    fn name(&self) -> &'static str {
        "LM Studio"
    }
    fn knows<'a>(&'a self, server: &'a Server) -> Later<'a, Result<bool, No>> {
        Box::pin(async { Ok(server.get("api/v0/models").await?["data"].is_array()) })
    }
    fn models<'a>(&'a self, server: &'a Server) -> Later<'a, Result<Vec<Model>, No>> {
        Box::pin(async {
            // The new list says what each model can do. Older versions have only v0.
            let new = server.get("api/v1/models").await.unwrap_or_default();
            let old = if new["models"].is_array() { Value::Null } else { server.get("api/v0/models").await? };
            let list = new["models"].as_array().or(old["data"].as_array());
            Ok(list.into_iter().flatten().filter_map(lm_studio_model).collect())
        })
    }
    /// It loads a model at its first question, and only then says how much
    /// room it has. The load comes now or a moment later: the same wait.
    fn room<'a>(&'a self, server: &'a Server, model: &'a str) -> Later<'a, Option<usize>> {
        Box::pin(async move {
            if let Some(n) = room(self.models(server), model).await {
                return Some(n);
            }
            let first = Ask { model: model.into(), messages: vec![ChatMessage::new("user", "Hi")], most: Some(1), ..Default::default() };
            let _ = server.ask(&first).await;
            room(self.models(server), model).await
        })
    }
}

pub struct LlamaCpp;

impl Provider for LlamaCpp {
    fn name(&self) -> &'static str {
        "llama.cpp"
    }
    fn knows<'a>(&'a self, server: &'a Server) -> Later<'a, Result<bool, No>> {
        // Without the right key this is refused, and the list of models is not.
        Box::pin(async { Ok(server.get("props").await?["default_generation_settings"].is_object()) })
    }
    fn models<'a>(&'a self, server: &'a Server) -> Later<'a, Result<Vec<Model>, No>> {
        Box::pin(async {
            let mut list = models(server).await?;
            // It says the rest about the one model it runs in another place.
            if let [one] = &mut list[..] {
                let p = server.get("props").await?;
                one.given = p["default_generation_settings"]["n_ctx"].as_u64().or(one.given);
                if one.can.is_none() {
                    one.can = Some(can(p["modalities"]["vision"] == true, true));
                }
            }
            Ok(list)
        })
    }
}

// ── models ────────────────────────────────────────────────────────────────────

fn can(see: bool, tools: bool) -> Vec<String> {
    [("completion", true), ("vision", see), ("tools", tools)].into_iter().filter(|(_, yes)| *yes).map(|(what, _)| what.to_string()).collect()
}

fn searches() -> Vec<String> {
    vec!["embedding".into()]
}

pub async fn models(server: &Server) -> Result<Vec<Model>, No> {
    let v = server.get("v1/models").await?;
    Ok(v["data"].as_array().into_iter().flatten().filter_map(model).collect())
}

pub async fn room(list: impl Future<Output = Result<Vec<Model>, No>>, model: &str) -> Option<usize> {
    list.await.ok()?.into_iter().find(|m| m.id == model)?.given.map(|n| n as usize)
}

fn model(m: &Value) -> Option<Model> {
    let id = m["id"].as_str()?.to_string();
    // Newer llama.cpp says here what it takes in.
    let takes = m["architecture"]["input_modalities"].as_array();
    let talks = takes.map(|t| can(t.iter().any(|t| t == "image"), true));
    Some(Model {
        bytes: m["meta"]["size"].as_u64().unwrap_or(0),
        // vLLM, then llama.cpp with one model, and with several.
        given: m["max_model_len"].as_u64().or(m["meta"]["n_ctx"].as_u64()).or(m["context_length"].as_u64()),
        most: m["meta"]["n_ctx_train"].as_u64(),
        can: if id.to_lowercase().contains("embed") { Some(searches()) } else { talks },
        id,
        ..Default::default()
    })
}

fn lm_studio_model(m: &Value) -> Option<Model> {
    let kind = m["type"].as_str().unwrap_or_default();
    let caps = &m["capabilities"];
    let has = |new: &str, old: &str| caps[new] == true || caps.as_array().is_some_and(|c| c.iter().any(|c| c == old));
    let loaded = m["loaded_instances"].as_array().into_iter().flatten().filter_map(|i| i["config"]["context_length"].as_u64()).min();
    Some(Model {
        id: m["key"].as_str().or(m["id"].as_str())?.to_string(),
        bytes: m["size_bytes"].as_u64().unwrap_or(0),
        family: m["architecture"].as_str().or(m["arch"].as_str()).unwrap_or_default().to_string(),
        most: m["max_context_length"].as_u64(),
        given: loaded.or(m["loaded_context_length"].as_u64()),
        can: Some(if kind.starts_with("embedding") { searches() } else { can(kind == "vlm" || has("vision", "vision"), has("trained_for_tool_use", "tool_use")) }),
    })
}

// ── a question ────────────────────────────────────────────────────────────────

fn picture_url(base64: &str) -> String {
    let kind = match base64.get(..4) {
        Some("iVBO") => "png",
        Some("UklG") => "webp",
        _ => "jpeg",
    };
    format!("data:image/{};base64,{}", kind, base64)
}

/// The messages with pictures, tool calls and tool results in this form.
///
/// Here every result names the call it belongs to, and every call must have a
/// result. Our own messages go by the order, so the names are made here. A
/// result whose call was cut off the start of the chat becomes plain text.
fn messages(list: &[ChatMessage]) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::with_capacity(list.len());
    let mut waiting: VecDeque<String> = Default::default();
    let mut n = 0;
    let unanswered = |waiting: &mut VecDeque<String>, out: &mut Vec<Value>| {
        for id in waiting.drain(..) {
            out.push(json!({ "role": "tool", "tool_call_id": id, "content": "This did not run." }));
        }
    };
    for m in list {
        if m.role == "tool" {
            out.push(match waiting.pop_front() {
                Some(id) => json!({ "role": "tool", "tool_call_id": id, "content": m.content }),
                None => json!({ "role": "user", "content": format!("(From a tool that ran earlier:)\n{}", m.content) }),
            });
            continue;
        }
        unanswered(&mut waiting, &mut out);
        let mut o = json!({ "role": m.role, "content": m.content });
        if let Some(pictures) = m.images.as_ref().filter(|p| !p.is_empty()) {
            let mut parts = vec![json!({ "type": "text", "text": m.content })];
            parts.extend(pictures.iter().map(|p| json!({ "type": "image_url", "image_url": { "url": picture_url(p) } })));
            o["content"] = json!(parts);
        }
        if let Some(calls) = m.tool_calls.as_ref().and_then(Value::as_array).filter(|c| !c.is_empty()) {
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

pub fn question(ask: &Ask, stream: bool) -> Value {
    let mut o = Map::new();
    let mut put = |key: &str, v: Value| o.insert(key.into(), v);
    put("model", json!(ask.model));
    put("messages", json!(messages(&ask.messages)));
    put("stream", json!(stream));
    if stream {
        put("stream_options", json!({ "include_usage": true }));
    }
    if !ask.tools.is_empty() {
        put("tools", json!(ask.tools));
    }
    // `ask.room` has no word here: the server was started with its own.
    if let Some(t) = ask.temperature {
        put("temperature", json!(t));
    }
    if let Some(n) = ask.most {
        put("max_tokens", json!(n));
    }
    if !ask.stop.is_empty() {
        put("stop", json!(ask.stop));
    }
    if ask.no_thoughts {
        // Each server has its own switch, and skips the one it does not know.
        put("chat_template_kwargs", json!({ "enable_thinking": false }));
        put("reasoning_effort", json!("none"));
    }
    if let Some(shape) = &ask.shape {
        put("response_format", json!({ "type": "json_schema", "json_schema": { "name": "answer", "strict": true, "schema": shape } }));
    }
    Value::Object(o)
}

/// Take one switch for thinking out of a question: some servers refuse the one
/// they do not know. False: it has none left.
pub fn without_a_switch(question: &mut Value) -> bool {
    let Some(q) = question.as_object_mut() else { return false };
    q.remove("reasoning_effort").is_some() || q.remove("chat_template_kwargs").is_some()
}

// ── an answer ─────────────────────────────────────────────────────────────────

fn thoughts(m: &Value) -> String {
    m["reasoning_content"].as_str().or(m["reasoning"].as_str()).unwrap_or_default().to_string()
}

fn why_done(reason: &Value) -> Option<String> {
    reason.as_str().map(|r| if r == "length" { r } else { "stop" }.to_string())
}

pub fn answer(v: &Value) -> Piece {
    let c = &v["choices"][0];
    let m = &c["message"];
    // A server that does not take the thoughts apart leaves them in the text.
    let text = m["content"].as_str().unwrap_or_default();
    let text = text.split_once("</think>").map_or(text, |(_, said)| said);
    Piece {
        text: text.into(),
        thinking: thoughts(m),
        calls: m["tool_calls"].as_array().cloned().unwrap_or_default(),
        read: v["usage"]["prompt_tokens"].as_u64(),
        wrote: v["usage"]["completion_tokens"].as_u64(),
        end: why_done(&c["finish_reason"]),
    }
}

/// A tool call comes in crumbs, so the calls are given out whole, at the end.
pub fn line(line: &str, crumbs: &mut Crumbs) -> Result<Option<Piece>, String> {
    let Some(v) = line.strip_prefix("data:").and_then(|l| serde_json::from_str::<Value>(l.trim()).ok()) else { return Ok(None) };
    if let Some(why) = super::reason(&v) {
        return Err(why.into());
    }
    if v["usage"].is_object() {
        crumbs.last.read = v["usage"]["prompt_tokens"].as_u64();
        crumbs.last.wrote = v["usage"]["completion_tokens"].as_u64();
    }
    let c = &v["choices"][0];
    if let Some(end) = why_done(&c["finish_reason"]) {
        crumbs.last.end = Some(end);
    }
    let d = &c["delta"];
    for call in d["tool_calls"].as_array().into_iter().flatten() {
        let i = call["index"].as_u64().map_or(crumbs.calls.len(), |i| i as usize).min(crumbs.calls.len());
        if i == crumbs.calls.len() {
            crumbs.calls.push(Default::default());
        }
        crumbs.calls[i].0.push_str(call["function"]["name"].as_str().unwrap_or_default());
        crumbs.calls[i].1.push_str(call["function"]["arguments"].as_str().unwrap_or_default());
    }
    let piece = Piece { text: d["content"].as_str().unwrap_or_default().into(), thinking: thoughts(d), ..Default::default() };
    Ok((piece != Piece::default()).then_some(piece))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calls_and_results_are_tied_together() {
        let call = |name: &str| json!({ "function": { "name": name, "arguments": { "path": "." } } });
        let out = messages(&[
            ChatMessage::new("tool", "cut off from its call"),
            ChatMessage::new("user", "Look"),
            ChatMessage { tool_calls: Some(json!([call("a"), call("b"), call("c")])), ..ChatMessage::new("assistant", "") },
            ChatMessage::new("tool", "one"),
            ChatMessage::new("tool", "two"),
            ChatMessage::new("user", "And now?"),
        ]);
        assert_eq!(out[0]["role"], "user");
        let calls = out[2]["tool_calls"].as_array().unwrap();
        assert_eq!(calls[0]["function"]["arguments"], r#"{"path":"."}"#);
        assert_eq!((&out[3]["tool_call_id"], &out[4]["tool_call_id"]), (&calls[0]["id"], &calls[1]["id"]));
        assert_eq!((&out[5]["role"], &out[5]["tool_call_id"]), (&json!("tool"), &calls[2]["id"]), "the one that never ran");
        assert_eq!(out[6]["content"], "And now?");
    }

    #[test]
    fn a_picture_and_the_switches_are_put_in_these_words() {
        let see = ChatMessage { images: Some(vec!["iVBORw0".into()]), ..ChatMessage::new("user", "Read") };
        let ask = Ask { model: "m".into(), messages: vec![see], room: 8192, no_thoughts: true, temperature: Some(0.0), most: Some(9), stop: vec!["x".into()], shape: Some(json!({ "type": "object" })), ..Default::default() };
        let mut q = question(&ask, false);
        assert_eq!(q["messages"][0]["content"][1]["image_url"]["url"], "data:image/png;base64,iVBORw0");
        assert_eq!((&q["max_tokens"], &q["temperature"], &q["stop"][0]), (&json!(9), &json!(0.0), &json!("x")));
        assert_eq!(q["chat_template_kwargs"]["enable_thinking"], false);
        assert_eq!(q["response_format"]["json_schema"]["schema"]["type"], "object");
        assert!(q.get("stream_options").is_none() && q.get("tools").is_none() && !q.to_string().contains("8192"));
        assert!(without_a_switch(&mut q) && q.get("chat_template_kwargs").is_some(), "one at a time");
        assert!(without_a_switch(&mut q) && !without_a_switch(&mut q));
    }

    #[test]
    fn a_stream_in_crumbs_comes_out_whole() {
        let mut c = Crumbs::default();
        assert_eq!(line(": keep-alive", &mut c), Ok(None));
        assert_eq!(line(r#"data: {"choices":[{"delta":{"reasoning_content":"Hm"}}]}"#, &mut c).unwrap().unwrap().thinking, "Hm");
        assert_eq!(line(r#"data: {"choices":[{"delta":{"content":"Hi"}}]}"#, &mut c).unwrap().unwrap().text, "Hi");
        for l in [
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"x","function":{"name":"list_dir","arguments":""}}]}}]}"#,
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"path\":"}}]}}]}"#,
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\".\"}"}},{"index":1,"function":{"name":"b","arguments":"{}"}}]}}]}"#,
            r#"data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}"#,
            r#"data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":3}}"#,
            "data: [DONE]",
        ] {
            assert_eq!(line(l, &mut c), Ok(None));
        }
        let end = c.whole();
        assert_eq!(end.calls[0]["function"], json!({ "name": "list_dir", "arguments": { "path": "." } }));
        assert_eq!(end.calls[1]["function"]["name"], "b");
        assert_eq!((end.end.as_deref(), end.read, end.wrote), (Some("stop"), Some(7), Some(3)));
        assert_eq!(line(r#"data: {"error":{"message":"too long"}}"#, &mut Crumbs::default()), Err("too long".into()));
    }

    #[test]
    fn a_whole_answer_leaves_the_thoughts_out() {
        let v = json!({ "choices": [{ "message": { "content": "<think>Hm</think>Hi" }, "finish_reason": "length" }], "usage": { "prompt_tokens": 7 } });
        let a = answer(&v);
        assert_eq!((a.text.as_str(), a.end.as_deref(), a.read), ("Hi", Some("length"), Some(7)));
    }

    #[test]
    fn lm_studio_says_what_a_model_can_do() {
        let new = lm_studio_model(&json!({ "type": "llm", "key": "qwen/qwen3.5-9b", "size_bytes": 5, "architecture": "qwen35", "max_context_length": 262144,
            "loaded_instances": [{ "id": "x", "config": { "context_length": 4096 } }], "capabilities": { "vision": true, "trained_for_tool_use": true } })).unwrap();
        assert_eq!((new.given, new.most, new.can), (Some(4096), Some(262144), Some(can(true, true))));
        let old = lm_studio_model(&json!({ "id": "text-embedding-nomic", "type": "embeddings", "state": "not-loaded", "max_context_length": 2048 })).unwrap();
        assert_eq!((old.given, old.can), (None, Some(searches())));
    }
}
