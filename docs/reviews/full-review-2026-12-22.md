# Full review, 2026-12-22

Scope: the whole code base (82 TS files, 16.2k lines; 0.6k lines of Rust) including the uncommitted macOS work.
**Status (same day):** everything (A-F) is fixed. Not checked on a real Mac: B6, B7, the Keychain, ending a process tree.
Found and fixed while checking C-F: in the merge tool, Ignore on one side threw away what was taken from the other;
the Conflicts and Unstash dialogs could not be closed with Escape; overlapping buttons in the Stash tab; unreadable dark
labels in the pull request list; no word about uncommitted changes that git sets aside during a merge with conflicts.
Found and fixed on the way: an endless render loop in the Commit tab with no changes, no padding in the merge
tool's button bar, a false "added" marker on the empty last line in the editor. A5, A6 and A9 were then
checked in the running app; B5-B7 are still checked by code only (B6 and B7 need a Mac).

"Reproduced" = seen in a temporary repository or in the running app. "By code" = read, not run.

## A. Data loss and wrong results

| # | Where | Problem | Checked |
|---|---|---|---|
| A1 | `src/project/ProjectView.tsx` `newEntry` | New > File with the name of an existing file empties that file; no existence check | Reproduced |
| A2 | `src-tauri/src/lib.rs` `read_text_file`, `FileEditor.saveEntry` | Files that are not UTF-8 (e.g. windows-1251) are decoded lossily; any edit saves every non-ASCII byte as U+FFFD. Editable diff and merge use the same read/write path. A UTF-8 BOM is dropped on save | Reproduced (editor) |
| A3 | `src/editor/EditorArea.tsx`, `MergeTool.tsx` | Only the active tab is mounted, and the merge result lives in the component: switching to another tab and back discards all manual conflict resolution | Reproduced |
| A4 | `src/editor/DiffViewer.tsx` (400 ms save timer) | An edit in a diff made less than 400 ms before closing or switching file is lost; write errors are not reported | Reproduced |
| A5 | `src/actions/gitActions.tsx` `pushEntry` | Rejected push of a branch that is not checked out: "Merge"/"Rebase" pulls the remote branch into the *current* branch | By code |
| A6 | `src/dialogs/PushDialog.tsx` | Push also pushes every other local branch that is ahead; there are no checkboxes, and Force Push applies to all of them | By code |
| A7 | `src/git/repo.ts` `commit` (amend) | Amend with nothing checked commits everything staged, not just the message (`--only` is missing) | Reproduced (git) |
| A8 | `gitActions.tsx` `autosquash` | Fixup / Squash Into with staged changes rebases over merge commits and flattens them silently; the dialog path has a check, this one does not | Reproduced (git) |
| A9 | `src/editor/FileEditor.tsx` | Auto-save on blur overwrites a file changed on disk meanwhile (e.g. by an agent) without asking | By code |

## B. Broken functions

| # | Where | Problem | Checked |
|---|---|---|---|
| B1 | `Repo.commit` | Committing a file removed by `git rm` or renamed by `git mv` fails: "pathspec did not match any files" | Reproduced |
| B2 | `Repo.log`, `outgoing`, `diffFiles` | A branch named like a file or folder: "ambiguous argument". The Log shows an error; Push shows "No commits to push". Revisions must be followed by `--` | Reproduced |
| B3 | `Repo.commit` | Commit from the Commit tab fails during a merge ("cannot do a partial commit during a merge"); only Continue works | Reproduced (git) |
| B4 | `FileEditor.tsx` `models` | "Show Current Revision" keeps showing the old text after a new commit: models are cached by the name `HEAD` and never disposed (`disposeModel` is never called), which also leaks memory | Reproduced |
| B5 | `src/store.ts` `refreshAll` | A refresh already running is reused, so the result of a finished operation may appear only with the next poll (up to 4 s) | By code |
| B6 | `lib.rs` `adopt_login_shell_path` | After the 5 s timeout `read_to_string` can still block forever if a background process started by the shell profile keeps the pipe: the app would not start on macOS | By code |
| B7 | `lib.rs` `run_proc` | On macOS/Linux a timeout or cancel kills only the direct child, not its children | By code |

## C. Architecture

- C1. Two git layers. `Repo` is the intended one, but `gitActions.tsx` and 10 other files build 40 raw git commands. Hence ten unused `Repo` methods that repeat what the actions do, and `assertRef` is bypassed.
- C2. No automated tests. The git layer and parsers are pure enough to test against temporary repositories; B1-B3, A7 and A8 would have been caught.
- C3. Security: `csp: null` while the page can run any program (`proc_run`) and shows HTML from pull requests, relying on GitHub's sanitizing alone. A CSP is the cheap second barrier. A hand-entered GitHub token is stored in plain text in localStorage.
- C4. `gitActions.tsx` (1227 lines) mixes operations, menus and shortcuts; an import cycle of 8 modules goes through it. Splitting operations from menus removes it. A second, small cycle: `ExplainStatus` <-> `SettingsDialog`.
- C5. Git tasks cannot be cancelled and have no timeout; while one hangs, polling stops as well.
- C6. The dev bridge in `vite.config.ts` reimplements the Rust commands; differences (encoding, limits) are not checked by anything.

Good: thin native side, one place for running git, menus and shortcuts by registry, PR and AI code separated from git, no unused npm packages.

## D. Duplicates

- D1. Copy-command block: `ExplainStatus.tsx:13` and `GitMissing.tsx:8` (identical).
- D2. Splitting `remote/branch`: `remoteOf`, `splitTarget`, and three plain `split("/")` in `repo.ts`/`gitActions.tsx`, which are wrong for remotes with a slash in the name.
- D3. Patch dialog: `CommitTab.tsx` `PatchBody` and `SimpleDialogs.tsx` `showPatchDialog`.
- D4. Commit tables: `FileHistoryTab.tsx` has its own next to `log/CommitTable.tsx`; list keyboard navigation is written separately in `Tree`, `CommitTable` and `FileHistoryTab`.
- D5. Dialog footers: `dialogs/common.tsx` `Footer` exists but is not used; about 20 dialogs write the markup by hand.

Copied blocks of 6+ lines: only 8 in the whole code base.

## E. Unused code

- Functions/types: `localBranches` (store), `Footer` (dialogs/common), `getOpenModel`, `disposeModel` (needed for B4), `EditorHandle` (FileEditor), `showChainDiff` (log/diffUtil), `getStatusKind` (ProjectView).
- `Repo` methods: `rebasingBranch`, `checkoutRemote`, `checkoutDetached`, `deleteBranch`, `createTag`, `merge`, `rebase`, `unstage`, `mergeFileText`, `isAncestor`.
- Unused imports or variables in 16 places (11 are `React`); CSS variables `--diff-inserted`, `--diff-modified`, `--diff-conflict` (the merge tool repeats their colours as literals).
- About 45 exports are used only in their own file; harmless.
- Turn on `noUnusedLocals` in `tsconfig.json` so that this does not return.

## F. UI design

- F1. Log: rows are wider than the table (`.log-row { min-width: max-content }`), so Author and Date do not line up with their headers when the subject is long, and a horizontal scrollbar appears. The subject should be cut with an ellipsis. Reproduced.
- F2. Log: the Date column is too narrow; the time is always cut ("11/16/2026, 03:5…").
- F3. Dialogs and notifications use emoji as icons (❓ ⚠️ ⛔), which look different on Windows and macOS; SVG icons are already bundled.
- F4. Secondary text `--text-dim` has a contrast of 2.9:1 on panels (4.5:1 recommended).
- F5. 13 font sizes, including 10.5 / 11.5 / 12.5 / 13.5 px, and the AI purple written as a literal in many places instead of a variable.
- F6. "Open Project" dialog: the main button is in the middle, on both systems.
- F7. No ARIA roles or labels at all: screen readers cannot use the app.
