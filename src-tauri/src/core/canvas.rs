//! The canvas preview runs HTML the model wrote. It is served from its own
//! origin (`canvas://`, `http://canvas.localhost` on Windows) with its own
//! security policy: its scripts run, but it cannot reach any network, not even
//! the app's own commands. The app's policy (tauri.conf.json) forbids inline
//! scripts, and an iframe given the HTML directly would inherit that policy.

use std::sync::Mutex;
use tauri::http::{header, Response};

pub const SCHEME: &str = "canvas";

/// Scripts and styles inside the page only. `default-src 'none'` also
/// covers fetch, WebSocket, images and fonts from anywhere else.
const POLICY: &str = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; \
style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; \
form-action 'none'; base-uri 'none'";

/// Only one preview shows at a time, so one page is kept.
static PAGE: Mutex<String> = Mutex::new(String::new());

/// Set the page the preview frame loads next.
#[tauri::command]
pub fn canvas_show(html: String) {
    *PAGE.lock().unwrap() = html;
}

pub fn serve() -> Response<Vec<u8>> {
    Response::builder()
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::CONTENT_SECURITY_POLICY, POLICY)
        .body(PAGE.lock().unwrap().clone().into_bytes())
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serves_the_last_page_with_no_network() {
        canvas_show("<p>hi</p>".into());
        let res = serve();
        assert_eq!(res.body(), b"<p>hi</p>");
        let policy = res.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap();
        assert!(policy.starts_with("default-src 'none'") && !policy.contains("connect-src"));
    }
}
