# GitViewer

A lightweight, Git-centric IDE for Windows whose Git UI copies the **JetBrains (IntelliJ IDEA / WebStorm) Git integration**: the same Git tool window (Log with branches, graph, changed files and details), Commit tool window, branches popup, context menus, dialogs and shortcuts. Anyone who uses JetBrains Git should be able to use it with no learning curve.

On top of that it has a **GitHub pull request viewer** and **AI explanations of pull requests**, written by a coding agent you already have on your machine.

Stack: **Tauri 2** (thin Rust layer) + **React/TypeScript** + **Monaco** editor and diff, calling the **git CLI**. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the extracted JetBrains menu spec in [docs/jetbrains-git-ui-spec.md](docs/jetbrains-git-ui-spec.md).

## Features

- **Git** — Log with graph and branches tree, commit details, Commit tool window, branches popup, diffs (side-by-side / unified), the usual JetBrains actions and shortcuts.
- **Pull Requests** (left tool window) — list with filters, overview with description, reviews, checks and discussion, per-file diffs with review threads inline, viewed-file tracking. Works with any GitHub repository the project's remote points to, public or private.
- **Explain** (AI) — opens a *Review Guide* for a pull request:
  - **Map**: what the PR does by intent, behaviour before → after, what the changed lines are (logic / tests / docs …), what is worth a closer look, reading order;
  - **Route**: a step-by-step walk through the change, with notes placed on the exact diff lines;
  - **Files**: the same notes, file by file;
  - three detail levels (Brief / Normal / Detailed, `Alt+[` / `Alt+]`); the UI is English, the explanations are in the language chosen in Settings.

![Review Guide: map](docs/screenshots/ai/R3-guide-map-ru.jpg)
![Review Guide: route, notes in the diff](docs/screenshots/ai/R4-guide-route-ru.jpg)

## Requirements

- Windows 10/11 with WebView2 (preinstalled on Windows 11).
- **Git** for Windows. GitViewer uses the git installed on the machine (found on `PATH` or in the standard install folders). Without it, it shows how to install it:
  ```powershell
  winget install --id Git.Git -e
  ```
- **GitHub sign-in: nothing to do** if `git push` to GitHub already works — GitViewer asks git's credential manager for the token it already has (read-only, kept in memory). Otherwise use *Log In with Git…* (opens the browser sign-in of Git Credential Manager) or *Log In with Token…* in the Pull Requests window. Public repositories also work anonymously (with GitHub's low rate limit).
- **For AI explanations**: one of these coding agents, installed and signed in. GitViewer never calls an AI API itself and needs no API key: it runs the agent with your own subscription, without tools, in an empty folder.

  | Agent | Install (PowerShell) | Sign in |
  |---|---|---|
  | Claude Code | `irm https://claude.ai/install.ps1 \| iex` | `claude auth login` |
  | Codex CLI | `npm install -g @openai/codex` | `codex login` |
  | Grok Build (formerly Cursor Agent) | `irm https://x.ai/cli/unified/install.ps1 \| iex` ¹ | `grok login` |

  ¹ If it fails with *"The property 'Platform' cannot be found"*, run `Set-StrictMode -Off` first.

  GitViewer finds the agent itself. To pick one, set its path, model, time limit, a custom command, or the explanation language: **File › Settings… (`Ctrl+Alt+S`) › Tools › AI Explanations**. If no agent is ready, the Explain screen lists each agent with the exact problem and the commands that fix it.

Tested: Claude Code 2.1 and Grok Build 2.0. The Codex CLI adapter follows its documentation but has not been run yet.

## Install

Build the installer (below) and run it. Open a repository with *Open…* or start it with a path: `GitViewer.exe C:\path\to\repo`.

## Build from source

Needs Node.js 20+, Rust (rustup) and Visual Studio Build Tools with the C++ workload.

```powershell
npm install
npm run tauri dev
```

Installer and executable:

```powershell
npm run tauri build
```

Output: `src-tauri\target\release\gitviewer.exe` and the installer in `src-tauri\target\release\bundle\nsis\`.

UI-only development in a browser (uses a dev bridge in `vite.config.ts` instead of Rust):

```powershell
npm run dev
```

## Data on disk

`%LOCALAPPDATA%\GitViewer\ai-cache` keeps finished explanations (per PR head commit and language); delete it any time. While an agent runs, its prompt sits in `%LOCALAPPDATA%\GitViewer\ai-runs\<job>` and is removed when the run ends. A token typed into *Log In with Token…* is kept in the app's local storage; a token from git's credential manager is never written by GitViewer.

## Icons

`vendor/intellij-icons` contains IntelliJ Platform icons from [intellij-community](https://github.com/JetBrains/intellij-community), licensed under Apache 2.0. See `vendor/intellij-icons/NOTICE.md`.
