// Bridge to the native side. In the Tauri app this calls Rust commands (src-tauri/src);
// when running in a plain browser via `npm run dev` it calls the dev bridge (dev/bridge.ts).

export interface ProcResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunResult extends ProcResult {
  timedOut: boolean;
  killed: boolean;
}

export interface RunOptions {
  cwd: string;
  input?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  /** lets procKill() stop the process */
  jobId?: string;
}

/** Program used for git: "git" (from PATH) until system/git.ts resolves an absolute path. */
let gitProgram = "git";
export const setGitProgram = (p: string) => (gitProgram = p);
export const getGitProgram = () => gitProgram;

export interface FileContent {
  content: string;
  binary: boolean;
  size: number;
  exists: boolean;
  /** false: some bytes are not UTF-8 and were replaced in `content`, so it must not be written back */
  utf8: boolean;
}

export const isTauri = typeof (window as any).__TAURI_INTERNALS__ !== "undefined";

async function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (isTauri) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<T>(cmd, args);
  }
  const res = await fetch("/__gv", {
    method: "POST",
    headers: { "content-type": "application/json", "x-gv-dev": "1" },
    body: JSON.stringify({ cmd, args }),
  });
  const json = await res.json();
  if (!json.ok) throw new Error(json.error);
  return json.result as T;
}

export const backend = {
  gitRun: (cwd: string, args: string[], o: Omit<RunOptions, "cwd"> = {}) =>
    call<RunResult>("git_run", { cwd, args, input: o.input ?? null, env: o.env ?? null, program: gitProgram, timeoutMs: o.timeoutMs ?? null, jobId: o.jobId ?? null }),
  /** Run any program (absolute path or bare name). Never throws for a failed start: code -1. */
  procRun: (program: string, args: string[], o: RunOptions) =>
    call<RunResult>("proc_run", { program, args, cwd: o.cwd, input: o.input ?? null, env: o.env ?? null, timeoutMs: o.timeoutMs ?? null, jobId: o.jobId ?? null }),
  procKill: (jobId: string) => call<boolean>("proc_kill", { jobId }),
  sysEnv: (names: string[]) => call<Record<string, string | null>>("sys_env", { names }),
  readTextFile: (path: string) => call<FileContent>("read_text_file", { path }),
  writeTextFile: (path: string, content: string) => call<void>("write_text_file", { path, content }),
  listDir: (path: string) => call<{ name: string; isDir: boolean }[]>("list_dir", { path }),
  removePath: (path: string) => call<void>("remove_path", { path }),
  writeTempFile: (content: string) => call<string>("write_temp_file", { content }),
  /** The system's password store (Windows Credential Manager, macOS Keychain). null deletes. */
  secretGet: (key: string) => call<string | null>("secret_get", { key }),
  secretSet: (key: string, value: string | null) => call<void>("secret_set", { key, value }),
  startupPath: () => call<string | null>("startup_path"),
  /** Focus the window that shows `path`, or open a new window for it. */
  async openProjectWindow(path: string): Promise<"opened" | "focused"> {
    if (isTauri) return call<"opened" | "focused">("open_project_window", { path });
    window.open("/?repo=" + encodeURIComponent(path), "_blank");
    return "opened";
  },
  /** Focus the window that already shows `path`; false if no window shows it. */
  async focusProjectWindow(path: string): Promise<boolean> {
    return isTauri ? call<boolean>("focus_project_window", { path }) : false;
  },
  /** Tell the native side which repository this window shows (null = none). */
  async registerWindowRepo(path: string | null) {
    if (isTauri) await call<void>("register_window_repo", { path });
  },
  /** Open a web link in the system browser. */
  async openUrl(url: string) {
    if (!/^https?:\/\//i.test(url)) return;
    if (isTauri) {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
    } else window.open(url, "_blank", "noopener");
  },
  async setWindowTitle(title: string) {
    document.title = title;
    if (isTauri) {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().setTitle(title);
    }
  },
  async pickFolder(title: string): Promise<string | null> {
    if (isTauri) {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const r = await open({ directory: true, multiple: false, title });
      return typeof r === "string" ? r : null;
    }
    return window.prompt(title + " (path)") || null;
  },
};
