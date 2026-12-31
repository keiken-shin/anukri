//! The windows of the app: the main one, and one that holds only the tabs of
//! the page (T11.49). The page in it sees its label and draws just the tabs.

use crate::core::ledger;
use crate::db::Database;
use serde::{Deserialize, Serialize};
use tauri::utils::config::WindowConfig;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const MAIN: &str = "main";
const TABS: &str = "tabs";
/// The setting that holds where the window of the tabs was.
const TABS_AT: &str = "tabs_window";

/// Where a window is, in the pixels of the screen.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
struct Spot {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

/// A window in its own color from the first moment. Else it is white until
/// the page is drawn, and a dark app begins with a flash. It is not shown yet.
fn make(app: &AppHandle, config: &WindowConfig) -> tauri::Result<WebviewWindow> {
    let window = WebviewWindowBuilder::from_config(app, config)?
        // For Paste in our own right-click menu. A page that a model wrote is in a
        // frame of its own, and the web view does not give it the clipboard.
        .enable_clipboard_access()
        .visible(false)
        .build()?;
    #[cfg(windows)]
    window.with_webview(|w| {
        // The web view's own menu has "Reload" and "Print". `RightClick.tsx` has ours.
        let off = || unsafe { w.controller().CoreWebView2()?.Settings()?.SetAreDefaultContextMenusEnabled(false) };
        if let Err(e) = off() {
            eprintln!("[start] the right-click menu of the web view stays on: {e}");
        }
    })?;
    let dark = match ledger::setting(&app.state::<Database>(), "theme").as_deref() {
        Some("dark") => true,
        Some("light") => false,
        _ => window.theme()? == tauri::Theme::Dark,
    };
    // `--background` in index.css.
    let desk = if dark { tauri::window::Color(10, 12, 17, 255) } else { tauri::window::Color(237, 236, 232, 255) };
    window.set_background_color(Some(desk))?;
    Ok(window)
}

pub fn open_main(app: &AppHandle) -> tauri::Result<()> {
    make(app, &app.config().app.windows[0])?.show()
}

/// Is enough of the title bar on one of the screens to take hold of it?
/// A screen can be gone since the last time.
fn reachable(spot: &Spot, screens: &[(PhysicalPosition<i32>, PhysicalSize<u32>)]) -> bool {
    let (x, y) = (spot.x + spot.width as i32 / 2, spot.y + 20);
    screens.iter().any(|(at, size)| x >= at.x && y >= at.y && x < at.x + size.width as i32 && y < at.y + size.height as i32)
}

/// Put the tabs in a window of their own, where that window was the last time.
/// `async`: on Windows a window that is made in a plain command hangs the app.
#[tauri::command]
pub async fn open_tabs_window(app: AppHandle) -> Result<(), String> {
    if app.get_webview_window(TABS).is_some() {
        return focus_tabs_window(app).await;
    }
    let mut config = app.config().app.windows[0].clone();
    config.label = TABS.into();
    config.title = "Anukri tabs".into();
    (config.width, config.height) = (820.0, 800.0);
    (config.min_width, config.min_height) = (Some(420.0), Some(360.0));
    let open = || -> tauri::Result<()> {
        let window = make(&app, &config)?;
        let screens: Vec<_> = window.available_monitors()?.iter().map(|m| (*m.position(), *m.size())).collect();
        let last = ledger::setting(&app.state::<Database>(), TABS_AT).and_then(|s| serde_json::from_str::<Spot>(&s).ok());
        if let Some(spot) = last.filter(|s| reachable(s, &screens)) {
            window.set_position(PhysicalPosition::new(spot.x, spot.y))?;
            window.set_size(PhysicalSize::new(spot.width, spot.height))?;
            if spot.maximized {
                window.maximize()?;
            }
        } else if let Some(screen) = app.get_webview_window(MAIN).map(|m| m.current_monitor()).transpose()?.flatten() {
            // At the right edge, so most of the chat stays in view.
            let size = window.outer_size()?;
            let gap = (24.0 * screen.scale_factor()) as i32;
            let x = screen.position().x + screen.size().width as i32 - size.width as i32 - gap;
            let y = screen.position().y + ((screen.size().height as i32 - size.height as i32) / 2).max(0);
            window.set_position(PhysicalPosition::new(x.max(screen.position().x), y))?;
        }
        window.show()?;
        window.set_focus()
    };
    open().map_err(|e| e.to_string())
}

/// Bring it in front of the other windows: something new was opened in it.
#[tauri::command]
pub async fn focus_tabs_window(app: AppHandle) -> Result<(), String> {
    let Some(window) = app.get_webview_window(TABS) else { return Ok(()) };
    if window.is_minimized().unwrap_or(false) {
        window.unminimize().map_err(|e| e.to_string())?;
    }
    window.set_focus().map_err(|e| e.to_string())
}

/// The same for the main window: the page in the other one asked for something there.
#[tauri::command]
pub async fn focus_main_window(app: AppHandle) -> Result<(), String> {
    let Some(window) = app.get_webview_window(MAIN) else { return Ok(()) };
    if window.is_minimized().unwrap_or(false) {
        window.unminimize().map_err(|e| e.to_string())?;
    }
    window.set_focus().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn close_tabs_window(app: AppHandle) -> Result<(), String> {
    app.get_webview_window(TABS).map_or(Ok(()), |w| w.close()).map_err(|e| e.to_string())
}

fn remember(app: &AppHandle) -> Result<(), String> {
    let Some(window) = app.get_webview_window(TABS) else { return Ok(()) };
    // Minimized, it says that it is far off every screen.
    if window.is_minimized().map_err(|e| e.to_string())? {
        return Ok(());
    }
    let at = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let maximized = window.is_maximized().unwrap_or(false);
    let spot = Spot { x: at.x, y: at.y, width: size.width, height: size.height, maximized };
    let db = app.state::<Database>();
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        rusqlite::params![TABS_AT, serde_json::to_string(&spot).map_err(|e| e.to_string())?, crate::core::now_rfc3339()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// The tabs live as long as the main window, and the main window must know when they go.
pub fn on_event(app: &AppHandle, label: &str, event: &WindowEvent) {
    match (label, event) {
        (TABS, WindowEvent::CloseRequested { .. }) => {
            if let Err(e) = remember(app) {
                eprintln!("[window] the place of the tabs was not kept: {e}");
            }
        }
        (TABS, WindowEvent::Destroyed) => {
            let _ = app.emit_to(MAIN, "tabs-window-gone", ());
        }
        (MAIN, WindowEvent::Destroyed) => {
            if let Some(tabs) = app.get_webview_window(TABS) {
                let _ = remember(app);
                let _ = tabs.destroy();
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_does_not_open_on_a_screen_that_is_gone() {
        let first = (PhysicalPosition::new(0, 0), PhysicalSize::new(1920, 1080));
        let second = (PhysicalPosition::new(-1920, 0), PhysicalSize::new(1920, 1080));
        let spot = Spot { x: -1500, y: 100, width: 800, height: 700, maximized: false };
        assert!(reachable(&spot, &[first, second]));
        assert!(!reachable(&spot, &[first]));
        // Its title bar is above the screen: nobody could move it.
        assert!(!reachable(&Spot { x: 10, y: -400, ..spot }, &[first]));
    }

    #[test]
    fn the_place_is_read_back_as_it_was_written() {
        let spot = Spot { x: -5, y: 7, width: 820, height: 800, maximized: true };
        assert_eq!(serde_json::from_str::<Spot>(&serde_json::to_string(&spot).unwrap()).unwrap(), spot);
    }
}
