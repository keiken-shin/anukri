//! The canvas preview runs HTML the model wrote. It is served from its own
//! origin (`canvas://`, `http://canvas.localhost` on Windows) with its own
//! security policy: its scripts run, but it cannot reach any network, not even
//! the app's own commands. The app's policy (tauri.conf.json) forbids inline
//! scripts, and an iframe given the HTML directly would inherit that policy.

use std::sync::Mutex;
use tauri::http::{header, Response};

use super::drafts;
use crate::db::Database;

pub const SCHEME: &str = "canvas";

/// The small pictures of drafts come from an origin of their own, so the
/// webview runs them in another process: a page that never stops can blank the
/// other pictures, but not the draft that is open.
pub const THUMB_SCHEME: &str = "canvas-thumb";

/// Scripts and styles inside the page only. `default-src 'none'` also
/// covers fetch, WebSocket, images and fonts from anywhere else.
const POLICY: &str = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; \
style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; \
form-action 'none'; base-uri 'none'";

/// The one page that is open to be looked at. The small pictures of drafts are
/// many at once, so those are asked for by draft: `/draft/<id>/<version>`.
static PAGE: Mutex<String> = Mutex::new(String::new());

/// Set the page the preview frame loads next.
#[tauri::command]
pub fn canvas_show(html: String) {
    *PAGE.lock().unwrap() = html;
}

/// The draft and version a path asks for.
fn draft_of(path: &str) -> Option<(&str, i64)> {
    let (id, n) = path.trim_start_matches('/').strip_prefix("draft/")?.split_once('/')?;
    Some((id, n.parse().ok()?))
}

pub fn serve(db: &Database, path: &str) -> Response<Vec<u8>> {
    // `convertFileSrc` writes the whole path as one name, with its slashes escaped.
    let path = path.replace("%2F", "/");
    let page = match draft_of(&path) {
        Some((id, n)) => drafts::page(db, id, n).unwrap_or_default(),
        None => PAGE.lock().unwrap().clone(),
    };
    Response::builder()
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::CONTENT_SECURITY_POLICY, POLICY)
        .body(page.into_bytes())
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serves_the_last_page_with_no_network() {
        canvas_show("<p>hi</p>".into());
        let db = Database::new(":memory:").unwrap();
        let res = serve(&db, "/1766");
        assert_eq!(res.body(), b"<p>hi</p>");
        let policy = res.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap();
        assert!(policy.starts_with("default-src 'none'") && !policy.contains("connect-src"));
        assert!(serve(&db, "/draft%2Fnope%2F1").body().is_empty(), "not the last page");
    }

    #[test]
    fn a_path_names_a_draft() {
        assert_eq!(draft_of("/draft/a-b/2"), Some(("a-b", 2)));
        assert_eq!(draft_of("/1766"), None);
        assert_eq!(draft_of("/draft/a-b"), None);
    }
}
