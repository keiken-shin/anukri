//! The object store: the raw bytes behind an attachment or a document.
//!
//! Every function here takes an id from the web view, and an id from the web
//! view is untrusted input. `Path::join` happily accepts `../../..`, so an
//! unchecked join would let a caller read or delete any file the app can
//! reach. `object_path` is the only way these commands build a path.

use base64::{engine::general_purpose, Engine as _};
use std::fs;
use std::path::PathBuf;
use tauri::AppHandle;
use uuid::Uuid;

pub(crate) fn get_objects_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let app_dir = crate::data_dir(app)?;
    let objects_dir = app_dir.join("objects");
    if !objects_dir.exists() {
        fs::create_dir_all(&objects_dir).map_err(|e| e.to_string())?;
    }
    Ok(objects_dir)
}

/// Turn an object id into a path inside the object store, or refuse.
///
/// Every id this app writes comes from `Uuid::new_v4`, so requiring a UUID
/// costs nothing and leaves no room to argue about what a safe id looks like:
/// no separators, no `..`, no drive letters, no NTFS stream names. A check
/// that merely strips directories has to be read carefully to be believed;
/// this one does not.
pub(crate) fn object_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    Ok(get_objects_dir(app)?.join(safe_id(id)?))
}

/// The guard on its own, so the test below checks the rule itself and not a
/// copy of it. A Tauri app handle is not needed to decide this.
pub(crate) fn safe_id(id: &str) -> Result<&str, String> {
    let id = id.trim();
    if Uuid::parse_str(id).is_err() {
        return Err("That is not a stored file.".into());
    }
    Ok(id)
}

#[tauri::command]
pub async fn store_object(data: Vec<u8>, app: AppHandle) -> Result<String, String> {
    let objects_dir = get_objects_dir(&app)?;
    let id = Uuid::new_v4().to_string();
    fs::write(objects_dir.join(&id), data).map_err(|e| e.to_string())?;
    Ok(id)
}

#[tauri::command]
pub async fn read_object_base64(id: String, app: AppHandle) -> Result<String, String> {
    let data = fs::read(object_path(&app, &id)?).map_err(|e| e.to_string())?;
    Ok(general_purpose::STANDARD.encode(data))
}

/// The bytes as they are. For a recording, which is too large to go through
/// text and back.
#[tauri::command]
pub async fn read_object_bytes(id: String, app: AppHandle) -> Result<tauri::ipc::Response, String> {
    fs::read(object_path(&app, &id)?).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn read_object_text(id: String, app: AppHandle) -> Result<String, String> {
    fs::read_to_string(object_path(&app, &id)?).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_object(id: String, app: AppHandle) -> Result<(), String> {
    let file_path = object_path(&app, &id)?;
    if file_path.exists() {
        fs::remove_file(file_path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::safe_id;
    use uuid::Uuid;

    fn accepted(id: &str) -> bool {
        safe_id(id).is_ok()
    }

    #[test]
    fn accepts_a_real_object_id() {
        assert!(accepted(&Uuid::new_v4().to_string()));
    }

    #[test]
    fn refuses_every_way_out_of_the_store() {
        for bad in [
            "../../../../Windows/System32/drivers/etc/hosts",
            "..",
            ".",
            "",
            "   ",
            "sub/dir",
            "sub\\dir",
            "/etc/passwd",
            "C:/Windows/win.ini",
            "C:win.ini",
            "notes.txt",
            // An NTFS alternate data stream hung off a real-looking id.
            "6f1c8a62-0b5e-4f0e-9a9d-6f7b0b2f1a33:hidden",
        ] {
            assert!(!accepted(bad), "should have refused: {:?}", bad);
        }
    }
}
