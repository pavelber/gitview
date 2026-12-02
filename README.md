# GitViewer

A lightweight, Git-centric IDE for Windows whose Git UI copies the **JetBrains (IntelliJ IDEA / WebStorm) Git integration**: the same Git tool window (Log with branches, graph, changed files and details), Commit tool window, branches popup, context menus, dialogs and shortcuts. Anyone who uses JetBrains Git should be able to use it with no learning curve.

Stack: **Tauri 2** (thin Rust layer) + **React/TypeScript** + **Monaco** editor and diff, calling the **git CLI**. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the extracted JetBrains menu spec in [docs/jetbrains-git-ui-spec.md](docs/jetbrains-git-ui-spec.md).

## Requirements
- Windows 10/11 with WebView2 (preinstalled on Windows 11)
- Git on `PATH`
- To build: Node.js 20+, Rust (rustup), Visual Studio Build Tools with the C++ workload

## Run
```powershell
npm install
npm run tauri dev
```
Open a specific repository at startup: `GitViewer.exe C:\path\to\repo`.

UI-only development in a browser (uses a dev bridge in `vite.config.ts` instead of Rust):
```powershell
npm run dev
```

## Build an installer
```powershell
npm run tauri build
```
Output: `src-tauri/target/release/bundle/nsis/`.

## Icons
`vendor/intellij-icons` contains IntelliJ Platform icons from [intellij-community](https://github.com/JetBrains/intellij-community), licensed under Apache 2.0. See `vendor/intellij-icons/NOTICE.md`.
