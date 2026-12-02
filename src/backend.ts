// Bridge to the native side. In the Tauri app this calls Rust commands (src-tauri/src/lib.rs);
// when running in a plain browser via `npm run dev` it calls the Vite dev bridge (vite.config.ts).

export interface ProcResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface FileContent {
  content: string;
  binary: boolean;
  size: number;
  exists: boolean;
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
  gitRun: (cwd: string, args: string[], input?: string, env?: Record<string, string>) =>
    call<ProcResult>("git_run", { cwd, args, input: input ?? null, env: env ?? null }),
  readTextFile: (path: string) => call<FileContent>("read_text_file", { path }),
  writeTextFile: (path: string, content: string) => call<void>("write_text_file", { path, content }),
  listDir: (path: string) => call<{ name: string; isDir: boolean }[]>("list_dir", { path }),
  removePath: (path: string) => call<void>("remove_path", { path }),
  writeTempFile: (content: string) => call<string>("write_temp_file", { content }),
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
