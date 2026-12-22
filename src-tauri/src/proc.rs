//! Running programs: git and the coding agents.

use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

#[cfg(unix)]
use std::os::unix::process::CommandExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Holds a program and everything it starts, so that all of it can be ended. `taskkill /T` follows
/// parent ids and misses what git's shell starts (hooks, aliases): that shell's processes lose
/// their parent. Closing the job without `kill` leaves background helpers alone.
#[cfg(windows)]
struct Job(windows_sys::Win32::Foundation::HANDLE);

#[cfg(windows)]
impl Job {
    fn new(child: &std::process::Child) -> Option<Job> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::JobObjects::{AssignProcessToJobObject, CreateJobObjectW};
        // SAFETY: plain Win32 calls; the child's handle is valid while `child` is borrowed.
        unsafe {
            let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if h.is_null() {
                return None;
            }
            let job = Job(h);
            (AssignProcessToJobObject(h, child.as_raw_handle() as _) != 0).then_some(job)
        }
    }
    fn kill(&self) {
        // SAFETY: the handle is open until drop.
        unsafe { windows_sys::Win32::System::JobObjects::TerminateJobObject(self.0, 1) };
    }
}

#[cfg(windows)]
impl Drop for Job {
    fn drop(&mut self) {
        // SAFETY: closed once, here.
        unsafe { windows_sys::Win32::Foundation::CloseHandle(self.0) };
    }
}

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
    #[cfg(windows)]
    let tree = Job::new(&child);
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
            if let Some(t) = &tree {
                t.kill();
            } else {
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
pub async fn proc_run(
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
pub fn proc_kill(job_id: String) -> bool {
    match jobs().lock().unwrap().get(&job_id) {
        Some(flag) => {
            flag.store(true, Ordering::SeqCst);
            true
        }
        None => false,
    }
}

/// Run `git` (or another program given by `program`) with the given arguments in `cwd`.
#[tauri::command]
pub async fn git_run(
    cwd: String,
    args: Vec<String>,
    input: Option<String>,
    env: Option<HashMap<String, String>>,
    program: Option<String>,
    timeout_ms: Option<u64>,
    job_id: Option<String>,
) -> Result<ProcResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut envs = vec![
            ("GIT_TERMINAL_PROMPT".to_string(), "0".to_string()),
            ("LANG".to_string(), "C.UTF-8".to_string()),
        ];
        envs.extend(env.unwrap_or_default());
        run_proc(program.unwrap_or_else(|| "git".into()), args, cwd, input, envs, timeout_ms, job_id)
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The same cases run against the dev bridge in tests/bridge.test.mjs.
    #[test]
    fn shared_cases() {
        let all: serde_json::Value = serde_json::from_str(include_str!("../../tests/native-cases.json")).unwrap();
        for c in all["git"].as_array().unwrap() {
            let args = c["args"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect();
            let input = c["input"].as_str().map(String::from);
            let cwd = std::env::temp_dir().to_string_lossy().into_owned();
            let r = tauri::async_runtime::block_on(git_run(cwd, args, input, None, c["program"].as_str().map(String::from), None, None)).unwrap();
            let name = c["name"].as_str().unwrap();
            assert_eq!(r.code as i64, c["code"].as_i64().unwrap(), "{name}: {}", r.stderr);
            if let Some(out) = c["stdout"].as_str() {
                assert_eq!(r.stdout, out, "{name}");
            }
            if let Some(err) = c["stderrStart"].as_str() {
                assert!(r.stderr.starts_with(err), "{name}: {}", r.stderr);
            }
        }
    }

    // git runs an alias in a shell, which starts sleep: a tree of three processes on every system.
    fn sleeper(timeout: Option<u64>, job: Option<&str>) -> ProcResult {
        let args = vec!["-c".into(), "alias.nap=!sleep 30; echo woke".into(), "nap".into()];
        run_proc("git".into(), args, std::env::temp_dir().to_string_lossy().into_owned(), None, vec![], timeout, job.map(String::from))
    }

    #[test]
    fn timeout_kills_the_tree() {
        let t = Instant::now();
        let r = sleeper(Some(700), None);
        assert!(r.timed_out && !r.killed && r.code != 0);
        // the pipes close at once only if the grandchildren are gone as well
        assert!(t.elapsed() < Duration::from_millis(3500), "{:?}", t.elapsed());
    }

    #[test]
    fn cancel_kills_the_tree() {
        let h = std::thread::spawn(|| sleeper(None, Some("job-1")));
        std::thread::sleep(Duration::from_millis(700));
        let t = Instant::now();
        assert!(proc_kill("job-1".into()));
        let r = h.join().unwrap();
        assert!(r.killed && !r.timed_out);
        assert!(t.elapsed() < Duration::from_millis(2900), "{:?}", t.elapsed());
        assert!(!proc_kill("job-1".into()));
    }
}
