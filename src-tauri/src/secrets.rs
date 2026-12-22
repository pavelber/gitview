//! Tokens typed by the user are kept in the system's password store: Windows Credential Manager,
//! macOS Keychain. Elsewhere there is none, and the frontend keeps the token until it is closed.

#[cfg(any(windows, target_os = "macos"))]
fn entry(key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("GitViewer", key).map_err(|e| e.to_string())
}

#[cfg(any(windows, target_os = "macos"))]
fn access(key: &str, value: Option<Option<&str>>) -> Result<Option<String>, String> {
    let e = entry(key)?;
    let r = match value {
        None => e.get_password().map(Some),
        Some(Some(v)) => e.set_password(v).map(|_| None),
        Some(None) => e.delete_credential().map(|_| None),
    };
    match r {
        Err(keyring::Error::NoEntry) => Ok(None),
        r => r.map_err(|e| e.to_string()),
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
fn access(_key: &str, value: Option<Option<&str>>) -> Result<Option<String>, String> {
    match value {
        Some(Some(_)) => Err("This system has no supported password store.".into()),
        _ => Ok(None),
    }
}

// Off the main thread: macOS may ask the user for access to the Keychain.
async fn run(key: String, value: Option<Option<String>>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || access(&key, value.as_ref().map(|v| v.as_deref())))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn secret_get(key: String) -> Result<Option<String>, String> {
    run(key, None).await
}

/// Store the value; None deletes it.
#[tauri::command]
pub async fn secret_set(key: String, value: Option<String>) -> Result<(), String> {
    run(key, Some(value)).await.map(|_| ())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn round_trip() {
        let key = format!("test-{}", std::process::id());
        assert_eq!(access(&key, None), Ok(None));
        access(&key, Some(Some("пример"))).unwrap();
        assert_eq!(access(&key, None), Ok(Some("пример".into())));
        access(&key, Some(None)).unwrap();
        assert_eq!(access(&key, None), Ok(None));
        assert_eq!(access(&key, Some(None)), Ok(None));
    }
}
