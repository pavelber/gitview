//! The few file operations the frontend needs.

use serde::Serialize;
use std::path::PathBuf;

#[derive(Serialize)]
pub struct FileContent {
    content: String,
    binary: bool,
    size: u64,
    exists: bool,
    /// false: some bytes are not UTF-8 and were replaced, so `content` must not be written back
    utf8: bool,
}

const MAX_TEXT: u64 = 20 * 1024 * 1024;

#[tauri::command]
pub async fn read_text_file(path: String) -> Result<FileContent, String> {
    let p = PathBuf::from(&path);
    let meta = match std::fs::metadata(&p) {
        Ok(m) => m,
        Err(_) => return Ok(FileContent { content: String::new(), binary: false, size: 0, exists: false, utf8: true }),
    };
    if meta.len() > MAX_TEXT {
        return Ok(FileContent { content: String::new(), binary: true, size: meta.len(), exists: true, utf8: true });
    }
    let bytes = std::fs::read(&p).map_err(|e| e.to_string())?;
    let binary = bytes.iter().take(8000).any(|b| *b == 0);
    let (content, utf8) = if binary {
        (String::new(), true)
    } else {
        match String::from_utf8(bytes) {
            Ok(s) => (s, true),
            Err(e) => (String::from_utf8_lossy(e.as_bytes()).into_owned(), false),
        }
    };
    Ok(FileContent { content, binary, size: meta.len(), exists: true, utf8 })
}

#[tauri::command]
pub async fn write_text_file(path: String, content: String) -> Result<(), String> {
    if let Some(parent) = PathBuf::from(&path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, content).map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct DirEntry {
    name: String,
    #[serde(rename = "isDir")]
    is_dir: bool,
}

#[tauri::command]
pub async fn list_dir(path: String) -> Result<Vec<DirEntry>, String> {
    let mut v = Vec::new();
    for e in std::fs::read_dir(&path).map_err(|e| e.to_string())? {
        let e = e.map_err(|e| e.to_string())?;
        let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
        v.push(DirEntry { name: e.file_name().to_string_lossy().into_owned(), is_dir });
    }
    Ok(v)
}

#[tauri::command]
pub async fn remove_path(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if p.is_dir() {
        std::fs::remove_dir_all(&p).map_err(|e| e.to_string())
    } else if p.exists() {
        std::fs::remove_file(&p).map_err(|e| e.to_string())
    } else {
        Ok(())
    }
}

/// Write content to a fresh temp file and return its path (used for rebase todo lists etc.).
#[tauri::command]
pub async fn write_temp_file(content: String) -> Result<String, String> {
    let name = format!(
        "gitviewer-{}-{}.tmp",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let p = std::env::temp_dir().join(name);
    std::fs::write(&p, content).map_err(|e| e.to_string())?;
    Ok(p.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The same cases run against the dev bridge in tests/bridge.test.mjs.
    #[test]
    fn shared_cases() {
        let all: serde_json::Value = serde_json::from_str(include_str!("../../tests/native-cases.json")).unwrap();
        let dir = std::env::temp_dir().join(format!("gitviewer-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for c in all["read"].as_array().unwrap() {
            let name = c["name"].as_str().unwrap();
            let p = dir.join("f");
            let bytes: Vec<u8> = c["bytes"].as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as u8).collect();
            std::fs::write(&p, bytes.repeat(c["repeat"].as_u64().unwrap_or(1) as usize)).unwrap();
            let f = tauri::async_runtime::block_on(read_text_file(p.to_string_lossy().into_owned())).unwrap();
            assert_eq!(serde_json::to_value(&f).unwrap(), c["result"], "{name}");
        }
        let gone = tauri::async_runtime::block_on(read_text_file(dir.join("gone").to_string_lossy().into_owned())).unwrap();
        assert_eq!(serde_json::to_value(&gone).unwrap(), all["missing"]);
        assert!(tauri::async_runtime::block_on(read_text_file(dir.to_string_lossy().into_owned())).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
