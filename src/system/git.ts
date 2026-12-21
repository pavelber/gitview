// The git installed on this machine. GitViewer drives the git CLI, so it needs one: on PATH or in a
// standard install folder (then it is used directly, nothing to configure). Without git the app
// shows GitMissing (src/system/GitMissing.tsx) with install instructions.
import { backend, setGitProgram } from "../backend";
import { findProgram, sysEnv, clearProgramCache, tempDir, join, homeDir, type ExtraDir } from "./programs";

export type GitCheck =
  | { ok: true; path: string; where: string; version: string }
  | { ok: false; tried: string[]; error?: string };

const extraDirs = async (): Promise<ExtraDir[]> => {
  const e = await sysEnv();
  return [
    { dir: join(e.ProgramFiles || "C:\\Program Files", "Git", "cmd"), where: "Git for Windows", os: "win" },
    { dir: join(e["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Git", "cmd"), where: "Git for Windows (x86)", os: "win" },
    { dir: join(e.LOCALAPPDATA, "Programs", "Git", "cmd"), where: "Git for Windows (per-user)", os: "win" },
    { dir: join(e.USERPROFILE, "scoop", "apps", "git", "current", "cmd"), where: "Scoop", os: "win" },
    { dir: join(e.LOCALAPPDATA, "GitHubDesktop", "app-*", "resources", "app", "git", "cmd"), where: "GitHub Desktop", os: "win" },
    // macOS: Homebrew first (Apple's /usr/bin/git is a stub until the Command Line Tools are installed).
    { dir: "/opt/homebrew/bin", where: "Homebrew", os: "mac" },
    { dir: "/usr/local/bin", where: "/usr/local/bin", os: "unix" },
    { dir: "/usr/bin", where: "/usr/bin", os: "unix" },
    { dir: join(homeDir(e), ".local", "bin"), where: "user bin", os: "unix" },
  ];
};

let current: GitCheck | null = null;
export const gitStatus = () => current;

/** Find a working git and make backend.gitRun use it. */
export async function checkGit(): Promise<GitCheck> {
  clearProgramCache();
  const found = await findProgram(["git"], await extraDirs());
  const tried: string[] = [];
  let error: string | undefined;
  for (const f of found) {
    tried.push(f.path);
    const r = await backend.procRun(f.path, ["--version"], { cwd: tempDir(await sysEnv()), timeoutMs: 15000 });
    const m = /git version (\S+)/.exec(r.stdout);
    if (r.code === 0 && m) {
      setGitProgram(f.path);
      return (current = { ok: true, path: f.path, where: f.where, version: m[1] });
    }
    error = (r.stderr || r.stdout).trim() || `exit code ${r.code}`;
  }
  return (current = { ok: false, tried, error });
}
