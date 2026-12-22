// Global application state: the open repository and its cached Git state.
import { useSyncExternalStore } from "react";
import { Repo } from "./git/repo";
import { CancelledError } from "./git/exec";
import type { Branch, RepoStatus, Stash, Remote } from "./git/types";
import { notify } from "./ui/overlays";
import { backend } from "./backend";

export interface AppState {
  repo: Repo | null;
  status: RepoStatus | null;
  branches: Branch[];
  stashes: Stash[];
  remotes: Remote[];
  user: { name: string; email: string };
  /** bumps whenever refs/HEAD may have changed -> Log reloads */
  refsVersion: number;
  /** bumps on every status refresh -> editors refresh gutter markers */
  statusVersion: number;
  tasks: string[]; // running background task titles
  recent: string[];
}

let state: AppState = {
  repo: null,
  status: null,
  branches: [],
  stashes: [],
  remotes: [],
  user: { name: "", email: "" },
  refsVersion: 0,
  statusVersion: 0,
  tasks: [],
  recent: JSON.parse(localStorage.getItem("recentRepos") || "[]"),
};
const listeners = new Set<() => void>();

export function getState() {
  return state;
}
export function setState(patch: Partial<AppState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function useApp<T>(sel: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state));
}
export const repo = () => {
  if (!state.repo) throw new Error("No repository open");
  return state.repo;
};

// ------------------------------------------------------------------ repository lifecycle

export async function openRepository(path: string) {
  const r = await Repo.open(path);
  // localStorage is shared by all project windows: re-read so other windows' opens are kept.
  const stored: string[] = JSON.parse(localStorage.getItem("recentRepos") || "[]");
  const recent = [r.root, ...stored.filter((p) => p !== r.root)].slice(0, 15);
  localStorage.setItem("recentRepos", JSON.stringify(recent));
  localStorage.setItem("lastRepo", r.root);
  setState({ repo: r, recent, status: null, branches: [], stashes: [] });
  await backend.registerWindowRepo(r.root);
  await backend.setWindowTitle(`${r.name} – GitViewer`);
  const user = await r.currentUser();
  setState({ user });
  await refreshAll();
}

let lastRefsSig = "";
let refreshing: Promise<void> | null = null;
let queued: Promise<void> | null = null;

/** Refresh status, branches, stashes. Bumps refsVersion if any ref changed. */
export function refreshAll(): Promise<void> {
  if (refreshing) {
    // The running refresh may have read the state from before the caller's change: do one more.
    queued ??= refreshing.then(() => {
      queued = null;
      return refreshAll();
    });
    return queued;
  }
  const r = state.repo;
  if (!r) return Promise.resolve();
  refreshing = (async () => {
    try {
      const [status, branches, stashes, remotes] = await (async () => {
        const rem = r.remotes();
        return Promise.all([r.status(), rem.then((x) => r.branches(x)), r.stashes(), rem]);
      })();
      if (state.repo !== r) return;
      const sig = JSON.stringify([status.oid, status.branch, branches.map((b) => b.fullName + b.hash), stashes.map((s) => s.hash)]);
      const refsChanged = sig !== lastRefsSig;
      lastRefsSig = sig;
      const statusSig = JSON.stringify(status);
      const statusChanged = statusSig !== JSON.stringify(state.status);
      setState({
        status,
        branches,
        stashes,
        remotes,
        refsVersion: state.refsVersion + (refsChanged ? 1 : 0),
        statusVersion: state.statusVersion + (statusChanged || refsChanged ? 1 : 0),
      });
    } catch (e: any) {
      console.error(e);
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

// Lightweight polling instead of a file watcher: on focus and every few seconds while focused.
// Quiet during short tasks; a long one (a slow fetch) must not freeze what the window shows.
let pollTimer = 0;
let lastTaskStart = 0;
export function startPolling() {
  window.addEventListener("focus", () => refreshAll());
  pollTimer = window.setInterval(() => {
    if (document.visibilityState === "visible" && !refreshing && (state.tasks.length === 0 || Date.now() - lastTaskStart > 20_000)) refreshAll();
  }, 4000);
  return () => window.clearInterval(pollTimer);
}

// ------------------------------------------------------------------ background tasks

/**
 * Run a Git task with progress indication. Errors are reported as notifications
 * (like JetBrains balloons) and rethrown only if `rethrow` is set.
 */
export async function runTask<T>(title: string, fn: () => Promise<T>, opts: { rethrow?: boolean; refresh?: boolean } = {}): Promise<T | undefined> {
  lastTaskStart = Date.now();
  setState({ tasks: [...state.tasks, title] });
  try {
    return await fn();
  } catch (e: any) {
    if (e instanceof CancelledError) notify({ type: "info", title: `${title}: cancelled` });
    else notify({ type: "error", title: `${title} failed`, message: String(e?.message || e) });
    if (opts.rethrow) throw e;
    return undefined;
  } finally {
    const i = state.tasks.indexOf(title);
    const tasks = [...state.tasks];
    if (i >= 0) tasks.splice(i, 1);
    setState({ tasks });
    if (opts.refresh !== false) await refreshAll();
  }
}

export const currentBranch = () => state.status?.branch ?? null;
export const remoteBranches = () => state.branches.filter((b) => b.type === "remote");
export const remoteNames = () => state.remotes.map((r) => r.name);
export const tags = () => state.branches.filter((b) => b.type === "tag");
