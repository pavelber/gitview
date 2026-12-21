# Review after implementation: AI explanations, git detection, GitHub auth

Date: 2026-12-21. Independent read-only review of the implementation of
[ai-explanations-1-pre.md](ai-explanations-1-pre.md), then fixes.

## Findings and what was done

| # | Finding | Status |
|---|---------|--------|
| 1 | Cancel races a new run: the old run's late "Stopped"/error/"done" could overwrite the new run's state; a cancel during agent detection or before spawn was lost. | **Fixed** — every step of a run checks it is still the current job (`store.ts`, `current()`), before and after each await and in `catch`. Verified: start → Stop → start again ends in the new run's result. |
| 2 | A stale token in Git Credential Manager blocked re-login (401 forever). | **Fixed** — a 401 for a git-sourced token runs `git credential reject` (what git itself does after a failed push); "Log In with Git…" rejects a stale credential and asks the credential manager again. |
| 3 | A slow background credential lookup could overwrite a newer login/logout; a "no git" result was cached for the whole session. | **Fixed** — per-host epoch counter; hosts resolved without git are looked up again once git works. |
| 4 | Anchor clamping could produce an inverted range on an empty hunk side; a trailing empty patch line extended the last hunk. | **Fixed** (`normalize.ts`, `prompt.ts`). |
| 5 | A cache write failure discarded a finished run; a cached file was trusted blindly; `loadCached` could overwrite a run started meanwhile. | **Fixed** — cache write is best-effort; cached files are shape-checked; state re-checked after the read. |
| 6 | Run folders with the full diff (possibly private) stayed on disk after failures. | **Fixed** — removed in `finally`. Verified: no folders left after success and after cancel. |
| 7 | PR text could close the `<pull_request>` data block; Codex/Cursor can read local files. | **Fixed** the delimiter (tags in PR text are neutralised). **Documented** in Settings that Codex CLI and Cursor Agent run read-only but can read files; Claude Code runs with no tools. |
| 8 | `git credential fill` had no timeout; repeated "Log In with Git…" clicks spawned more helpers. | **Fixed** — 15 s silent / 5 min interactive / 15 s approve-reject; one sign-in at a time with progress balloons. |
| 9 | "Other…" language could be empty; the open guide did not follow a language change; path fields spawned a check per keystroke. | **Fixed** — empty → English; guide and status subscribe to settings and reload the cache; paths are checked on blur. |
| 10 | Windows spawn: `.cmd` shims, `%` expansion, PATHEXT listing scripts. | **Partly** — only `.exe/.cmd/.bat/.com` are considered programs; process trees are killed with `taskkill /T`. Passing the JSON schema as an argument to a `.cmd` shim relies on Rust's batch-file quoting (the schema contains no `%`). Not verified with an npm-installed Claude. |
| 11 | Rust: `try_wait` error left the process running. | **Fixed**. CSP is `null` (pre-existing; only GitHub-sanitised HTML is injected) — left as is. |

## Verified

- `npx tsc --noEmit`, `cargo check`.
- Browser (dev bridge): git found on PATH (2.55); GitHub signed in silently through Git Credential Manager (5000 requests/hour);
  no-agent screen lists every agent with the exact problem and steps; Settings pages; "Git is required" screen;
  full run through the "Custom command" agent with a real answer to the real prompt for cli/cli#15108
  (5 chapters, 12 files, 0 anchors dropped); cancel / timeout kill the whole process tree in ~1.5 s.

## Not verified

- The Tauri build at runtime (only `cargo check`).
- A real Claude Code / Codex / Cursor run: no signed-in agent CLI on this machine
  (the copy bundled with the Claude desktop app is not signed in for outside use).
  The Claude adapter's flags (`-p --output-format json --json-schema --tools "" --no-session-persistence --strict-mcp-config`, `auth status --json`)
  were checked against `claude --help` 2.1.353 and its "not logged in" answer; Codex and Cursor adapters follow their documentation only.
- Interactive "Log In with Git…" (it would open the user's browser sign-in).

## Second pass (before the first public push)

Grok Build replaced the outdated Cursor Agent adapter. It was verified with grok 2.0.25 on a real PR: Russian, 109 s, 0 anchors dropped. Then a second read-only review found the following:

| # | Finding | Status |
|---|---------|--------|
| 1 | `run_proc` waited for pipe EOF forever if a grandchild kept stdout/stderr open, for example a credential helper or an agent's background service. | **Fixed**: readers fill shared buffers, and after exit the result waits at most 3 s for EOF. |
| 2 | The prompt crashed on a pending review (no `submitted_at`) or a deleted user (`user: null`). | **Fixed**. |
| 3 | A failure while resolving the app folder left the run "running" forever. | **Fixed**: the failure is now inside `try`. |
| 4 | The `cursor` → `grok` settings migration kept the old program path and model. | **Fixed**: both are reset and the change is saved. |
| 5 | `grok whoami` could fail to parse when a banner came first, and a structured "not logged in" gave no fix steps. | **Fixed**. |
| 6 | `<pull_request>` neutralising missed `< /pull_request>`; refs and logins were not neutralised. | **Fixed**. |
| 7 | Concurrent 401s show "saved token" wording after the git token was rejected. | Open (cosmetic). |
| 8 | `csp: null` in `tauri.conf.json`. | Open: GitHub-sanitised HTML is the only injected HTML. A CSP is the next hardening step. |
