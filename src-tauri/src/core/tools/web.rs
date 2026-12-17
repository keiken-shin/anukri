//! Web search.
//!
//! This is the old `src-tauri/src/tools/search.rs`, moved into the harness and
//! changed from `reqwest::blocking` to the async client.
//!
//! The change is not cosmetic. The run loop is async, and calling a blocking
//! reqwest client from inside a Tokio runtime panics at runtime with "cannot
//! start a runtime from within a runtime". The old code only worked because
//! Tauri ran it on the main thread as a synchronous command.

use scraper::{Html, Selector};
use serde_json::{json, Value};
use std::time::Duration;

pub const NAME: &str = "web_search";

const MAX_RESULTS: usize = 5;
const TIMEOUT: Duration = Duration::from_secs(15);

pub fn definition() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": NAME,
            "description": "Search the web for current information. \
                Returns the top few results with a title, a snippet, and a link.",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "What to search for."
                    }
                },
                "required": ["query"]
            }
        }
    })
}

pub async fn run(args: &Value) -> Value {
    let query = args.get("query").and_then(|v| v.as_str()).unwrap_or("").trim();
    if query.is_empty() {
        return json!({ "error": "web_search needs a non-empty \"query\"." });
    }

    if let Some(left) = blocked_for() {
        return json!({ "error": blocked_message(left) });
    }
    match search(query).await {
        Ok(v) => v,
        Err(e) => json!({ "error": e }),
    }
}

/// When DuckDuckGo last answered with its bot check. Sending more searches
/// during the block only keeps it going, so none are sent for a while.
static BLOCKED_AT: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);
const COOL_DOWN: Duration = Duration::from_secs(5 * 60);

fn blocked_for() -> Option<Duration> {
    let at = (*BLOCKED_AT.lock().unwrap_or_else(|e| e.into_inner()))?;
    COOL_DOWN.checked_sub(at.elapsed()).filter(|d| !d.is_zero())
}

fn blocked_message(left: Duration) -> String {
    format!(
        "The search engine is refusing automatic searches from this computer for now. \
         Do not search again; tell the user web search is unavailable for about {} more minutes.",
        left.as_secs().div_ceil(60).max(1)
    )
}

/// DuckDuckGo answers a burst of searches with status 202 and a bot check
/// page ("anomaly"), not with results. Seen on 2026-12-17 after three
/// searches in a row.
fn is_bot_check(status: reqwest::StatusCode, body: &str) -> bool {
    status == reqwest::StatusCode::ACCEPTED || body.contains("anomaly-modal")
}

async fn search(query: &str) -> Result<Value, String> {
    let url = format!(
        "https://html.duckduckgo.com/html/?q={}",
        urlencoding::encode(query)
    );

    let client = reqwest::Client::builder()
        // A generic desktop browser string. It identifies a browser, not the
        // user: nothing about this machine or its owner goes out in a header.
        .user_agent(
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
             (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36",
        )
        .timeout(TIMEOUT)
        .build()
        .map_err(|e| format!("Could not build the HTTP client: {}", e))?;

    let res = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("The search request failed: {}", e))?;

    let status = res.status();
    if !status.is_success() {
        return Err(format!("The search engine returned {}.", status));
    }

    let body = res
        .text()
        .await
        .map_err(|e| format!("Could not read the search response: {}", e))?;

    if is_bot_check(status, &body) {
        *BLOCKED_AT.lock().unwrap_or_else(|e| e.into_inner()) = Some(std::time::Instant::now());
        return Err(blocked_message(COOL_DOWN));
    }
    Ok(parse_results(query, &body))
}

/// Parse DuckDuckGo's HTML result list.
///
/// Kept separate from the network call so it can be tested on a fixed page.
fn parse_results(query: &str, body: &str) -> Value {
    let document = Html::parse_document(body);

    // These selectors are unwrapped because they are compile-time constants
    // written here, not user input. If one of them were wrong, every search
    // would fail, which the test below would catch.
    let result_selector = Selector::parse(".result").unwrap();
    let title_selector = Selector::parse(".result__title a").unwrap();
    let snippet_selector = Selector::parse(".result__snippet").unwrap();
    let url_selector = Selector::parse(".result__url").unwrap();

    let mut results = Vec::new();

    for element in document.select(&result_selector) {
        if results.len() >= MAX_RESULTS {
            break;
        }

        let text_of = |sel: &Selector| {
            element
                .select(sel)
                .next()
                .map(|e| e.text().collect::<Vec<_>>().join(" ").trim().to_string())
                .filter(|s| !s.is_empty())
        };

        let title = text_of(&title_selector);
        let snippet = text_of(&snippet_selector);
        let link = text_of(&url_selector);

        if let (Some(t), Some(s), Some(l)) = (title, snippet, link) {
            let bare = l
                .trim()
                .trim_start_matches("https://")
                .trim_start_matches("http://")
                .trim();
            results.push(json!({
                "title": t,
                "snippet": s,
                "url": format!("https://{}", bare),
            }));
        }
    }

    if results.is_empty() {
        return json!({
            "query": query,
            "results": [],
            "note": "No results came back. The search may have been blocked, or the query may be too narrow."
        });
    }

    json!({ "query": query, "results": results })
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = r#"
    <html><body>
      <div class="result">
        <h2 class="result__title"><a href="x">Rust ownership</a></h2>
        <a class="result__snippet">Ownership is how Rust manages memory.</a>
        <a class="result__url">doc.rust-lang.org/book</a>
      </div>
      <div class="result">
        <h2 class="result__title"><a href="y">Borrow checker</a></h2>
        <a class="result__snippet">The borrow checker enforces the rules.</a>
        <a class="result__url">https://blog.rust-lang.org/bc</a>
      </div>
      <div class="result">
        <h2 class="result__title"><a href="z">Incomplete</a></h2>
      </div>
    </body></html>
    "#;

    #[test]
    fn parses_complete_results_and_drops_incomplete_ones() {
        let out = parse_results("rust", PAGE);
        let results = out["results"].as_array().unwrap();
        assert_eq!(results.len(), 2, "the third result has no snippet or url");
        assert_eq!(results[0]["title"], "Rust ownership");
        assert_eq!(results[0]["url"], "https://doc.rust-lang.org/book");
        // An already-absolute url is not doubled up.
        assert_eq!(results[1]["url"], "https://blog.rust-lang.org/bc");
    }

    #[test]
    fn an_empty_page_reports_instead_of_looking_successful() {
        let out = parse_results("rust", "<html><body></body></html>");
        assert_eq!(out["results"].as_array().unwrap().len(), 0);
        assert!(out["note"].as_str().unwrap().contains("No results"));
    }

    #[test]
    fn the_bot_check_page_is_a_block_not_an_empty_result() {
        assert!(is_bot_check(reqwest::StatusCode::ACCEPTED, ""));
        assert!(is_bot_check(reqwest::StatusCode::OK, r#"<div class="anomaly-modal__title">"#));
        assert!(!is_bot_check(reqwest::StatusCode::OK, PAGE));
        assert!(blocked_message(Duration::from_secs(61)).contains("about 2 more minutes"));
    }

    #[test]
    fn an_empty_query_is_refused_without_a_request() {
        let out = tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(run(&json!({"query": "   "})));
        assert!(out["error"].as_str().unwrap().contains("non-empty"));
    }
}
