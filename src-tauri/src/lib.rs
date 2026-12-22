//! Native side of GitViewer.
//!
//! Deliberately thin: all Git logic lives in the TypeScript frontend. Rust only
//! provides process execution (git) and a few filesystem primitives, so the UI
//! can be developed and tested in a plain browser against an equivalent dev server.

mod mac_menu;

use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

#[cfg(unix)]
use std::os::unix::process::CommandExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Serialize)]
pub struct ProcResult {
    code: i32,
    stdout: String,
    stderr: String,
    #[serde(rename = "timedOut")]
    timed_out: bool,
    killed: bool,
}

fn jobs() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static JOBS: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn fail_result(msg: String) -> ProcResult {
    ProcResult { code: -1, stdout: String::new(), stderr: msg, timed_out: false, killed: false }
}

/// Shared process runner. Never returns an error: spawn failures become code -1 + message.
fn run_proc(
    program: String,
    args: Vec<String>,
    cwd: String,
    input: Option<String>,
    env: Vec<(String, String)>,
    timeout_ms: Option<u64>,
    job_id: Option<String>,
) -> ProcResult {
    let mut cmd = Command::new(&program);
    cmd.current_dir(&cwd)
        .args(&args)
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in env {
        cmd.env(k, v);
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    #[cfg(unix)]
    cmd.process_group(0); // a group of its own, to be killed with all its children
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return fail_result(format!("Failed to start {program}: {e}")),
    };
    let kill_flag = Arc::new(AtomicBool::new(false));
    if let Some(id) = &job_id {
        jobs().lock().unwrap().insert(id.clone(), kill_flag.clone());
    }
    if let Some(text) = input {
        if let Some(mut stdin) = child.stdin.take() {
            // Separate thread so a large stdin can't deadlock with a full stdout pipe.
            std::thread::spawn(move || {
                let _ = stdin.write_all(text.as_bytes());
            });
        }
    }
    // Readers append to shared buffers and report EOF on a channel. A grandchild that inherited
    // the pipes (a credential helper, an agent's background service) may keep them open after the
    // process exits, so the result must not wait for EOF forever.
    let (eof_tx, eof_rx) = std::sync::mpsc::channel::<()>();
    let read_pipe = |pipe: Option<Box<dyn Read + Send>>| {
        let buf = Arc::new(Mutex::new(Vec::new()));
        let b = buf.clone();
        let tx = eof_tx.clone();
        std::thread::spawn(move || {
            if let Some(mut p) = pipe {
                let mut chunk = [0u8; 8192];
                loop {
                    match p.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => b.lock().unwrap().extend_from_slice(&chunk[..n]),
                    }
                }
            }
            let _ = tx.send(());
        });
        buf
    };
    let out_h = read_pipe(child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let err_h = read_pipe(child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>));

    let start = Instant::now();
    let mut timed_out = false;
    let mut killed = false;
    let mut code = -1;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                code = status.code().unwrap_or(-1);
                break;
            }
            Ok(None) => {}
            Err(_) => {
                let _ = child.kill();
                break;
            }
        }
        if kill_flag.load(Ordering::SeqCst) {
            killed = true;
        } else if let Some(t) = timeout_ms {
            if start.elapsed() >= Duration::from_millis(t) {
                timed_out = true;
            }
        }
        if killed || timed_out {
            // Kill the whole tree: agents started through .cmd shims run as grandchildren, which
            // would otherwise keep running and keep the output pipes open.
            #[cfg(windows)]
            {
                let _ = Command::new("taskkill")
                    .args(["/T", "/F", "/PID", &child.id().to_string()])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .creation_flags(CREATE_NO_WINDOW)
                    .status();
            }
            #[cfg(unix)]
            {
                let _ = Command::new("/bin/kill")
                    .args(["-KILL", &format!("-{}", child.id())])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
            let _ = child.kill();
            let _ = child.wait();
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    if let Some(id) = &job_id {
        jobs().lock().unwrap().remove(id);
    }
    drop(eof_tx);
    let deadline = Instant::now() + Duration::from_secs(3);
    for _ in 0..2 {
        let left = deadline.saturating_duration_since(Instant::now());
        if eof_rx.recv_timeout(left).is_err() {
            break;
        }
    }
    let stdout = std::mem::take(&mut *out_h.lock().unwrap());
    let stderr = std::mem::take(&mut *err_h.lock().unwrap());
    ProcResult {
        code,
        stdout: String::from_utf8_lossy(&stdout).into_owned(),
        stderr: String::from_utf8_lossy(&stderr).into_owned(),
        timed_out,
        killed,
    }
}

/// Run an arbitrary program. Never fails on a non-zero exit code or a spawn error:
/// the frontend decides what is an error.
#[tauri::command]
async fn proc_run(
    program: String,
    args: Vec<String>,
    cwd: String,
    input: Option<String>,
    env: Option<HashMap<String, String>>,
    timeout_ms: Option<u64>,
    job_id: Option<String>,
) -> Result<ProcResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_proc(program, args, cwd, input, env.unwrap_or_default().into_iter().collect(), timeout_ms, job_id)
    })
    .await
    .map_err(|e| e.to_string())
}

/// Ask a running `proc_run` job to terminate. True if the job was found.
#[tauri::command]
fn proc_kill(job_id: String) -> bool {
    match jobs().lock().unwrap().get(&job_id) {
        Some(flag) => {
            flag.store(true, Ordering::SeqCst);
            true
        }
        None => false,
    }
}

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

/// Run `git` (or another program given by `program`) with the given arguments in `cwd`.
#[tauri::command]
async fn git_run(
    cwd: String,
    args: Vec<String>,
    input: Option<String>,
    env: Option<HashMap<String, String>>,
    program: Option<String>,
) -> Result<ProcResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut envs = vec![
            ("GIT_TERMINAL_PROMPT".to_string(), "0".to_string()),
            ("LANG".to_string(), "C.UTF-8".to_string()),
        ];
        envs.extend(env.unwrap_or_default());
        run_proc(program.unwrap_or_else(|| "git".into()), args, cwd, input, envs, None, None)
    })
    .await
    .map_err(|e| e.to_string())
}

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
async fn read_text_file(path: String) -> Result<FileContent, String> {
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
            git_run,
            proc_run,
            proc_kill,
            sys_env,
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
