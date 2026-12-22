// Runs git: console log, time limits, and the commands the user can cancel.
import { backend, type RunResult } from "../backend";
import type { ConsoleEntry } from "./types";

export class GitError extends Error {
  constructor(
    message: string,
    public result?: RunResult,
    public args?: string[],
  ) {
    super(message);
  }
}
/** The user stopped the command. */
export class CancelledError extends GitError {}

export interface RunOptions {
  input?: string;
  env?: Record<string, string>;
  allowFail?: boolean;
  quiet?: boolean; // don't record in console (read-only polling commands)
  timeoutMs?: number;
}

/** Read-only commands should never take this long; without a limit one hung command stops all refreshes. */
export const QUERY_TIMEOUT = 300_000;
export const POLL_TIMEOUT = 60_000;

// ------------------------------------------------------------------ console log

const consoleEntries: ConsoleEntry[] = [];
let consoleSeq = 0;
const consoleListeners = new Set<() => void>();
export const gitConsole = {
  entries: consoleEntries,
  subscribe(fn: () => void) {
    consoleListeners.add(fn);
    return () => consoleListeners.delete(fn);
  },
  clear() {
    consoleEntries.length = 0;
    consoleListeners.forEach((f) => f());
  },
};
const quoteArg = (a: string) => (/[\s"']/.test(a) ? JSON.stringify(a) : a);

// ------------------------------------------------------------------ cancelling

// These wait for the network or for hooks. Others change the repository right away: stopping them
// half-way would do harm.
const CANCELLABLE = new Set(["clone", "fetch", "push", "pull", "commit"]);
let running: readonly string[] = [];
let jobSeq = 0;
const jobPrefix = "git-" + Math.random().toString(36).slice(2) + "-"; // job ids are shared by all windows
const jobListeners = new Set<() => void>();
const setRunning = (r: readonly string[]) => {
  running = r;
  jobListeners.forEach((f) => f());
};
export const gitJobs = {
  running: () => running,
  subscribe(fn: () => void) {
    jobListeners.add(fn);
    return () => void jobListeners.delete(fn);
  },
  cancelAll: () => Promise.all(running.map((id) => backend.procKill(id))),
};

// ------------------------------------------------------------------ running

export async function execGit(cwd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const started = Date.now();
  const full = ["-c", "core.quotepath=false", "-c", "color.ui=false", ...args];
  const env = { GIT_OPTIONAL_LOCKS: opts.quiet ? "0" : "1", ...(opts.env || {}) };
  const jobId = !opts.quiet && CANCELLABLE.has(args[0]) ? jobPrefix + ++jobSeq : undefined;
  if (jobId) setRunning([...running, jobId]);
  let r: RunResult;
  try {
    r = await backend.gitRun(cwd, full, { input: opts.input, env, timeoutMs: opts.timeoutMs, jobId });
  } catch (e: any) {
    throw new GitError(String(e?.message || e), undefined, args);
  } finally {
    if (jobId) setRunning(running.filter((x) => x !== jobId));
  }
  if (!opts.quiet) {
    consoleEntries.push({
      id: ++consoleSeq,
      time: started,
      ms: Date.now() - started,
      cmd: "git " + args.map(quoteArg).join(" "),
      code: r.code,
      output: (r.stdout.length < 4000 ? r.stdout : "") + r.stderr + (r.killed ? "\nCancelled" : ""),
    });
    if (consoleEntries.length > 1000) consoleEntries.splice(0, consoleEntries.length - 1000);
    consoleListeners.forEach((f) => f());
  }
  if (r.killed) throw new CancelledError("Cancelled", r, args);
  if (r.timedOut) throw new GitError(`git ${args[0]} did not finish in ${Math.round((opts.timeoutMs ?? 0) / 1000)} seconds`, r, args);
  if (r.code !== 0 && !opts.allowFail) {
    throw new GitError((r.stderr || r.stdout || `git exited with code ${r.code}`).trim(), r, args);
  }
  return r;
}
