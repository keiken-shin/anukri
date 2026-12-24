//! Ollama, in its own format. It takes more from us than the others: the size
//! of the window with each question, and which model to get.

use super::{Ask, Crumbs, Later, Model, No, Piece, Provider, Server};
use serde_json::{json, Value};

/// Where Ollama listens, and the address that is used when none is set.
pub const HOME: &str = "http://127.0.0.1:11434";

/// Tokens the search model reads at once. The longest passage is far less.
const SEARCH_ROOM: u32 = 4096;

pub struct Ollama;

impl Provider for Ollama {
    fn name(&self) -> &'static str {
        "Ollama"
    }
    fn knows<'a>(&'a self, server: &'a Server) -> Later<'a, Result<bool, No>> {
        // LM Studio answers every path, with an error in the text.
        Box::pin(async { Ok(server.get("api/version").await?["version"].is_string()) })
    }
    fn takes_room(&self) -> bool {
        true
    }
    fn gets_models(&self) -> bool {
        true
    }

    fn models<'a>(&'a self, server: &'a Server) -> Later<'a, Result<Vec<Model>, No>> {
        Box::pin(async {
            let v = server.get("api/tags").await?;
            let mut list: Vec<Model> = v["models"].as_array().into_iter().flatten().filter_map(model).collect();
            // An older Ollama tells what a model can do only when asked for each.
            for m in list.iter_mut().filter(|m| m.can.is_none()) {
                if let Ok(v) = server.post("api/show", &json!({ "model": m.id }), super::QUICK).await {
                    m.can = words(&v["capabilities"]);
                    let info = v["model_info"].as_object().into_iter().flatten();
                    m.most = info.filter(|(k, _)| k.ends_with(".context_length")).find_map(|(_, n)| n.as_u64());
                }
            }
            Ok(list)
        })
    }
    fn room<'a>(&'a self, _: &'a Server, _: &'a str) -> Later<'a, Option<usize>> {
        Box::pin(async { None })
    }

    fn chat_path(&self) -> &'static str {
        "api/chat"
    }
    fn chat_body(&self, ask: &Ask, stream: bool) -> Value {
        let mut options = json!({ "num_ctx": ask.room });
        if let Some(t) = ask.temperature {
            options["temperature"] = json!(t);
        }
        if let Some(n) = ask.most {
            options["num_predict"] = json!(n);
        }
        if !ask.stop.is_empty() {
            options["stop"] = json!(ask.stop);
        }
        let mut body = json!({ "model": ask.model, "messages": ask.messages, "stream": stream, "options": options });
        if !ask.tools.is_empty() {
            body["tools"] = json!(ask.tools);
        }
        if ask.no_thoughts {
            body["think"] = json!(false);
        }
        if let Some(shape) = &ask.shape {
            body["format"] = shape.clone();
        }
        body
    }
    fn simpler(&self, _: &mut Value) -> bool {
        false
    }
    fn answer(&self, v: &Value) -> Piece {
        let m = &v["message"];
        let text = |key: &str| m[key].as_str().unwrap_or_default().to_string();
        Piece {
            text: text("content"),
            // The second one is an older name for it.
            thinking: text(if m["thinking"].is_string() { "thinking" } else { "reasoning_content" }),
            calls: m["tool_calls"].as_array().cloned().unwrap_or_default(),
            read: v["prompt_eval_count"].as_u64(),
            wrote: v["eval_count"].as_u64(),
            end: v["done_reason"].as_str().map(String::from),
        }
    }
    /// Each line is an answer with a few words in it.
    fn line(&self, line: &str, crumbs: &mut Crumbs) -> Result<Option<Piece>, String> {
        let Ok(v) = serde_json::from_str::<Value>(line) else { return Ok(None) };
        if let Some(why) = super::reason(&v) {
            return Err(why.into());
        }
        let piece = self.answer(&v);
        if piece.end.is_some() {
            crumbs.last.end = piece.end.clone();
        }
        Ok(Some(piece))
    }

    fn search_path(&self) -> &'static str {
        "api/embed"
    }
    fn search_body(&self, model: &str, texts: &[String]) -> Value {
        // A passage is a page at most. Left to the server, this small model took
        // room for 32K tokens, 4.6 GB, beside the chat model on the same card.
        json!({ "model": model, "input": texts, "options": { "num_ctx": SEARCH_ROOM } })
    }
    fn vectors<'a>(&self, v: &'a Value) -> Vec<&'a Value> {
        v["embeddings"].as_array().into_iter().flatten().collect()
    }
}

fn words(v: &Value) -> Option<Vec<String>> {
    Some(v.as_array()?.iter().filter_map(Value::as_str).map(String::from).collect())
}

fn model(m: &Value) -> Option<Model> {
    Some(Model {
        id: m["name"].as_str()?.to_string(),
        bytes: m["size"].as_u64().unwrap_or(0),
        family: m["details"]["family"].as_str().unwrap_or_default().to_string(),
        most: m["details"]["context_length"].as_u64(),
        given: None,
        can: words(&m["capabilities"]),
    })
}

#[cfg(test)]
mod tests {
    use super::super::ChatMessage;
    use super::*;

    #[test]
    fn a_question_has_only_what_was_asked_for() {
        let ask = Ask { model: "m".into(), messages: vec![ChatMessage::new("user", "Hi")], room: 4096, ..Default::default() };
        assert_eq!(
            Ollama.chat_body(&ask, true),
            json!({ "model": "m", "messages": [{ "role": "user", "content": "Hi" }], "stream": true, "options": { "num_ctx": 4096 } })
        );
        let ask = Ask { no_thoughts: true, temperature: Some(0.0), most: Some(9), stop: vec!["x".into()], shape: Some(json!({ "type": "object" })), ..ask };
        let body = Ollama.chat_body(&ask, false);
        assert_eq!(body["options"], json!({ "num_ctx": 4096, "temperature": 0.0, "num_predict": 9, "stop": ["x"] }));
        assert_eq!((&body["think"], &body["format"]["type"]), (&json!(false), &json!("object")));
    }

    #[test]
    fn a_line_is_read_and_a_broken_one_is_skipped() {
        let mut c = Crumbs::default();
        assert_eq!(Ollama.line("not json", &mut c), Ok(None));
        let last = r#"{"message":{"content":"Hi","tool_calls":[{"function":{"name":"a","arguments":{}}}]},"done":true,"done_reason":"length","prompt_eval_count":7,"eval_count":3}"#;
        let p = Ollama.line(last, &mut c).unwrap().unwrap();
        assert_eq!((p.text.as_str(), p.calls.len(), p.read, p.wrote, p.end.as_deref()), ("Hi", 1, Some(7), Some(3), Some("length")));
        assert_eq!(c.whole(), Piece { end: Some("length".into()), ..Default::default() }, "the end does not say the calls again");
        assert_eq!(Ollama.answer(&json!({ "message": { "reasoning_content": "Hm" } })).thinking, "Hm");
        assert_eq!(Ollama.line(r#"{"error":"out of memory"}"#, &mut Crumbs::default()), Err("out of memory".into()));
    }
}
