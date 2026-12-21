// Full-window screen shown when no working git was found. Tells the user exactly what to do.
import React, { useState } from "react";
import { backend } from "../backend";
import type { GitCheck } from "./git";
import { IS_WIN, IS_MAC } from "./programs";

function Cmd({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="sys-cmd">
      <code>{text}</code>
      <button
        className="btn"
        onClick={() => {
          navigator.clipboard?.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export function GitMissing({ check, onRetry, onPullRequests }: { check: Extract<GitCheck, { ok: false }>; onRetry: () => Promise<void>; onPullRequests: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="sys-page">
      <div className="sys-card">
        <h2>Git is required</h2>
        <p>
          GitViewer works with your repositories through Git, and no working Git was found on this computer.
          {check.tried.length > 0
            ? " A git program was found but did not run:"
            : IS_WIN
              ? " It was looked for on PATH and in the usual install folders (Git for Windows, Scoop, GitHub Desktop)."
              : " It was looked for on PATH and in the usual install folders (Homebrew, /usr/local/bin, /usr/bin)."}
        </p>
        {check.tried.length > 0 && (
          <pre className="sys-pre">
            {check.tried.join("\n")}
            {check.error ? "\n\n" + check.error : ""}
          </pre>
        )}

        <h3>How to fix</h3>
        {IS_MAC ? (
          <ol>
            <li>
              Install Apple's Command Line Tools, which include Git. Run this in Terminal and confirm the dialog:
              <Cmd text="xcode-select --install" />
              or, with Homebrew:
              <Cmd text="brew install git" />
              Git on macOS uses the macOS Keychain for GitHub sign-in; GitViewer uses whatever git already has.
            </li>
            <li>Click <b>Check Again</b>.</li>
          </ol>
        ) : !IS_WIN ? (
          <ol>
            <li>
              Install Git with your package manager, for example:
              <Cmd text="sudo apt install git" />
            </li>
            <li>Click <b>Check Again</b>.</li>
          </ol>
        ) : (
        <ol>
          <li>
            Install Git for Windows. Either run this in PowerShell or Windows Terminal:
            <Cmd text="winget install --id Git.Git -e --source winget" />
            or download the installer from{" "}
            <span className="link" onClick={() => backend.openUrl("https://git-scm.com/download/win")}>
              git-scm.com/download/win
            </span>{" "}
            and keep the default options (they add Git to PATH and install Git Credential Manager, which GitViewer also uses to sign in to GitHub).
          </li>
          <li>
            If Git is installed in a non-standard folder, add its <code>cmd</code> folder (the one with <code>git.exe</code>) to the PATH environment variable.
          </li>
          <li>Click <b>Check Again</b>. If PATH was changed, restart GitViewer instead.</li>
        </ol>
        )}

        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          <button
            className="btn primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onRetry();
              setBusy(false);
            }}
          >
            {busy ? "Checking…" : "Check Again"}
          </button>
          <span className="grow" />
          <button className="btn" onClick={onPullRequests} title="GitHub pull requests are read through the GitHub API and work without Git">
            Browse Pull Requests Without Git…
          </button>
        </div>
      </div>
    </div>
  );
}
