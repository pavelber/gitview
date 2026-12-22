// GitHub sign-in. Order of token sources for a host:
//   1. a token the user entered by hand in GitViewer (an explicit choice wins; kept in the
//      system's password store);
//   2. the token git already has for https://<host> (Git Credential Manager or any other
//      credential helper), read with `git credential fill` without any UI. Kept in memory only.
// So a machine where `git push` to GitHub works needs no extra sign-in. Anonymous access is the
// fallback (public repositories, 60 requests/hour).
import { backend, getGitProgram } from "../backend";
import { gitStatus } from "../system/git";
import { sysEnv, tempDir, IS_WIN } from "../system/programs";

export type TokenSource = "manual" | "git";
export interface Auth {
  token: string;
  source: TokenSource;
  /** git credential fields to approve/reject (source "git") */
  cred?: string;
}

const manualKey = (host: string) => `gh.token:${host}`;
const listeners = new Set<() => void>();
let version = 0;
export const onAuthChange = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const authVersion = () => version;
const changed = () => {
  version++;
  listeners.forEach((f) => f());
};

const resolved = new Map<string, Auth | null>();
const pending = new Map<string, Promise<Auth | null>>();
/** Hosts where the user chose "Log Out": don't pick up git's token again this session. */
const signedOut = new Set<string>();

/** Synchronous view for request headers; null until ensureAuth(host) settled or when anonymous. */
export const currentAuth = (host: string): Auth | null => resolved.get(host) ?? null;
export const authKnown = (host: string) => resolved.has(host);

/** What the UI calls the sign-in that git already has. */
export const GIT_SIGN_IN = IS_WIN ? "Git Credential Manager" : "Git's credential helper";

/** Bumped by every explicit login/logout: a slower background lookup must not overwrite it. */
const epoch = new Map<string, number>();
const bump = (host: string) => epoch.set(host, (epoch.get(host) ?? 0) + 1);
/** Hosts resolved while git was missing: looked up again once git works. */
const noGit = new Set<string>();

async function credential(op: "fill" | "approve" | "reject", input: string, interactive = false) {
  const cwd = tempDir(await sysEnv());
  const env: Record<string, string> = { GIT_TERMINAL_PROMPT: "0", LANG: "C.UTF-8", ...(interactive ? {} : { GCM_INTERACTIVE: "never" }) };
  const args = op === "fill" ? ["-c", "credential.interactive=" + (interactive ? "auto" : "never"), "credential", "fill"] : ["credential", op];
  // Silent lookups must be quick; an interactive sign-in waits for the user in the browser.
  return backend.procRun(getGitProgram(), args, { cwd, input, env, timeoutMs: op !== "fill" ? 15000 : interactive ? 300000 : 15000 });
}

async function gitCredential(host: string, interactive: boolean): Promise<{ token: string; cred: string } | null> {
  const r = await credential("fill", `protocol=https\nhost=${host}\n\n`, interactive);
  if (r.code !== 0) return null;
  const token = /^password=(.*)$/m.exec(r.stdout)?.[1]?.trim();
  return token ? { token, cred: r.stdout } : null;
}

/** False when this system has no password store, or it refused. */
const saveToken = (host: string, token: string | null) =>
  backend.secretSet(manualKey(host), token).then(
    () => true,
    () => false,
  );

async function savedToken(host: string): Promise<string | null> {
  // Up to 0.1.0 the token was kept in localStorage, in plain text.
  const old = localStorage.getItem(manualKey(host));
  if (old && (await saveToken(host, old))) localStorage.removeItem(manualKey(host));
  return old ?? (await backend.secretGet(manualKey(host)).catch(() => null));
}

/** Returns false if the token could not be deleted. */
function forgetToken(host: string) {
  localStorage.removeItem(manualKey(host));
  return saveToken(host, null);
}

async function resolve(host: string): Promise<Auth | null> {
  const manual = await savedToken(host);
  if (manual) return { token: manual, source: "manual" };
  if (signedOut.has(host)) return null;
  if (!gitStatus()?.ok) {
    noGit.add(host);
    return null;
  }
  noGit.delete(host);
  const g = await gitCredential(host, false).catch(() => null);
  return g ? { token: g.token, source: "git", cred: g.cred } : null;
}

/** Find the token for `host` once per session (cheap afterwards). */
export function ensureAuth(host: string): Promise<Auth | null> {
  if (resolved.has(host) && !(noGit.has(host) && gitStatus()?.ok)) return Promise.resolve(resolved.get(host)!);
  if (!pending.has(host)) {
    const e = epoch.get(host) ?? 0;
    pending.set(
      host,
      resolve(host).then((a) => {
        pending.delete(host);
        if ((epoch.get(host) ?? 0) !== e) return currentAuth(host); // a login/logout happened meanwhile
        resolved.set(host, a);
        changed();
        return a;
      }),
    );
  }
  return pending.get(host)!;
}

/**
 * GitHub rejected the token git gave us (expired or revoked): tell git to forget it, as git
 * itself does after a failed push, and fall back to anonymous until the user signs in again.
 */
export async function rejectGitToken(host: string) {
  const a = resolved.get(host);
  if (a?.source !== "git" || !a.cred) return;
  bump(host);
  resolved.set(host, null);
  changed();
  await credential("reject", a.cred).catch(() => {});
}

async function whoAmI(apiBase: string, token: string): Promise<string> {
  const res = await fetch(apiBase + "/user", { headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(res.status === 401 ? "The token is not valid" : `GitHub answered ${res.status}`);
  return (await res.json()).login as string;
}

/** Verify a personal access token and keep it. `saved` is false if it is kept only until the app is closed. */
export async function loginWithToken(host: string, apiBase: string, token: string): Promise<{ login: string; saved: boolean }> {
  const login = await whoAmI(apiBase, token);
  bump(host);
  localStorage.removeItem(manualKey(host));
  signedOut.delete(host);
  resolved.set(host, { token, source: "manual" });
  changed();
  return { login, saved: await saveToken(host, token) };
}

/**
 * Sign in through git's credential helper with its UI allowed (Git Credential Manager opens the
 * GitHub sign-in in the browser). The credential is stored by git itself, so `git push` gains it too.
 */
export async function loginWithGit(host: string, apiBase: string): Promise<string> {
  if (!gitStatus()?.ok) throw new Error("Git is not installed, so its credential manager cannot be used. Log in with a token instead.");
  const noCred = IS_WIN
    ? "Git's credential helper returned no credential. Make sure Git Credential Manager is installed (it comes with Git for Windows) or log in with a token."
    : "Git has no GitHub sign-in for HTTPS on this computer (an SSH key is not enough for the GitHub API). Log in with a token, or set git up once in Terminal: gh auth login, then gh auth setup-git";
  let g = await gitCredential(host, true);
  if (!g) throw new Error(noCred);
  let login: string;
  try {
    login = await whoAmI(apiBase, g.token);
  } catch (e: any) {
    if (!/not valid/.test(String(e?.message))) throw e;
    // The stored credential is stale: drop it and let the credential manager sign in afresh.
    await credential("reject", g.cred).catch(() => {});
    g = await gitCredential(host, true);
    if (!g) throw new Error(noCred);
    login = await whoAmI(apiBase, g.token);
  }
  await credential("approve", g.cred).catch(() => {});
  bump(host);
  await forgetToken(host);
  signedOut.delete(host);
  resolved.set(host, { token: g.token, source: "git", cred: g.cred });
  changed();
  return login;
}

/** Forget the token in GitViewer. A git credential stays in git (GitViewer only stops using it). */
export function logout(host: string): Promise<boolean> {
  bump(host);
  signedOut.add(host);
  resolved.set(host, null);
  changed();
  return forgetToken(host);
}
