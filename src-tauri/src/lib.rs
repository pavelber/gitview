//! Native side of GitViewer.
//!
//! Deliberately thin: all Git logic lives in the TypeScript frontend. Rust only
//! provides process execution (git) and a few filesystem primitives, so the UI
//! can be developed and tested in a plain browser against an equivalent dev server.

mod files;
mod mac_menu;
mod proc;
mod secrets;

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

/// Values of the requested environment variables (None when unset).
#[tauri::command]
fn sys_env(names: Vec<String>) -> HashMap<String, Option<String>> {
    names
        .into_iter()
        .map(|n| {
            let v = std::env::var(&n).ok();
            (n, v)
        })
        .collect()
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
    let mut b = WebviewWindowBuilder::new(app, &label, url)
        .title("GitViewer")
        .inner_size(1400.0, 900.0)
        .min_inner_size(800.0, 500.0);
    if cfg!(target_os = "macos") {
        b = b.theme(Some(tauri::Theme::Dark)); // as the first window in tauri.macos.conf.json
    }
    let w = b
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

/// macOS/Linux apps started from the Dock or Finder get a minimal PATH (/usr/bin:/bin:...), not the
/// one the user's shell sets up, so git from Homebrew or agents in ~/.local/bin would not be found
/// and scripts with `#!/usr/bin/env node` would fail. Take PATH from the user's login shell once,
/// at startup, and add the usual install folders.
#[cfg(not(windows))]
fn adopt_login_shell_path() {
    use std::io::Read;
    use std::process::{Command, Stdio};
    use std::time::Duration;
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut from_shell = String::new();
    if let Ok(mut child) = Command::new(&shell)
        .args(["-ilc", "printf '__GV_PATH__%s__GV_PATH__' \"$PATH\""])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    {
        // Read in a thread: the shell's profile may start something that keeps the pipe open
        // forever. The answer is complete once the closing marker has arrived.
        let (tx, rx) = std::sync::mpsc::channel::<String>();
        if let Some(mut pipe) = child.stdout.take() {
            std::thread::spawn(move || {
                let mut out = Vec::new();
                let mut chunk = [0u8; 4096];
                while let Ok(n) = pipe.read(&mut chunk) {
                    if n == 0 {
                        break;
                    }
                    out.extend_from_slice(&chunk[..n]);
                    if let Some(path) = String::from_utf8_lossy(&out).split("__GV_PATH__").nth(1).filter(|_| {
                        String::from_utf8_lossy(&out).matches("__GV_PATH__").count() >= 2
                    }) {
                        let _ = tx.send(path.to_string());
                        break;
                    }
                }
            });
        }
        from_shell = rx.recv_timeout(Duration::from_secs(5)).unwrap_or_default();
        let _ = child.kill();
        let _ = child.wait();
    }
    let home = std::env::var("HOME").unwrap_or_default();
    let mut dirs: Vec<String> = Vec::new();
    for d in from_shell
        .split(':')
        .chain(std::env::var("PATH").unwrap_or_default().split(':').collect::<Vec<_>>())
        .map(String::from)
        .chain(
            [
                "/opt/homebrew/bin",
                "/usr/local/bin",
                "/usr/bin",
                "/bin",
                "/usr/sbin",
                "/sbin",
            ]
            .iter()
            .map(|s| s.to_string()),
        )
        .chain([format!("{home}/.local/bin"), format!("{home}/.grok/bin")])
    {
        if !d.is_empty() && !dirs.contains(&d) {
            dirs.push(d);
        }
    }
    // SAFETY: called first thing in run(), before Tauri or any other thread starts.
    unsafe { std::env::set_var("PATH", dirs.join(":")) };
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(not(windows))]
    adopt_login_shell_path();
    let mut builder = tauri::Builder::default();
    if cfg!(target_os = "macos") {
        builder = builder.menu(mac_menu::build).on_menu_event(mac_menu::on_event);
    }
    builder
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
            proc::git_run,
            proc::proc_run,
            proc::proc_kill,
            files::read_text_file,
            files::write_text_file,
            files::list_dir,
            files::remove_path,
            files::write_temp_file,
            secrets::secret_get,
            secrets::secret_set,
            sys_env,
            startup_path,
            open_project_window,
            focus_project_window,
            register_window_repo
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
