# GitViewer architecture

GitViewer is a Git-centric mini IDE whose Git UI copies the JetBrains (IntelliJ IDEA / WebStorm)
Git integration, **New UI, Windows keymap** — same windows, same menu items in the same order,
same names, same shortcuts. The goal is *zero learning curve* for a JetBrains user.
The authoritative list of menus/actions/shortcuts is `docs/jetbrains-git-ui-spec.md`
(extracted from intellij-community sources). Follow it item-for-item.

## Stack
- **Tauri 2** shell (`src-tauri/`, Rust). Rust is deliberately thin: `proc.rs` (run git and other programs, timeout,
  cancel; on Windows a job object ends the whole process tree), `files.rs`, `secrets.rs` (Credential Manager / Keychain),
  `lib.rs` (windows, startup). All logic is TypeScript.
- **React 19 + TypeScript + Vite** UI (`src/`). No UI framework / CSS library: plain CSS in
  `src/styles/app.css` (JetBrains New UI Dark colors as CSS variables).
- **Monaco** for the editor and diff (`src/editor/`), core + Monarch highlighting only.
- **git CLI** for everything (`src/git/repo.ts`): the git installed on the machine, found on PATH or in
  standard install folders (`src/system/git.ts`); without it the app shows install instructions.
- `npm run dev` runs the UI in a normal browser with a dev bridge (`dev/bridge.ts`) that
  implements the same Rust commands, so the UI can be tested without Tauri. `tests/native-cases.json` holds both to the
  same results (`cargo test`, `tests/bridge.test.mjs`). `npm run preview` serves the production build under the app's CSP.

## Source layout
| Path | What |
|---|---|
| `src/backend.ts` | bridge to Rust commands (or dev bridge): `git_run`, `proc_run`/`proc_kill` (any program, timeout, cancel, kills the process tree), `sys_env`, files |
| `src/git/repo.ts` | `Repo` class: every git operation + parsers. `WORKING`, `INDEX`, `EMPTY` pseudo-revisions for `fileAt` |
| `src/git/exec.ts` | the only caller of `git_run`: `execGit`, timeouts, `gitJobs` (cancel fetch, pull, push, clone, commit), `GitError`, `CancelledError`, console log |
| `src/git/refs.ts` | `splitRemoteRef("team/up/main", remotes)`: names of remotes may contain slashes |
| `src/git/types.ts` | shared types (Commit, Branch, StatusFile, FileChange, Stash, …) |
| `src/git/graph.ts` | commit graph lane layout (`layoutGraph(commits) -> GraphRow[]`, `graphColor(i)`) |
| `src/store.ts` | global state: `repo`, `status`, `branches`, `stashes`, `remotes`, `refsVersion`, `statusVersion`; `useApp(sel)`, `refreshAll()`, `runTask(title, fn)` |
| `src/workbench.ts` | editor tabs (`openFile`, `openDiff(chain, index)`, `openMerge`, `openCustomTab`), tool windows (`setLeft`, `showGitTab`, `openGitTab`, `closeGitTab`), event bus (`on`/`emit`), `selectInLog(hash)` |
| `src/ui/overlays.tsx` | `showContextMenu(e, items)`, `showMenu(x,y,items)`, `showPopup(anchor, render)`, `showDialog(title, render)`, `messageDialog`, `confirmDialog`, `inputDialog`, `notify` (balloons) |
| `src/ui/Tree.tsx` | virtualized tree/list with multi-select, keyboard nav, checkboxes, lazy expand |
| `src/ui/listNav.ts` | `useVirtualRows`, `useListNav`, `useSimpleListNav`: rows, mouse and keyboard selection of every list |
| `src/ui/a11y.ts` | `clickable`, `tab`, `option`: roles + keyboard for elements that are not buttons |
| `src/ui/DialogFooter.tsx`, `src/ui/CopyCommand.tsx`, `src/ui/CommitList.tsx` | shared dialog buttons, command to copy, plain commit table |
| `src/ui/ChangesTree.tsx` | `buildChangesNodes(items, idPrefix, groupByDir)` + `collectItems(nodes)` |
| `src/ui/ErrorBoundary.tsx` | an error while drawing stays inside its panel; put every new tool window or tab in one |
| `src/ui/Markdown.tsx`, `src/util/markdown.ts` | text of an agent as React elements, never as HTML |
| `src/util/observable.ts` | a value with subscribers for `useSyncExternalStore` |
| `src/util/stored.ts` | objects and lists from localStorage; damaged values give the defaults |
| `src/pr/viewed.ts` | files marked as viewed, shared by the file tree and the review guide |
| `src/ui/Split.tsx` | resizable split panes (`persistKey` remembers size) |
| `src/ui/Icon.tsx` | `<Icon name="vcs/push"/>` resolves IntelliJ expui icons in `vendor/intellij-icons` (semantic aliases in `ICON_ALIASES`) |
| `src/actions/registry.ts` | `registerMenu(id, provider)`, `buildMenu(id, ctx)`, `registerShortcut("Ctrl+K", fn)` |
| `src/system/keys.ts` | Shortcuts per platform. Code uses Windows specs: `isKey(e, "Ctrl+D")`, `isMod(e)`, `keyLabel(spec)`, `withKeys(tooltip)`; never test `e.ctrlKey` directly. `MAC_UI` = macOS, or `?mac` in dev |
| `src/system/macUi.ts`, `src-tauri/src/mac_menu.rs` | macOS: native menu bar (item id = shortcut spec or `registerCommand` id, run by `runCommand`), no autocorrect in inputs |
| `src/actions/gitActions.tsx` | **the** `actions` object: every user-level Git action (dialogs + task + notifications) |
| `src/actions/gitMenus.tsx` | Git menus, shortcuts, branches popup, built from `actions` |
| `src/actions/views.ts` | views that `actions` open, registered by their modules (keeps imports free of cycles) |
| `src/editor/*` | `EditorArea`, `FileEditor` (gutter change markers, blame), `BlameGutter`, `DiffViewer`, `MergeTool` |
| `src/project/ProjectView.tsx` | Project tool window |
| `src/log/*` | Git tool window › Log tab |
| `src/commit/*` | Commit tool window (Commit + Stash tabs) |
| `src/system/programs.ts`, `src/system/git.ts`, `src/system/GitMissing.tsx` | finding installed programs (PATH + known install folders), git detection, "Git is required" screen |
| `src/github/api.ts` | GitHub REST client (fetch, no `gh`): repo detection/parsing, PRs, reviews, comments, checks, files (with patches), file contents |
| `src/github/auth.ts` | GitHub token: entered by hand (kept in the system's credential store), else the one git's credential helper already has (`git credential fill`, memory only), else anonymous |
| `src/settings/SettingsDialog.tsx` | Settings (Ctrl+Alt+S): Version Control › Git / GitHub, Tools › AI Explanations |
| `src/pr/nav.ts` | which pull request and tab the tool window shows; `showPr(gh, n, tab)` opens it from anywhere |
| `src/pr/ai/*` | AI explanations of PRs, written by a coding agent installed on the machine (Claude Code / Codex CLI / Grok Build (formerly Cursor Agent) / custom command; never an LLM API): `agents.ts` detection + sign-in checks + adapters, `prompt.ts` (numbered diff), `types.ts` (JSON schema contract), `normalize.ts` (validates anchors against hunks), `run.ts` (`runAgent`: one run in an empty folder, `Problem` = what went wrong + steps to fix it), `store.ts` (explanations: state, cancel, disk cache per head+language), `ask.ts` + `AskPanel.tsx` (questions: one conversation per PR, kept on disk), `refs.ts` (`path:R12` in answers → place in the diff), `ReviewGuide.tsx` + `GuideLists.tsx` (Map / Route / Files), `guideState.ts` (where the user is in the guide, kept while its tab is not mounted), `data.ts` (delete everything saved), `ChangeMap.tsx`, `ExplainBlock.tsx` (notes in diffs) |
| `src/pr/*` | Pull Requests tool window, PR Overview tab, PR model (`model.ts`), annotation layer (`annotations.ts`: GitHub threads now, drafts/AI later, rendered as view zones by `DiffViewer` via `DiffRequest.annotations`; `DiffRequest.menu` adds context menu items for the selected lines) |
| `src/history/*`, `src/compare/*`, `src/dialogs/*`, `src/branches/*` | feature UIs |

## Conventions
- Run Git through the methods of `repo()` from `store.ts` (`repo().log(...)`); a new command is a new `Repo` method that checks
  its refs with `assertRef`. Use
  `runTask("Pushing", async () => ...)` for user operations: it shows progress, turns errors into
  error balloons and refreshes state afterwards.
- After an operation that may leave conflicts (merge, rebase, cherry-pick, revert, stash pop,
  pull), check the result (`code !== 0`) and, if `status.files` has `kind === "conflict"`, call
  `actions.resolveConflicts()` (JetBrains opens the Conflicts dialog automatically).
- Success/failure feedback = `notify({type, title, message, actions})`, worded like JetBrains
  (e.g. "Pushed 2 commits to origin/main", "Checked out new branch feature from main").
- Menus: build `MenuItem[]` (`"-"` separator, `{text, shortcut, icon, disabled, checked, children, action}`).
  Use exactly the JetBrains texts and order from the spec. Disabled-but-visible where JetBrains disables.
- Diffs: `openDiff([{title: path, left: {rev, path, label}, right: {rev, path, label}}, ...], index)`.
  Pass the whole list of files in the change set as the chain so Alt+Shift+Left/Right walk files.
  For a commit `c`: left = `c.parents[0]` (or `EMPTY` for added / root), right = `c.hash`
  (or `EMPTY` for deleted); renamed files use `orig` on the left.
- Keep components self-contained; style with existing CSS classes (`toolwindow`, `tw-header`,
  `toolbar`, `tbtn`, `tsep`, `list`, `trow`, `dialog` parts `dbody`/`dfooter`, `btn primary`,
  `input`, `check`, `filter-chip`, `search`, `st-<kind>`). Add new CSS at the end of
  `src/styles/app.css` in a section headed with your area name.
- Don't add npm dependencies.
- TypeScript strict; `npx tsc --noEmit` must pass for your files.
- `npm test` (`tests/`) runs the git layer against real git in temporary repositories; add a case for every fix there.
  `tests/structure.test.mjs` checks the source: no import cycles, hooks before any `return`, git only through the git layer,
  font sizes only as `var(--fs-…)`.
- Text goes to working files only through `saveText` (`src/editor/saving.ts`): it queues writes per file and asks
  when the file changed on disk. Files with `utf8: false` must never be written back.
- Tabs are closed for the user with `requestCloseTab`; a tab with unsaved work registers `setCloseGuard`.
