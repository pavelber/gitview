// Shared bits of the Pull Requests UI: state icon/badge, PR data cache, GitHub login panel.
import { logout, GIT_SIGN_IN } from "../github/auth";
import { IS_MAC, IS_WIN } from "../system/programs";
import { DialogFooter } from "../ui/DialogFooter";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { PrState, GhRepo } from "../github/api";
import { loginWithToken, loginWithGit } from "../github/api";
import { loadPr, type PrData } from "./model";
import { showDialog, notify } from "../ui/overlays";
import { backend } from "../backend";

const STATE_COLOR: Record<PrState, string> = { open: "#5fb865", draft: "#8c8c8c", merged: "#a77bea", closed: "#db5c5c" };
export const STATE_TEXT: Record<PrState, string> = { open: "Open", draft: "Draft", merged: "Merged", closed: "Closed" };

/** Pull request glyph: two commits joined by a branch arrow (merged = joined line). */
export function PrIcon({ state = "open", size = 16, color }: { state?: PrState; size?: number; color?: string }) {
  const c = color ?? STATE_COLOR[state];
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" style={{ flex: "none" }}>
      <circle cx="4" cy="3.5" r="1.8" />
      <circle cx="4" cy="12.5" r="1.8" />
      <circle cx="12" cy="12.5" r="1.8" />
      <path d="M4 5.3v5.4" />
      {state === "merged" ? <path d="M4.8 5.1c1 3 3.5 4.2 7.2 5.5" /> : state === "closed" ? <path d="M10.3 3l3.4 3.4M13.7 3l-3.4 3.4" /> : <path d="M12 10.7V6.5c0-1.4-1-2.5-2.5-2.5H7.5M9 2.5L7.3 4 9 5.5" />}
    </svg>
  );
}

export function StateBadge({ state }: { state: PrState }) {
  return (
    <span className="pr-state" style={{ background: STATE_COLOR[state] + "33", color: STATE_COLOR[state], borderColor: STATE_COLOR[state] + "88" }}>
      <PrIcon state={state} size={12} />
      {STATE_TEXT[state]}
    </span>
  );
}

export function LabelChip({ name, color }: { name: string; color: string }) {
  return (
    <span className="pr-label" style={{ background: `#${color}33`, borderColor: `#${color}aa`, color: `color-mix(in srgb, #${color} 45%, white)` }}>
      {name}
    </span>
  );
}

// ------------------------------------------------------------------ PR data cache

interface Entry {
  data?: PrData;
  error?: unknown;
  loading: boolean;
}
const cache = new Map<string, Entry>();
const subs = new Set<() => void>();
let ver = 0;
const bump = () => {
  ver++;
  subs.forEach((f) => f());
};

export function reloadPr(gh: GhRepo, n: number) {
  const k = `${gh.host}/${gh.owner}/${gh.name}#${n}`;
  const prev = cache.get(k);
  cache.set(k, { data: prev?.data, loading: true });
  bump();
  loadPr(gh, n).then(
    (data) => {
      cache.set(k, { data, loading: false });
      bump();
    },
    (error) => {
      cache.set(k, { data: prev?.data, error, loading: false });
      bump();
    },
  );
}

/** PR data, loaded once and shared by the tool window and the overview tab. */
export function usePr(gh: GhRepo, n: number): Entry {
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
    () => ver,
  );
  const k = `${gh.host}/${gh.owner}/${gh.name}#${n}`;
  useEffect(() => {
    if (!cache.has(k)) reloadPr(gh, n);
  }, [k]);
  return cache.get(k) ?? { loading: true };
}

// ------------------------------------------------------------------ login

export function LoginPanel({ gh, message }: { gh: GhRepo; message?: string }) {
  return (
    <div className="pr-login">
      <PrIcon size={32} color="var(--text-dim)" />
      <div>
        Log in to <b>{gh.host}</b> to see pull requests of {gh.owner}/{gh.name}
      </div>
      {message && <div className="dim" style={{ fontSize: "var(--fs-md)" }}>{message}</div>}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" onClick={() => gitLogin(gh)} title={`Uses the GitHub sign-in of ${GIT_SIGN_IN}; git push gets it too`}>
          Log In with Git…
        </button>
        <button className="btn" onClick={() => tokenDialog(gh)}>
          Log In with Token…
        </button>
      </div>
    </div>
  );
}

/** Sign in through git's credential helper (Git Credential Manager opens the browser). */
let gitLoginRunning = false;
export async function gitLogin(gh: GhRepo) {
  if (gitLoginRunning) {
    notify({ type: "info", title: "Sign-in is in progress", message: `Finish it in the window of ${GIT_SIGN_IN} or in the browser.` });
    return;
  }
  gitLoginRunning = true;
  notify({ type: "info", title: `Signing in to ${gh.host}…`, message: `${GIT_SIGN_IN} may open a window or your browser.` });
  try {
    const login = await loginWithGit(gh.host, gh.apiBase);
    notify({ type: "info", title: `Logged in to ${gh.host} as ${login}`, message: `Using ${GIT_SIGN_IN}` });
  } catch (e: any) {
    notify({ type: "error", title: "Git sign-in failed", message: String(e?.message || e) });
  } finally {
    gitLoginRunning = false;
  }
}

export async function logOut(gh: GhRepo) {
  if (!(await logout(gh.host))) notify({ type: "warning", title: "Logged out, but the saved token was not deleted", message: "Delete the GitViewer entry in the system's password store by hand." });
}

export function tokenDialog(gh: GhRepo) {
  return showDialog<void>("Log In with Token", (close) => <TokenBody gh={gh} close={close} />, { width: 460 });
}

function TokenBody({ gh, close }: { gh: GhRepo; close: () => void }) {
  const [token, setToken] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const newTokenUrl = `${gh.webBase}/settings/tokens/new?scopes=repo,read:org&description=GitViewer`;
  const ok = async () => {
    setBusy(true);
    setErr("");
    try {
      const { login, saved } = await loginWithToken(gh.host, gh.apiBase, token.trim());
      if (saved) notify({ type: "info", title: `Logged in to ${gh.host} as ${login}` });
      else notify({ type: "warning", title: `Logged in to ${gh.host} as ${login}`, message: "The token could not be saved in the system's password store. GitViewer will ask for it again after a restart." });
      close();
    } catch (e: any) {
      setErr(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="dbody">
        <label className="field">
          Token
          <input className="input" type="password" autoFocus value={token} onChange={(e) => setToken(e.target.value)} />
        </label>
        <div className="dim" style={{ fontSize: "var(--fs-md)" }}>
          Needs the <code>repo</code> scope.{" "}
          <button className="link" onClick={() => backend.openUrl(newTokenUrl)}>
            Generate…
          </button>{" "}
          GitViewer keeps the token in {IS_WIN ? "Windows Credential Manager" : IS_MAC ? "the macOS Keychain" : "memory until it is closed"}. Usually not needed: GitViewer uses the GitHub sign-in that git already has.
        </div>
        {err && <div style={{ color: "var(--error)" }}>{err}</div>}
      </div>
      <DialogFooter ok="Log In" disabled={!token.trim() || busy} onOk={ok} onCancel={() => close()} />
    </>
  );
}
