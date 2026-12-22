# GitViewer

A lightweight, Git-centric IDE for Windows and macOS whose Git UI copies the **JetBrains (IntelliJ IDEA / WebStorm) Git integration**: the same Git tool window (Log with branches, graph, changed files and details), Commit tool window, branches popup, context menus, dialogs and shortcuts. Anyone who uses JetBrains Git should be able to use it with no learning curve.

On top of that it has a **GitHub pull request viewer** and **AI explanations of pull requests and answers to your questions about them**, written by a coding agent you already have on your machine.

Stack: **Tauri 2** (thin Rust layer) + **React/TypeScript** + **Monaco** editor and diff, calling the **git CLI**. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the extracted JetBrains menu spec in [docs/jetbrains-git-ui-spec.md](docs/jetbrains-git-ui-spec.md).

## Features

- **Git** — Log with graph and branches tree, commit details, Commit tool window, branches popup, diffs (side-by-side / unified), the usual JetBrains actions and shortcuts.
- **Pull Requests** (left tool window) — list with filters, overview with description, reviews, checks and discussion, per-file diffs with review threads inline, viewed-file tracking. Works with any GitHub repository the project's remote points to, public or private.
- **Explain** (AI) — opens a *Review Guide* for a pull request:
  - **Map**: what the PR does by intent, behaviour before → after, what the changed lines are (logic / tests / docs …), what is worth a closer look, reading order;
  - **Route**: a step-by-step walk through the change, with notes placed on the exact diff lines;
  - **Files**: the same notes, file by file;
  - three detail levels (Brief / Normal / Detailed, `Alt+[` / `Alt+]`); the UI is English, the explanations are in the language chosen in Settings.
- **Ask** (AI) — a conversation about the pull request you are reading, in the *Ask* tab next to *Files* and *Commits*:
  - select lines in a diff and choose *Ask About Selected Lines…* in the context menu, or just type a question;
  - the agent gets the pull request, the whole file you are looking at and the earlier answers, but not the rest of the repository;
  - places in the code named in an answer are links that open the diff at that line; answers are in the language of the question;
  - conversations are kept on this computer (`ai-cache` in GitViewer's data folder) until you delete them.

![Review Guide: map](docs/screenshots/ai/R3-guide-map-ru.jpg)
![Review Guide: route, notes in the diff](docs/screenshots/ai/R4-guide-route-ru.jpg)

## Requirements

- Windows 10/11 (WebView2 is preinstalled on Windows 11), or macOS 11+ (Apple Silicon or Intel).
- **Git**. GitViewer uses the git installed on the machine (found on `PATH` or in the standard install folders). Without it, it shows how to install it:
  - Windows: `winget install --id Git.Git -e`
  - macOS: `xcode-select --install` (Apple's Command Line Tools) or `brew install git`
- **GitHub sign-in: nothing to do** if `git push` over HTTPS to GitHub already works — GitViewer asks git's credential helper (Git Credential Manager on Windows, the Keychain on macOS) for the token it already has (read-only, kept in memory). Otherwise use *Log In with Git…* (opens the browser sign-in of Git Credential Manager) or *Log In with Token…* in the Pull Requests window. Public repositories also work anonymously (with GitHub's low rate limit).
- **For AI explanations and questions**: one of these coding agents, installed and signed in. GitViewer never calls an AI API itself and needs no API key: it runs the agent with your own subscription, without tools, in an empty folder.

  | Agent | Install on Windows (PowerShell) | Install on macOS (Terminal) | Sign in |
  |---|---|---|---|
  | Claude Code | `irm https://claude.ai/install.ps1 \| iex` | `curl -fsSL https://claude.ai/install.sh \| bash` | `claude auth login` |
  | Codex CLI | `npm install -g @openai/codex` | `brew install codex` | `codex login` |
  | Grok Build (formerly Cursor Agent) | `irm https://x.ai/cli/unified/install.ps1 \| iex` ¹ | `curl -fsSL https://x.ai/cli/unified/install.sh \| bash` | `grok login` |

  ¹ If it fails with *"The property 'Platform' cannot be found"*, run `Set-StrictMode -Off` first.

  GitViewer finds the agent itself (on macOS it also reads `PATH` from your login shell, so tools from Homebrew, npm or `~/.local/bin` are found when it is started from the Dock). To pick one, set its path, model, time limit, a custom command, or the explanation language: **File › Settings… (`Ctrl+Alt+S`) › Tools › AI Explanations**. If no agent is ready, the Explain screen lists each agent with the exact problem and the commands that fix it.

Tested on Windows: Claude Code 2.1 and Grok Build 2.0. The Codex CLI adapter follows its documentation but has not been run yet.

## Install

Download from [Releases](https://github.com/pavelber/gitview/releases/latest):

- **Windows**: `GitViewer_<version>_x64-setup.exe`. It is not code-signed, so SmartScreen may warn: *More info → Run anyway*.
- **macOS**: `GitViewer_<version>_aarch64.dmg` (Apple Silicon) or `GitViewer_<version>_x64.dmg` (Intel). Drag GitViewer to Applications. The app is not signed by Apple, so macOS first says it "is damaged" or "can't be opened"; run once in Terminal, then open it normally:
  ```sh
  xattr -cr /Applications/GitViewer.app
  ```

Open a repository with *Open…* or start it with a path: `GitViewer.exe C:\path\to\repo`.

## Shortcuts

The JetBrains keymap of each system; menus and tooltips show the right keys.

| | Windows | macOS |
|---|---|---|
| Commit / Push / Update Project | `Ctrl+K` / `Ctrl+Shift+K` / `Ctrl+T` | `⌘K` / `⇧⌘K` / `⌘T` |
| Project / Commit / Git window | `Alt+1` / `Alt+0` / `Alt+9` | `⌘1` / `⌘0` / `⌘9` |
| Branches / New Branch | ``Ctrl+Shift+` `` / `Ctrl+Alt+N` | ``⌃⇧` `` / `⌥⌘N` |
| VCS Operations | ``Alt+` `` | `⌃V` |
| Show Diff / Jump to Source | `Ctrl+D` / `F4` | `⌘D` / `⌘↓` |
| Next / previous file in a diff | `Alt+Shift+→` / `Alt+Shift+←` | `⇧⌘]` / `⇧⌘[` |
| Rollback | `Ctrl+Alt+Z` | `⌥⌘Z` |
| Close tab / Settings | `Ctrl+F4` / `Ctrl+Alt+S` | `⌘W` / `⌘,` |

To see the macOS keys and layout on another system: `npm run dev`, then open `http://localhost:1420/?mac`.

## Build from source

Needs Node.js 20+ and Rust (rustup); on Windows also Visual Studio Build Tools with the C++ workload, on macOS the Xcode Command Line Tools. A macOS build has to be made on a Mac.

```powershell
npm install
npm run tauri dev
```

Installer and executable:

```powershell
npm run tauri build
```

Output: `src-tauri\target\release\gitviewer.exe` and the installer in `src-tauri\target\release\bundle\nsis\` (on macOS: `npm run tauri build`, output in `src-tauri/target/release/bundle/dmg/`).

### Releases

`.github/workflows/release.yml` builds the Windows installer and both macOS disk images on GitHub Actions and publishes a release. To make one, bump `version` in `src-tauri/tauri.conf.json` and push a tag:

```powershell
git tag v0.1.1
```

```powershell
git push origin v0.1.1
```

UI-only development in a browser (uses a dev bridge, `dev/bridge.ts`, instead of Rust):

```powershell
npm run dev
```

The production build in a browser, with the same bridge and the content security policy of the app (run `npm run build` first):

```powershell
npm run preview
```

Tests of the git layer, the bridge and the source rules (they need `git`; everything happens in temporary repositories), and of the Rust side:

```powershell
npm test
```

```powershell
cargo test --lib --manifest-path src-tauri/Cargo.toml
```

`.github/workflows/ci.yml` runs all of them on Windows and macOS for every push to `main` and every pull request.

## Data on disk

`ai-cache` in GitViewer's data folder keeps explanations (of the last explained version of each PR, per language) and conversations. *Settings › Tools › AI Explanations › Saved data* deletes them. While an agent runs, its prompt sits in `ai-runs/<job>` there and is removed when the run ends. The data folder is `%LOCALAPPDATA%\GitViewer` on Windows and `~/Library/Application Support/GitViewer` on macOS. A token typed into *Log In with Token…* is kept in Windows Credential Manager or the macOS Keychain; a token from git's credential manager is never written by GitViewer.

## Icons

`vendor/intellij-icons` contains IntelliJ Platform icons from [intellij-community](https://github.com/JetBrains/intellij-community), licensed under Apache 2.0. See `vendor/intellij-icons/NOTICE.md`.
