//! Diagrams the model writes as Mermaid text (T9.83).
//!
//! Mermaid draws on the screen, so only the screen knows if a text can be
//! drawn. Before a diagram is kept, the window is asked to try it. What it
//! says goes back to the model, which can then repair its own mistake.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

/// The kind of draft that is drawn.
pub const KIND: &str = "diagram";

const CHANNEL: &str = "diagram://check";

/// The first drawing also loads Mermaid. A window that is still silent after
/// this is reloading or gone: then the diagram is kept, and its page tells the
/// person what is wrong with it, if anything is.
const PATIENCE: Duration = Duration::from_secs(10);

/// The diagrams the window is trying now.
#[derive(Default)]
pub struct DiagramDesk(Mutex<HashMap<String, oneshot::Sender<Option<String>>>>);

#[derive(serde::Serialize, Clone)]
struct Try<'a> {
    id: &'a str,
    source: &'a str,
}

/// Whether the window can draw this. The error is Mermaid's own.
pub async fn check(app: &AppHandle, source: &str) -> Result<(), String> {
    let desk = app.state::<DiagramDesk>();
    let id = uuid::Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();
    if let Ok(mut waiting) = desk.0.lock() {
        waiting.insert(id.clone(), tx);
    }
    let sent = app.emit(CHANNEL, Try { id: &id, source });
    let said = match sent {
        Ok(()) => tokio::time::timeout(PATIENCE, rx).await.ok().and_then(Result::ok).flatten(),
        Err(_) => None,
    };
    if let Ok(mut waiting) = desk.0.lock() {
        waiting.remove(&id);
    }
    said.map_or(Ok(()), Err)
}

/// The window's answer: nothing, or what is wrong.
#[tauri::command]
pub fn diagram_checked(id: String, error: Option<String>, desk: tauri::State<'_, DiagramDesk>) {
    if let Some(tx) = desk.0.lock().ok().and_then(|mut waiting| waiting.remove(&id)) {
        let _ = tx.send(error);
    }
}

/// Only the diagram. Models put a Markdown fence around it, and some write a
/// heading above that.
pub fn bare(content: &str) -> &str {
    let inside = content.split_once("```").and_then(|(_, rest)| {
        // The rest of that line names the language.
        let (_, rest) = rest.split_once('\n')?;
        Some(rest.split_once("```").map_or(rest, |(diagram, _)| diagram))
    });
    let mut text = inside.unwrap_or(content).trim();
    while text.starts_with('#') {
        text = text.split_once('\n').map_or("", |(_, rest)| rest).trim();
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fence_is_taken_off() {
        assert_eq!(bare("```mermaid\nflowchart TD\n  A --> B\n```\n"), "flowchart TD\n  A --> B");
        assert_eq!(bare(" flowchart TD\n  A --> B "), "flowchart TD\n  A --> B");
        assert_eq!(bare("# Pump\n\n```mermaid\nflowchart TD\n  A --> B\n```\nDone."), "flowchart TD\n  A --> B");
        assert_eq!(bare("```mermaid\nmindmap\n  Oil"), "mindmap\n  Oil", "cut off before its end");
        assert_eq!(bare("# Pump\n## Steps\n\nflowchart TD\n  A --> B"), "flowchart TD\n  A --> B");
    }
}
