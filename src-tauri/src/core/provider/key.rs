//! The key that a model server asks for (T9.87).
//!
//! Windows keeps it, in its Credential Manager, for this person only. It is
//! not in Anukri's database, so it is not in a copy of that. A key belongs to
//! one address and never goes to another. The screen can set it or take it
//! away, and can ask whether there is one. It cannot read it.

use super::root;

/// Which address a key is for, as Windows lists it.
fn label(at: &str) -> String {
    format!("Anukri key for {}", at)
}

#[cfg(windows)]
mod store {
    use windows::core::{HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Security::Credentials::{CredDeleteW, CredEnumerateW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC};

    pub fn read(label: &str) -> Option<String> {
        let mut found = std::ptr::null_mut::<CREDENTIALW>();
        unsafe {
            CredReadW(&HSTRING::from(label), CRED_TYPE_GENERIC, None, &mut found).ok()?;
            let bytes = std::slice::from_raw_parts((*found).CredentialBlob, (*found).CredentialBlobSize as usize).to_vec();
            CredFree(found as _);
            String::from_utf8(bytes).ok()
        }
    }

    pub fn write(label: &str, key: &str) -> Result<(), String> {
        let name = HSTRING::from(label);
        let mut bytes = key.as_bytes().to_vec();
        let new = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            // Windows only reads these two.
            TargetName: PWSTR(PCWSTR(name.as_ptr()).0 as *mut _),
            CredentialBlob: bytes.as_mut_ptr(),
            CredentialBlobSize: bytes.len() as u32,
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        unsafe { CredWriteW(&new, 0) }.map_err(|e| format!("Windows could not keep the key: {}", e.message()))
    }

    /// Every label that begins like this.
    pub fn all(start: &str) -> Vec<String> {
        let (mut n, mut found) = (0, std::ptr::null_mut::<*mut CREDENTIALW>());
        unsafe {
            // An error also when there is none.
            if CredEnumerateW(&HSTRING::from(format!("{start}*")), None, &mut n, &mut found).is_err() {
                return vec![];
            }
            let labels = std::slice::from_raw_parts(found, n as usize).iter().filter_map(|c| (**c).TargetName.to_string().ok()).collect();
            CredFree(found as _);
            labels
        }
    }

    pub fn delete(label: &str) -> Result<(), String> {
        unsafe { CredDeleteW(&HSTRING::from(label), CRED_TYPE_GENERIC, None) }.map_err(|e| format!("Windows could not delete the key: {}", e.message()))
    }
}

// ponytail: other systems have no keys. Use the Keychain and the Secret Service
// when Anukri ships for them.
#[cfg(not(windows))]
mod store {
    pub fn read(_: &str) -> Option<String> {
        None
    }
    pub fn write(_: &str, _: &str) -> Result<(), String> {
        Err("Anukri can keep a key only on Windows for now.".into())
    }
    pub fn all(_: &str) -> Vec<String> {
        vec![]
    }
    pub fn delete(_: &str) -> Result<(), String> {
        Ok(())
    }
}

pub fn read(at: &str) -> Option<String> {
    store::read(&label(at))
}

/// Keep a key for an address, or take it away with an empty one.
#[tauri::command]
pub async fn server_key_set(endpoint: String, key: String) -> Result<(), String> {
    let label = label(root(&endpoint));
    match key.trim() {
        "" if store::read(&label).is_none() => Ok(()),
        "" => store::delete(&label),
        // It goes into a header, where only these signs can stand.
        key if key.len() > 2000 || !key.bytes().all(|b| b.is_ascii_graphic()) => Err("This does not look like a key. A key has no spaces and only plain letters, digits and signs.".into()),
        key => store::write(&label, key),
    }
}

/// Take away the key of every address that begins like this.
pub fn forget_all(start: &str) -> Result<(), String> {
    store::all(&label(start)).iter().try_for_each(|l| store::delete(l))
}

#[tauri::command]
pub async fn server_has_key(endpoint: String) -> bool {
    read(root(&endpoint)).is_some()
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_key_is_kept_for_its_own_address_only() {
        let at = format!("http://test-{}.invalid", uuid::Uuid::new_v4());
        server_key_set(format!("{at}/v1/"), " abc-123 ".into()).await.unwrap();
        assert_eq!(read(&at).as_deref(), Some("abc-123"));
        assert!(!server_has_key(format!("{at}:81")).await);
        assert!(server_key_set(at.clone(), "two words".into()).await.is_err());
        server_key_set(at.clone(), "".into()).await.unwrap();
        assert!(!server_has_key(at.clone()).await);
        server_key_set(at.clone(), "".into()).await.unwrap();

        // All of them at once, and the one of another address stays.
        let other = format!("http://other-{}.invalid", uuid::Uuid::new_v4());
        for to in [format!("{at}:1"), format!("{at}:2"), other.clone()] {
            server_key_set(to, "abc".into()).await.unwrap();
        }
        forget_all(&at).unwrap();
        assert!(!server_has_key(format!("{at}:1")).await && !server_has_key(format!("{at}:2")).await);
        assert!(server_has_key(other.clone()).await);
        server_key_set(other, "".into()).await.unwrap();
    }
}
