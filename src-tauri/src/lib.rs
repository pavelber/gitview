//! Native side of GitViewer.
//!
//! Deliberately thin: all Git logic lives in the TypeScript frontend. Rust only
//! provides process execution (git) and a few filesystem primitives, so the UI
//! can be developed and tested in a plain browser against an equivalent dev server.

use serde::Serialize;
use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Serialize)]
pub struct ProcResult {
    code: i32,
    stdout: String,
    stderr: String,
}

/// Run `git` with the given arguments in `cwd`. Never fails on a non-zero exit code:
/// the frontend decides what is an error.
#[tauri::command]
async fn git_run(
    cwd: String,
    args: Vec<String>,
    input: Option<String>,
    env: Option<HashMap<String, String>>,
) -> Result<ProcResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = Command::new("git");
        cmd.current_dir(&cwd)
            .args(&args)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("LANG", "C.UTF-8")
            .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(env) = env {
            for (k, v) in env {
                cmd.env(k, v);
            }
        }
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        let mut child = cmd.spawn().map_err(|e| format!("Failed to start git: {e}"))?;
        if let Some(text) = input {
            if let Some(mut stdin) = child.stdin.take() {
                // Write on a separate thread so a large stdin can't deadlock with a full stdout pipe.
                std::thread::spawn(move || {
                    let _ = stdin.write_all(text.as_bytes());
                });
            }
        }
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        Ok(ProcResult {
            code: out.status.code().unwrap_or(-1),
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct FileContent {
    content: String,
    binary: bool,
    size: u64,
    exists: bool,
}

const MAX_TEXT: u64 = 20 * 1024 * 1024;

#[tauri::command]
async fn read_text_file(path: String) -> Result<FileContent, String> {
    let p = PathBuf::from(&path);
    let meta = match std::fs::metadata(&p) {
        Ok(m) => m,
        Err(_) => return Ok(FileContent { content: String::new(), binary: false, size: 0, exists: false }),
    };
    if meta.len() > MAX_TEXT {
        return Ok(FileContent { content: String::new(), binary: true, size: meta.len(), exists: true });
    }
    let bytes = std::fs::read(&p).map_err(|e| e.to_string())?;
    let binary = bytes.iter().take(8000).any(|b| *b == 0);
    Ok(FileContent {
        content: if binary { String::new() } else { String::from_utf8_lossy(&bytes).into_owned() },
        binary,
        size: meta.len(),
        exists: true,
    })
}

#[tauri::command]
async fn write_text_file(path: String, content: String) -> Result<(), String> {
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
async fn list_dir(path: String) -> Result<Vec<DirEntry>, String> {
    let mut v = Vec::new();
    for e in std::fs::read_dir(&path).map_err(|e| e.to_string())? {
        let e = e.map_err(|e| e.to_string())?;
        let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
        v.push(DirEntry { name: e.file_name().to_string_lossy().into_owned(), is_dir });
    }
    Ok(v)
}

#[tauri::command]
async fn remove_path(path: String) -> Result<(), String> {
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
async fn write_temp_file(content: String) -> Result<String, String> {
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

/// Repository path passed on the command line, if any (`gitviewer C:\path\to\repo`).
#[tauri::command]
fn startup_path() -> Option<String> {
    std::env::args().nth(1).filter(|a| !a.starts_with('-'))
}

// ------------------------------------------------------------------ multiple project windows
//
// Like JetBrains IDEs: one process, one window per project. Each window registers the
// repository it shows; opening a project that is already open focuses its window.

#[derive(Default)]
struct OpenProjects(Mutex<HashMap<String, String>>); // window label -> normalized repo path

static WINDOW_SEQ: AtomicUsize = AtomicUsize::new(1);

fn normalize(path: &str) -> String {
    path.replace('\\', "/").trim_end_matches('/').to_lowercase()
}

fn encode_query(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' | b':' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn focus(w: &WebviewWindow) {
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_focus();
}

/// Focus the window that shows `path`, if any.
fn focus_existing(app: &AppHandle, path: &str) -> bool {
    let key = normalize(path);
    let existing = {
        let map = app.state::<OpenProjects>();
        let map = map.0.lock().unwrap();
        map.iter().find(|(_, p)| **p == key).map(|(l, _)| l.clone())
    };
    if let Some(w) = existing.and_then(|label| app.get_webview_window(&label)) {
        focus(&w);
        return true;
    }
    false
}

/// Focus the window showing `path`, or open a new window for it.
/// Returns "focused" or "opened".
fn open_project_window_impl(app: &AppHandle, path: &str) -> Result<String, String> {
    if focus_existing(app, path) {
        return Ok("focused".into());
    }
    let label = format!("project-{}", WINDOW_SEQ.fetch_add(1, Ordering::SeqCst));
    let url = WebviewUrl::App(format!("index.html?repo={}", encode_query(path)).into());
    let w = WebviewWindowBuilder::new(app, &label, url)
        .title("GitViewer")
        .inner_size(1400.0, 900.0)
        .min_inner_size(800.0, 500.0)
        .build()
        .map_err(|e| e.to_string())?;
    focus(&w);
    Ok("opened".into())
}

#[tauri::command]
fn focus_project_window(app: AppHandle, path: String) -> bool {
    focus_existing(&app, &path)
}

#[tauri::command]
fn open_project_window(app: AppHandle, path: String) -> Result<String, String> {
    open_project_window_impl(&app, &path)
}

/// Called by a window after it has opened a repository (or with None when it shows none).
#[tauri::command]
fn register_window_repo(window: WebviewWindow, state: State<OpenProjects>, path: Option<String>) {
    let mut map = state.0.lock().unwrap();
    match path {
        Some(p) => map.insert(window.label().to_string(), normalize(&p)),
        None => map.remove(window.label()),
    };
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Second launch (`gitviewer C:\repo`) opens a window in the running instance instead.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            match argv.get(1).filter(|a| !a.starts_with('-')) {
                Some(p) => {
                    let path = std::path::Path::new(&cwd).join(p);
                    let _ = open_project_window_impl(app, &path.to_string_lossy());
                }
                None => {
                    if let Some(w) = app.webview_windows().values().next() {
                        focus(w);
                    }
                }
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(OpenProjects::default())
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                let state = window.state::<OpenProjects>();
                state.0.lock().unwrap().remove(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            git_run,
            read_text_file,
            write_text_file,
            list_dir,
            remove_path,
            write_temp_file,
            startup_path,
            open_project_window,
            focus_project_window,
            register_window_repo
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
