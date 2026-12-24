//! Open things outside the app: a link in the browser, a file in its program,
//! a folder with the file marked.
//!
//! This took the place of `tauri-plugin-opener`, which brought three packages
//! that nobody looks after any more, for one feature on Linux (T6.13).

use std::path::Path;

/// Open a file in the program the system uses for it. The caller checks the
/// kind of file first: a script would run, not show.
pub fn file(path: &Path) -> Result<(), String> {
    open::that_detached(path).map_err(|e| format!("Could not open the file: {}", e))
}

/// Open the folder a file is in, with the file marked where the system can.
pub fn folder_of(path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    let done = {
        use std::os::windows::process::CommandExt;
        // Written by hand, because Explorer wants the quotes around the path
        // only. A Windows path cannot hold a quote, so it cannot end early.
        std::process::Command::new("explorer.exe").raw_arg(select_arg(path)).spawn().map(|_| ())
    };
    #[cfg(target_os = "macos")]
    let done = std::process::Command::new("open").arg("-R").arg(path).spawn().map(|_| ());
    #[cfg(not(any(windows, target_os = "macos")))]
    let done = open::that_detached(path.parent().unwrap_or(path));
    done.map_err(|e| format!("Could not open the folder: {}", e))
}

#[cfg(windows)]
fn select_arg(path: &Path) -> String {
    format!("/select,\"{}\"", path.to_string_lossy().replace('/', "\\").replace('"', ""))
}

fn is_web(url: &str) -> bool {
    tauri::Url::parse(url).is_ok_and(|u| matches!(u.scheme(), "http" | "https" | "mailto"))
}

/// A link the person clicked. Only web and mail links: the text of an answer
/// must not be able to start a program.
#[tauri::command]
pub fn open_link(url: String) -> Result<(), String> {
    if !is_web(&url) {
        return Err("Only web and mail links can be opened.".into());
    }
    open::that_detached(&url).map_err(|e| format!("Could not open the link: {}", e))
}

#[tauri::command]
pub fn show_in_folder(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(format!("The file is no longer there: {}", path));
    }
    folder_of(p)
}

/// The license of the app, or the list for the libraries inside it. Both are
/// in the installer.
#[tauri::command]
pub fn open_license(libraries: bool, app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    let name = if libraries { "THIRD-PARTY-LICENSES.txt" } else { "LICENSE.txt" };
    let path = app.path().resource_dir().map_err(|e| e.to_string())?.join("licenses").join(name);
    // Windows writes it as \\?\C:\..., which other programs refuse.
    file(Path::new(path.to_string_lossy().trim_start_matches(r"\\?\")))
}

/// The folder with everything the app keeps, for a backup.
#[tauri::command]
pub fn open_data_folder(app: tauri::AppHandle) -> Result<(), String> {
    folder_of(&crate::data_dir(&app)?.join("anukri.db"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_cannot_start_a_program() {
        for ok in ["https://example.com/a?b=c&d", "http://x.y", "mailto:a@b.c"] {
            assert!(is_web(ok), "{ok}");
        }
        for no in ["file:///C:/Windows/System32/calc.exe", "calc.exe", "ms-settings:", "javascript:alert(1)", "C:\\x.bat", ""] {
            assert!(!is_web(no), "{no}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn explorer_gets_the_path_in_quotes() {
        assert_eq!(select_arg(Path::new("C:/My files/a, b.pdf")), "/select,\"C:\\My files\\a, b.pdf\"");
    }
}
