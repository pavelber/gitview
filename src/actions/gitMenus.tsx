// The "Git" main menu, the VCS popups, git context menus and keyboard shortcuts; connects the git
// actions with the windows they open.
import { getState } from "../store";
import { showMenu, type MenuItem } from "../ui/overlays";
import { showGitTab, wbState } from "../workbench";
import type { Rect } from "../dialogs/common";
import { openSettings } from "../settings/SettingsDialog";
import { openBranchesPopup } from "../branches/BranchesPopup";
import { showFileHistory as openFileHistory } from "../history/FileHistoryTab";
import { showCompareBranches, showDiffWithWorkingTree } from "../compare/CompareBranches";
import { showRepositoryAtRevision } from "../compare/RepoAtRevision";
import { showConflictsDialog } from "../dialogs/ConflictsDialog";
import { showInteractiveRebaseDialog } from "../dialogs/InteractiveRebaseDialog";
import { actions, recentItems } from "./gitActions";
import { registerCommand, registerMenu, registerShortcut } from "./registry";
import { views, type Views } from "./views";

const {
  pushDialog,
  pullDialog,
  mergeDialog,
  rebaseDialog,
  continueOperation,
  abortOperation,
  skipRebase,
  newBranchDialog,
  newTagDialog,
  resetCurrentBranchToHere,
  stashDialog,
  unstashDialog,
  cloneDialog,
  commitDialog,
  addPaths,
  addToGitignore,
  annotate,
  compareWithSameVersion,
  compareWithRevision,
  compareWithBranch,
  showFileHistory,
  showCurrentRevision,
  rollbackDialog,
  compareWithStaged,
  resolveConflicts,
  updateProject,
  createPatchFromLocalChanges,
  applyPatchDialog,
  applyPatchFromClipboard,
  openFolder,
  fetch: fetchAction,
  manageRemotes: showRemotesDialog,
} = actions;
const hasRepo = () => !!getState().repo;

// ------------------------------------------------------------------ menus

const activeFilePath = (): string | null => {
  const w = wbState();
  const t = w.tabs.find((x) => x.id === w.active);
  return t && t.kind === "file" && !t.readOnlyRev ? t.path : null;
};

/** The "GitRepositoryActions" group (Push, Pull, Fetch, Merge, Rebase, Branches, ... Clone, in-progress ops). */
function repositoryItems(): MenuItem[] {
  const op = getState().status?.operation ?? null;
  return [
    { text: "Push...", icon: "push", shortcut: "Ctrl+Shift+K", action: () => pushDialog() },
    { text: "Pull...", action: pullDialog },
    { text: "Fetch", icon: "fetch", action: fetchAction },
    "-",
    { text: "Merge...", icon: "merge", action: mergeDialog },
    {
      text: "Merge",
      icon: "merge",
      children: [
        { text: "Commit Merge", disabled: op !== "merge", action: continueOperation },
        { text: "Abort Merge", disabled: op !== "merge", action: abortOperation },
      ],
    },
    { text: "Rebase...", action: rebaseDialog },
    {
      text: "Rebase",
      children: [
        { text: "Abort Rebase", disabled: op !== "rebase", action: abortOperation },
        { text: "Continue Rebase", disabled: op !== "rebase", action: continueOperation },
        { text: "Skip Commit", disabled: op !== "rebase", action: skipRebase },
      ],
    },
    "-",
    { text: "Branches...", icon: "branch", shortcut: "Ctrl+Shift+`", action: () => showBranchesPopup(centerRect()) },
    { text: "New Branch...", icon: "add", shortcut: "Ctrl+Alt+N", action: () => newBranchDialog() },
    { text: "New Tag...", action: () => newTagDialog("HEAD") },
    { text: "Reset HEAD...", action: () => resetCurrentBranchToHere("HEAD") },
    "-",
    { text: "Stash Changes...", action: stashDialog },
    { text: "Unstash Changes...", action: unstashDialog },
    "-",
    { text: "Manage Remotes...", action: () => void showRemotesDialog() },
    { text: "Clone...", action: cloneDialog },
    "-",
    { text: "Abort Revert", disabled: op !== "revert", action: abortOperation },
    { text: "Abort Cherry-Pick", disabled: op !== "cherry-pick", action: abortOperation },
    { text: "Continue Cherry-Pick", disabled: op !== "cherry-pick", action: continueOperation },
  ];
}

/** The "Git.FileActions" group for one or several paths. */
function fileItems(paths: string[], files: string[]): MenuItem[] {
  const one = files.length === 1 && paths.length === 1 ? files[0] : null;
  return [
    { text: "Commit File", action: commitDialog },
    { text: "Add", icon: "add", shortcut: "Ctrl+Alt+A", disabled: !paths.length, action: () => addPaths(paths) },
    { text: "Add to .gitignore", disabled: !paths.length || paths.includes(""), action: () => addToGitignore(paths) },
    "-",
    { text: "Annotate", disabled: !one, action: () => annotate(one!) },
    { text: "Compare with Same Repository Version", icon: "diff", shortcut: "Ctrl+D", disabled: !one, action: () => compareWithSameVersion(one!) },
    { text: "Compare with Revision...", disabled: !one, action: () => compareWithRevision(one!) },
    { text: "Compare with Branch or Tag...", disabled: !one, action: () => compareWithBranch(one!) },
    { text: "Show History", icon: "history", disabled: !one, action: () => showFileHistory(one!) },
  ];
}

/** `Git.ContextMenu` content (spec h). */
function contextGitItems(paths: string[], files: string[]): MenuItem[] {
  const one = files.length === 1 && paths.length === 1 ? files[0] : null;
  return [
    ...fileItems(paths, files),
    "-",
    { text: "Show Current Revision", disabled: !one, action: () => showCurrentRevision(one!) },
    { text: "Rollback...", icon: "rollback", shortcut: "Ctrl+Alt+Z", disabled: !paths.length, action: () => rollbackDialog(paths) },
    "-",
    { text: "Compare with Staged Version", disabled: !one, action: () => compareWithStaged(one!) },
    "-",
    { text: "Resolve Conflicts...", action: resolveConflicts },
    "-",
    ...repositoryItems(),
  ];
}

/** The top-level "Git" menu (spec a). */
function gitMainMenu(): MenuItem[] {
  const f = activeFilePath();
  const file = f ? [f] : [];
  return [
    { text: "Commit...", icon: "commit", shortcut: "Ctrl+K", action: commitDialog },
    { text: "Push...", icon: "push", shortcut: "Ctrl+Shift+K", action: () => pushDialog() },
    { text: "Update Project", icon: "update", shortcut: "Ctrl+T", action: updateProject },
    { text: "Pull...", action: pullDialog },
    { text: "Fetch", icon: "fetch", action: fetchAction },
    "-",
    ...repositoryItems().slice(4, 8),
    { text: "Resolve Conflicts...", action: resolveConflicts },
    "-",
    ...repositoryItems().slice(9, 13),
    "-",
    { text: "Show VCS Log", icon: "toolwindows/vcs", action: () => showGitTab("log") },
    {
      text: "Patch",
      children: [
        { text: "Create Patch from Local Changes...", icon: "patch", action: createPatchFromLocalChanges },
        { text: "Apply Patch...", action: applyPatchDialog },
        { text: "Apply Patch from Clipboard...", action: applyPatchFromClipboard },
      ],
    },
    {
      text: "Uncommitted Changes",
      children: [
        { text: "Stash Changes...", action: stashDialog },
        { text: "Unstash Changes...", action: unstashDialog },
        { text: "Rollback...", icon: "rollback", shortcut: "Ctrl+Alt+Z", action: () => rollbackDialog() },
      ],
    },
    { text: "Current File", disabled: !f, children: fileItems(file, file) },
    "-",
    { text: "Manage Remotes...", action: () => void showRemotesDialog() },
    { text: "Clone...", action: cloneDialog },
    "-",
    { text: "VCS Operations Popup...", shortcut: "Alt+`", action: showVcsOperationsPopup },
    "-",
    ...repositoryItems().slice(-3),
  ];
}

function centerRect(): Rect {
  const x = Math.round(window.innerWidth / 2 - 200);
  return { left: x, right: x + 400, top: 48, bottom: 48 };
}

export function showBranchesPopup(anchor: Rect, fromStatusBar = false): void {
  if (!hasRepo()) return;
  openBranchesPopup(anchor, fromStatusBar);
}

export function showVcsMenu(anchor: Rect): void {
  const git = hasRepo() ? [{ text: "Git", children: gitMainMenu() } as MenuItem] : [];
  showMenu(anchor.left, anchor.bottom + 2, [
    {
      text: "File",
      children: [
        { text: "Open...", action: openFolder },
        { text: "Get from VCS...", action: cloneDialog },
        ...(getState().recent.length ? [{ text: "Recent Projects", children: recentItems().slice(2) } as MenuItem] : []),
        "-",
        { text: "Settings...", shortcut: "Ctrl+Alt+S", action: () => openSettings() },
      ],
    },
    ...git,
  ]);
}

/** "VCS Operations Popup" (Alt+`). */
function showVcsOperationsPopup(): void {
  if (!hasRepo()) return;
  const f = activeFilePath();
  const file = f ? [f] : [];
  const x = Math.round(window.innerWidth / 2 - 130);
  showMenu(x, Math.round(window.innerHeight / 3), [
    { header: "Git" },
    { text: "Add", icon: "add", shortcut: "Ctrl+Alt+A", disabled: !f, action: () => addPaths(file) },
    { text: "Commit...", icon: "commit", shortcut: "Ctrl+K", action: commitDialog },
    { text: "Commit File", disabled: !f, action: commitDialog },
    { text: "Rollback...", icon: "rollback", shortcut: "Ctrl+Alt+Z", action: () => rollbackDialog() },
    "-",
    { text: "Show History", icon: "history", disabled: !f, action: () => showFileHistory(f!) },
    { text: "Annotate", disabled: !f, action: () => annotate(f!) },
    { text: "Compare with Same Repository Version", icon: "diff", shortcut: "Ctrl+D", disabled: !f, action: () => compareWithSameVersion(f!) },
    "-",
    { text: "Git", children: gitMainMenu() },
  ], { minWidth: 260 });
}

// ------------------------------------------------------------------ registration

let initialized = false;

export function initGitActions(): void {
  if (initialized) return;
  initialized = true;
  Object.assign(views, {
    fileHistory: openFileHistory,
    compareBranches: showCompareBranches,
    diffWithWorkingTree: showDiffWithWorkingTree,
    repositoryAtRevision: showRepositoryAtRevision,
    conflicts: showConflictsDialog,
    interactiveRebase: showInteractiveRebaseDialog,
  } satisfies Views);

  const guarded = (fn: () => void) => (): boolean | void => {
    if (!hasRepo() || document.querySelector(".modal-backdrop")) return false;
    fn();
  };
  registerShortcut("Ctrl+K", guarded(() => void commitDialog()));
  registerShortcut("Ctrl+Shift+K", guarded(() => void pushDialog()));
  registerShortcut("Ctrl+T", guarded(() => void updateProject()));
  registerShortcut("Ctrl+Alt+Z", guarded(() => void rollbackDialog()));
  registerShortcut("Ctrl+Alt+N", guarded(() => void newBranchDialog()));
  registerShortcut("Alt+`", guarded(showVcsOperationsPopup));
  registerShortcut("Ctrl+Shift+`", guarded(() => showBranchesPopup(centerRect())));
  registerCommand("open", () => void openFolder());
  registerCommand("clone", () => void cloneDialog());
  registerShortcut("Ctrl+Alt+A", () => {
    const f = activeFilePath();
    if (!f || !hasRepo() || document.querySelector(".modal-backdrop")) return false;
    void addPaths([f]);
  });

  // Project view "Git" submenu (the caller wraps the result in a "Git" item)
  registerMenu("project.git", (ctx: { paths: string[]; files: string[]; isDir: boolean }) => (hasRepo() ? contextGitItems(ctx.paths ?? [], ctx.files ?? []) : []));

  // Editor right-click
  registerMenu("editor.context", (ctx: { path: string; readOnlyRev?: string }) => {
    if (!hasRepo() || !ctx?.path) return [];
    const p = ctx.path;
    return [{ text: "Git", children: ctx.readOnlyRev ? [{ text: "Show History", icon: "history", action: () => showFileHistory(p) }, ...repositoryItems()] : contextGitItems([p], [p]) }];
  });

  // Editor gutter right-click
  registerMenu("editor.gutter", (ctx: { path: string; readOnlyRev?: string }) => {
    if (!hasRepo() || !ctx?.path) return [];
    const p = ctx.path;
    return [
      { text: "Compare with Same Repository Version", icon: "diff", action: () => compareWithSameVersion(p) },
      { text: "Show History", icon: "history", action: () => showFileHistory(p) },
      { text: "Rollback...", icon: "rollback", shortcut: "Ctrl+Alt+Z", action: () => rollbackDialog([p]) },
    ];
  });
}

