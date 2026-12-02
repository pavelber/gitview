# IntelliJ IDEA (New UI, Windows default keymap) - Git integration menus specification

Source: JetBrains/intellij-community master @ `547df7262a` (committed 2026-12-02), sparse clone. Texts from `GitBundle` / `ActionsBundle` / `VcsBundle` / `VcsLogBundle` / `DvcsBundle` / `DiffBundle` `.properties` (mnemonics `_`/`&` stripped; U+2026 shown as `...`). Shortcuts from `platform/platform-resources/src/keymaps/$default.xml` plus `<keyboard-shortcut keymap="$default">` / `use-shortcut-of` in the plugin XMLs (the "Windows" keymap inherits `$default`).

Legend per item: **display text** | `action id` (`cls:X` = action registered without id, id is its class) | `submenu` (popup group) or `group` (inline group, rendered flat in the parent) | `key:` default Windows shortcut | `icon:` path relative to `vendor/intellij-icons/` (New UI `expui` svg; each has `_dark` sibling; `module-icons/...` are module-local New UI icons) | `class:` Java/Kotlin class | `->` behaviour/git command. `--- separator` = menu separator (`"label"` = titled separator). `(inferred)` = not stated in XML/properties, derived from class names/code.

Notes valid everywhere: (1) Items hide/disable themselves in `update()`; the lists below are the superset in registration order. (2) "..." in a text means the action opens a dialog. (3) Group order = XML order with `<add-to-group anchor/relative-to-action>` merged (positions marked `(position inferred)` could not be resolved because the anchor lives in another group).

## a. Git main menu (top-level "Git" menu, New UI main menu)

Structure: `VcsGroups` (popup; text = VCS short name with mnemonic -> **"Git"** when Git is the single active VCS, else generic "VCS"; hidden for untrusted/welcome projects) contains `Vcs.MainMenu` (generic items, **hidden when the VCS has a custom menu, i.e. Git**) and `Git.MainMenu` (**visible only when the single VCS is Git**, class `GitMainMenuActionGroup`). Rendered `Git.MainMenu` (it is registered `<add-to-group group-id="VcsGroups" relative-to-action="Vcs.MainMenu" anchor="after"/>`):

- **Commit...** | `CheckinProject` | key: `Ctrl+K` | icon: `vcs/commit.svg` | class: CommonCheckinProjectAction | -> opens Commit tool window (changelist mode)
- **Commit...** | `Git.Commit.Stage` | key: `Ctrl+K` | icon: `vcs/commit.svg` | class: GitCommitWithStagingAreaAction | -> Commit tool window in staging-area mode; replaces CheckinProject when the staging area is enabled (Ctrl+K)
- **Push...** | `Vcs.Push` | key: `Ctrl+Shift+K` | icon: `vcs/push.svg` | class: VcsPushAction | -> Push dialog -> `git push` (force option in dialog)
- **Update Project** | `Vcs.UpdateProject` | key: `Ctrl+T` | icon: `vcs/update.svg` | class: CommonUpdateProjectAction | -> `git fetch` + merge/rebase per "Update method" setting (Ctrl+T)
- **Pull...** | `Git.Pull` | class: GitPull | -> Pull dialog -> `git pull [--rebase|--no-ff|--ff-only|--squash] <remote> <branch>`
- **Fetch** | `Git.Fetch` | icon: `vcs/fetch.svg` | class: GitFetch | -> `git fetch` (all remotes of repo)
- **Unshallow repository** | `Git.Unshallow` | class: GitUnshallowRepositoryAction | -> `git fetch --unshallow` (only shown for shallow repos, inferred)
- --- separator
- **Merge...** | `Git.Merge` | icon: `vcs/merge.svg` | class: GitMerge | -> Merge dialog -> `git merge <branch>` (--no-ff/--ff-only/--squash/-m)
- **Merge** | `Git.MainMenu.MergeActions` | group | icon: `vcs/merge.svg` | -> only enabled while a merge is in progress
  - **Commit Merge** | `Git.Merge.Commit` | class: GitMergeCommitAction | -> finishes in-progress merge (`git commit`)
  - **Abort Merge** | `Git.Merge.Abort` | class: GitAbortOperationAction$Merge | -> `git merge --abort`
- **Rebase...** | `Git.Rebase` | class: GitRebase | -> Rebase dialog -> `git rebase [--onto] [-i]`
- **Rebase** | `Git.MainMenu.RebaseActions` | submenu
  - **Abort Rebase** | `Git.Rebase.Abort` | class: GitRebaseAbort | -> `git rebase --abort`
  - **Continue Rebase** | `Git.Rebase.Continue` | class: GitRebaseContinue | -> `git rebase --continue`
  - **Skip Commit** | `Git.Rebase.Skip` | class: GitRebaseSkip | -> `git rebase --skip`
- **Resolve Conflicts...** | `Git.ResolveConflicts` | class: GitResolveConflictsAction | -> opens "Conflicts" dialog (see section m)
- **Revert Resolved** | `Git.RevertResolved` | icon: `vcs/revert.svg` | class: GitRevertResolvedAction | -> puts resolved files back into conflicted state (inferred `git checkout --merge`)
- --- separator
- **Branches...** | `Git.Branches` | key: `Ctrl+Shift+Backquote` | icon: `general/vcs.svg` | class: GitBranchesAction | -> opens the Branches popup (section e)
- **New Branch...** | `Git.CreateNewBranch` | key: `Ctrl+Alt+N` | icon: `general/add.svg` | class: GitCreateNewBranchAction | -> New Branch dialog -> `git checkout -b <name>` / `git branch <name>`
- **New Tag...** | `Git.Tag` | class: GitTag | -> New Tag dialog -> `git tag [-a -m]`
- **Reset HEAD...** | `Git.Reset` | class: GitResetHead | -> Reset HEAD dialog -> `git reset --soft|--mixed|--hard|--keep <rev>`
- --- separator
- **New Worktree...** | `Git.CreateNewWorkingTree` | class: GitCreateWorkingTreeAction | -> `git worktree add`
- **Worktrees...** | `Git.Show.WorkingTrees` | icon: `module-icons/git4idea/worktree.svg` | class: ShowWorkingTreesAction | -> opens Worktrees tab (`git worktree list`)
- --- separator
- **Show VCS Log** | `Vcs.Show.Log` | icon: `toolwindows/vcs.svg` | class: VcsShowLogAction | -> activates Git tool window Log tab
- **Patch** | `Patch.MainMenu` | submenu
  - **Create Patch from Local Changes...** | `ChangesView.CreatePatch` | icon: `vcs/patch.svg` | class: CreatePatchAction
  - **Apply Patch...** | `ChangesView.ApplyPatch` | class: ApplyPatchAction
  - **Apply Patch from Clipboard...** | `ChangesView.ApplyPatchFromClipboard` | class: ApplyPatchFromClipboardAction
- **Uncommitted Changes** | `Git.MainMenu.LocalChanges` | submenu
  - **Shelve Changes...** | `ChangesView.Shelve` | icon: `vcs/shelve.svg` | class: ShelveChangesAction | -> IDE-side shelf (not a git feature)
  - **Show Shelf** | `Vcs.Show.Shelf` | class: VcsShowShelfAction
  - **Show Git Stash** | `Git.Show.Stash` | class: GitShowStashTabAction | -> opens Stash tab (section l)
  - **Stash Changes...** | `Git.Stash` | class: GitStash | -> Stash dialog -> `git stash push [-u] [--keep-index] [-m]`
  - **Unstash Changes...** | `Git.Unstash` | class: GitUnstash | -> Unstash dialog -> `git stash pop|apply|branch`
  - **Rollback...** | `ChangesView.Revert` | key: `Ctrl+Alt+Z` | icon: `vcs/revert.svg` | class: RollbackAction
  - **Show UML Diff (diagram plugin; Ultimate only, inferred)** | `Vcs.UmlDiff` | group
- **Current File** | `Git.MainMenu.FileActions` | submenu
  - **(inline group)** | `Git.FileActions` | group
    - **Commit File** | `CheckinFiles` | class: CommonCheckinFilesAction | -> commit selected file(s)
    - **Add** | `Git.Add` | key: `Ctrl+Alt+A` | icon: `general/add.svg` | class: ScheduleForAdditionWithIgnoredFilesConfirmationAction | -> `git add -- <files>`
    - **Add to .gitignore** | `Git.Ignore.File` | group
    - --- separator
    - **Annotate** | `Annotate` | class: AnnotateToggleAction | -> toggle gutter blame (`git blame --porcelain`, options: -w, -M, -C)
    - **Compare with Same Repository Version** | `Compare.SameVersion` | key: `Ctrl+D` | icon: `vcs/diff.svg` | class: CompareWithTheSameVersionAction | -> diff working copy vs HEAD (`git show HEAD:<path>`)
    - **Compare with Revision...** | `Compare.Selected` | class: CompareWithSelectedRevisionAction | -> popup of file revisions (`git log --follow`), then diff
    - **Compare with Branch or Tag...** | `Git.CompareWithBranch` | class: GitCompareWithRefAction | -> ref chooser then diff file vs ref
    - **Show History** | `Vcs.ShowTabbedFileHistory` | icon: `general/history.svg` | class: TabbedShowHistoryAction | -> File History tab (`git log --follow -- <path>`)
    - **Show History for Selection...** | `Vcs.ShowHistoryForBlock` | class: SelectedBlockHistoryAction | -> `git log -L <start>,<end>:<path>`
- --- separator
- **Manage Remotes...** | `Git.Configure.Remotes` | class: GitConfigureRemotesAction | -> remotes dialog (`git remote add|set-url|remove`)
- **Clone...** | `Git.Clone` | class: GitCloneAction | -> `git clone` dialog
- --- separator
- **VCS Operations Popup...** | `Vcs.QuickListPopupAction` | key: `Alt+Backquote` | class: VcsQuickListPopupAction
- --- separator
- **Abort Revert** | `Git.Revert.Abort` | class: GitAbortOperationAction$Revert | -> `git revert --abort`
- **Continue Cherry-Pick** | `Git.CherryPick.Continue` | class: GitCherryPickContinueAction | -> `git cherry-pick --continue`
- **Abort Cherry-Pick** | `Git.CherryPick.Abort` | class: GitAbortOperationAction$CherryPick | -> `git cherry-pick --abort`

Generic `Vcs.MainMenu` (shown only when no VCS / non-custom-menu VCS; for a project without Git):

- **Enable Version Control Integration...** | `Start.Use.Vcs` | class: StartUseVcsAction
- --- separator
- **VCS Group** | `VcsGlobalGroup` | group
  - **VCS Operations Popup...** | `Vcs.QuickListPopupAction` | key: `Alt+Backquote` | class: VcsQuickListPopupAction
  - **Commit...** | `CheckinProject` | key: `Ctrl+K` | icon: `vcs/commit.svg` | class: CommonCheckinProjectAction | -> opens Commit tool window (changelist mode)
  - **Toggle Commit UI...** | `ChangesView.ToggleCommitUi` | key: `Ctrl+K` | icon: `vcs/commit.svg` | class: ToggleChangesViewCommitUiAction
  - **Update Project** | `Vcs.UpdateProject` | key: `Ctrl+T` | icon: `vcs/update.svg` | class: CommonUpdateProjectAction | -> `git fetch` + merge/rebase per "Update method" setting (Ctrl+T)
  - **Integrate Project** | `Vcs.IntegrateProject` | class: CommonIntegrateProjectAction
  - **Refresh** | `ChangesView.Refresh` | icon: `general/refresh.svg` | class: RefreshAction
  - --- separator
  - **(inline group, VCS specific)** | `Vcs.Specific` | group
  - **Git** | `Git.Menu` | submenu
    - **(inline group)** | `Git.FileActions` | group
    - --- separator
    - **Rollback...** | `ChangesView.Revert` | key: `Ctrl+Alt+Z` | icon: `vcs/revert.svg` | class: RollbackAction
    - --- separator
    - **(inline group)** | `GitRepositoryActions` | group
  - --- separator
  - **Create Patch from Local Changes...** | `ChangesView.CreatePatch` | icon: `vcs/patch.svg` | class: CreatePatchAction
  - **Apply Patch...** | `ChangesView.ApplyPatch` | class: ApplyPatchAction
  - **Apply Patch from Clipboard...** | `ChangesView.ApplyPatchFromClipboard` | class: ApplyPatchFromClipboardAction
  - **Shelve Changes...** | `ChangesView.Shelve` | icon: `vcs/shelve.svg` | class: ShelveChangesAction | -> IDE-side shelf (not a git feature)
- --- separator
- **Get from Version Control...** | `Vcs.VcsClone` | class: GetFromVersionControlAction
- **Browse VCS Repository** | `Vcs.Browse` | submenu
  - **Open External Git Repository Log...** | `Git.Log` | class: GitShowExternalLogAction
- --- separator
- **Import into Version Control** | `Vcs.Import` | group
  - **Create Git Repository...** | `Git.Init` | class: GitInit

Git.FileActions subgroup text in this menu is dynamic: "Current File" (editor focused or no selection), else "Selected File(s)" / "Selected Directory/Directories" (`GitFileActionGroup`). The "Git" submenu used in context menus is `Git.ContextMenu` (section h). Shortcut for the generic "VCS Operations Popup" is Alt+Backquote (the ` key) (`Vcs.QuickListPopupAction`), which lists `Vcs.Operations.Popup` (items: VCS-name separator, Add to VCS, Commit..., Toggle Commit UI..., Commit File, Rollback..., ---, Show History, Annotate, Compare with Same Repository Version, ---, VCS providers, ---, Annotate operations popup).

## b. Git Log commit-row context menu (`Vcs.Log.ContextMenu` + Git groups)

Assembled order (Git groups are added with `add-to-group` before `Vcs.Log.CompareRevisions` / `Vcs.Log.GoToChild`; `Dvcs.Log.ContextMenu` after Create Patch; Maximize Commit Message is `internal`, hidden normally):

- **Copy Revision Number** | `Vcs.CopyRevisionNumberAction` | key: `Ctrl+Alt+Shift+C` | icon: `general/copy.svg` | class: CopyRevisionNumberAction | -> copies full commit hash
- **Maximize Commit Message** | `Vcs.Log.MaximizeCommitMessage` | icon: `inline/expand.svg` | class: MaximizeCommitMessageAction
- **Create Patch...** | `ChangesView.CreatePatchFromChanges` | icon: `vcs/patch.svg` | class: CreatePatchFromChangesAction$Dialog
- **(inline group)** | `Dvcs.Log.ContextMenu` | group
  - **Cherry-Pick** | `Vcs.CherryPick` | icon: `module-icons/dvcs/cherryPick.svg` | class: VcsCherryPickAction | -> `git cherry-pick <sha>...` (also on log toolbar)
- --- separator
- **(inline group)** | `Git.Log.ContextMenu.CheckoutBrowse` | group
  - **Checkout** | `Git.CheckoutGroup` | group
  - **Show Repository at Revision** | `Git.BrowseRepoAtRevision` | class: GitBrowseRepoAtRevisionAction | -> read-only repository tree at the commit (`git ls-tree` / `git show`)
- **Compare Versions** | `Vcs.Log.CompareRevisions` | icon: `vcs/diff.svg` | class: CompareRevisionsFromLogAction | -> diff between two selected commits
- **Compare with Local** | `Vcs.ShowDiffWithLocal` | class: ShowDiffAfterWithLocalAction | -> diff commit version vs working copy
- --- separator
- **(inline group)** | `Git.Log.ContextMenu` | group
  - **Reset Current Branch to Here...** | `Git.Reset.In.Log` | icon: `vcs/revert.svg` | class: GitResetAction | -> Reset dialog on commit -> `git reset --soft|--mixed|--hard|--keep <sha>`
  - **Revert Commit** | `Git.Revert.In.Log` | class: GitRevertAction | -> `git revert <sha>`
  - **Undo Commit...** | `Git.Uncommit` | class: GitUncommitAction | -> undo top unpushed commit(s), keep changes (inferred `git reset --soft`)
  - --- separator
  - **Edit Commit Message...** | `Git.Reword.Commit` | key: `F2, Shift+F6` | class: GitRewordAction | -> edit message: amend (HEAD) or reword via in-memory rebase (inferred)
  - **Fixup...** | `Git.Fixup.To.Commit` | class: GitCommitFixupBySubjectAction | -> fixup selected commit into target (rebase --autosquash style, inferred)
  - **Squash Into...** | `Git.Squash.Into.Commit` | class: GitCommitSquashBySubjectAction | -> squash selected commit into target (inferred)
  - **Drop Commits** | `Git.Drop.Commits` | class: GitDropLogAction | -> drop commits (interactive-rebase drop, in-memory)
  - **Squash Commits...** | `Git.Squash.Commits` | class: GitSquashLogAction | -> squash selected commits into one (in-memory interactive rebase)
  - **Interactively Rebase from Here...** | `Git.Interactive.Rebase` | class: GitInteractiveRebaseAction | -> `git rebase -i <sha>^` with IDE todo-editor
  - **Push All up to Here...** | `Git.PushUpToCommit` | class: GitPushUpToCommitAction | -> Push dialog limited up to selected commit
  - **Add Commits to Remote Branch...** | `Git.AddCommitToRemoteBranch` | class: GitAddCommitToRemoteBranchAction | -> push selected commit(s) to an existing remote branch (`git push <remote> <sha>:<branch>`, inferred)
  - **Push Selected Commits...** | `Git.PushSelectedCommits` | class: GitPushSelectedCommitsAction | -> push only selected commits (inferred)
  - --- separator
  - **Branches / Tags  (dynamic: per ref label on the commit; see note below)** | `Git.BranchOperationGroup` | group
  - **New Branch...** | `Git.CreateNewBranch.FromCommit` | key: `Ctrl+Alt+N` | class: GitCreateNewBranchFromCommitAction | -> `git checkout -b <name> <sha>`
  - **New Tag...** | `Git.CreateNewTag` | class: GitCreateTagAction | -> `git tag <name> <sha>`
  - --- separator
- **Go to Child Commit** | `Vcs.Log.GoToChild` | key: `Left` | class: GoToChildRowAction
- **Go to Parent Commit** | `Vcs.Log.GoToParent` | key: `Right` | class: GoToParentRowAction
- --- separator
- **(inline group contributed by Git hosting plugins: "Open on GitHub/GitLab" etc.)** | `Git.Hosting.Open.In.Browser.Group` | group

Checkout submenu (`Git.CheckoutGroup`, class `GitCheckoutActionGroup`, text "Checkout") is dynamic: if the commit has ref labels it is a popup with one item per ref name (e.g. `main`, `origin/main`) followed by "Revision <short hash>"; with no refs it is a plain item "Checkout Revision <short hash>" (keys `git.log.action.checkout.revision.short/full.text`). Next item `Git.BrowseRepoAtRevision` "Show Repository at Revision". Ref-label groups inside `Git.BranchOperationGroup` expand to the single-ref action list in section d (`Git.Branch`). Visibility notes (inferred): Undo Commit only for top unpushed commit; Edit Commit Message / Fixup / Squash / Drop / Interactive Rebase need the commit reachable from HEAD and unpushed (or non-protected); Push-related items need a remote.

Ref-label (branch/tag chip in the log table) right-click shows the single-ref action group `Git.Branch` (section d).

## c. Git Log toolbar and View Options ("eye") menu

Toolbar built in `VcsLogComponents.createActionsToolbar` (row, left to right; place `ActionPlaces.VCS_LOG_TOOLBAR_PLACE`):

1. Text filter field (empty text "Text or hash"; its gear/settings group `Vcs.Log.TextFilterSettings` = toggles **Regex** (`Vcs.Log.EnableFilterByRegexAction`, icon `inline/regex.svg`) and **Match Case** (`Vcs.Log.MatchCaseAction`, icon `inline/matchCase.svg`); focus shortcut `Vcs.Log.FocusTextFilter` Ctrl+L).
2. Filter popup buttons (class `VcsLogClassicFilterUi.createActionGroup`, order): **Branch** (action text "Filter by Branch"), **User** ("Filter by User"), **Date** ("Filter by Date"), **Paths** ("Filter by Paths"), **Graph Options** (`Vcs.Log.GraphOptionsGroup`-like popup, text "Graph Options"). Each button shows its current value, e.g. `Branch: All`.
3. separator, then group `Vcs.Log.Toolbar.Internal` (internal only: Open New Git Log Editor Tab).
4. Right corner toolbar (`Vcs.Log.Toolbar.RightCorner`), left to right:

- **Resume Indexing** | `Vcs.Log.ResumeIndexing` | icon: `progress/resume.svg` | class: ResumeIndexingAction
- **Refresh** | `Vcs.Log.Refresh` | key: `Ctrl+F5` | icon: `general/refresh.svg` | class: RefreshLogAction
- **(extension group)** | `Vcs.Log.Toolbar` | group
  - **(inline group)** | `Dvcs.Log.Toolbar` | group
    - **Cherry-Pick** | `Vcs.CherryPick` | icon: `module-icons/dvcs/cherryPick.svg` | class: VcsCherryPickAction | -> `git cherry-pick <sha>...` (also on log toolbar)
- **View Options** | `Vcs.Log.PresentationSettings` | submenu | icon: `general/show.svg`
  - --- separator "Show"
  - **Root Names** | `Vcs.Log.ShowRootsColumnAction` | class: ShowRootsColumnAction
  - **Compact References View** | `Vcs.Log.CompactReferencesView` | class: CompactReferencesViewAction
  - **Tag Names** | `Vcs.Log.ShowTagNames` | class: ShowTagNamesAction
  - **Long Edges** | `Vcs.Log.ShowLongEdges` | class: ShowLongEdgesAction
  - **Commit Timestamp** | `Vcs.Log.PreferCommitDate` | class: PreferCommitDateAction
  - **References on the Left** | `Vcs.Log.AlignLabels` | class: AlignLabelsAction
  - **Columns** | `Vcs.Log.ToggleColumns` | group
  - --- separator
  - **(inline group; separator "Highlight" + toggles: My Commits, Merge Commits, Current Branch, Indexed Commits; Git adds Not Cherry-Picked Commits)** | `Vcs.Log.HighlightersActionGroup` | group
  - **(inline group)** | `Git.Log.Toolbar` | group
    - **Not Cherry-Picked Commits** | `Git.Log.HighlightCherryPickedCommits` | class: HighlightCherryPickedCommitsAction | -> toggle: dim commits already cherry-picked to current branch
- **Go To Hash/Branch/Tag** | `Vcs.Log.GoToRef` | key: `Ctrl+F, Alt+F3` | icon: `general/search.svg` | class: GoToHashOrRefAction

Graph Options popup (`VcsLogGraphOptionsChooserGroup`, popup; items built in code): separator "Sort" -> radio **Topologically** / **By Commit Date** (`graph.sort.standard` / `graph.sort.off`); separator "Options" -> **Linearize Merges** (only if BEK available), **First Parent**, **No Merges** (`NoMergesFilterAction`); then group `Vcs.Log.BranchActionsGroup` with separator "Branch Actions" -> **Collapse Linear Branches** (`Vcs.Log.CollapseAll`), **Expand Linear Branches** (`Vcs.Log.ExpandAll`) (+ Collapse/Expand Merges in newer builds).

Columns submenu (`Vcs.Log.ToggleColumns`, text "Columns") lists toggles for: Author, Date, Hash (Subject mandatory; Git adds none) (inferred from `VcsLogBundle` `vcs.log.column.*`).

Log tool-window tab actions (`Vcs.Log.ToolWindow.TabActions`, shown as `+` and dropdown in the Git tool window tab row):

- **Open New Git Log Tab** | `Vcs.Log.OpenAnotherTab` | icon: `general/add.svg` | class: OpenAnotherLogTabAction$InToolWindow
- **(dropdown arrow)** | `Vcs.Log.ToolWindow.TabActions.DropDown` | submenu | icon: `general/chevronDownLarge.svg`
  - **Open New Git Log Editor Tab** | `Vcs.Log.OpenAnotherTabInEditor` | icon: `general/openNewTab.svg` | class: OpenAnotherLogTabAction$InEditor
  - **Show History** | `Vcs.ShowTabbedFileHistory` | icon: `general/history.svg` | class: TabbedShowHistoryAction | -> File History tab (`git log --follow -- <path>`)
  - **Show VCS Console Tab** | `Vcs.ShowConsoleTab` | class: ShowVcsConsoleTabAction
  - **Worktrees...** | `Git.Show.WorkingTrees` | icon: `module-icons/git4idea/worktree.svg` | class: ShowWorkingTreesAction | -> opens Worktrees tab (`git worktree list`)
  - **Open External Git Repository Log...** | `Git.Log` | class: GitShowExternalLogAction
  - --- separator
  - **Settings** | `Vcs.Log.ShowSettingsAction` | class: VcsLogShowSettingsAction

Log layout actions (also in changes-browser View Options, section f): `Vcs.Log.ShowDetailsAction` "Show Details", `Vcs.Log.ShowDiffPreview` "Show Diff Preview", `Vcs.Log.Diff.Preview.Location` submenu (Bottom/Right). Other log keymap actions: `Vcs.Log.ShowTooltip` Ctrl+Q ("Show Commit Tooltip"), `Vcs.Log.GoToParent` Right, `Vcs.Log.GoToChild` Left.

## d. Log "Branches" pane (left tree in Git Log)

Toolbar (vertical, place `Git.Log.Branches`; `BranchesInGitLogUiFactoryProvider` + `BranchesDashboardTreeComponent.createActionGroup`), top to bottom:

1. **Hide Git Branches** (`Git.Log.Hide.Branches`, icon `general/chevronLeft.svg` = AllIcons.Actions.ArrowCollapse; the collapsed-state stripe button is "Branches" with icon AllIcons.Actions.ArrowExpand)
2. --- separator
3. **New Branch** (`Git.New.Branch.In.Log`, `BranchesDashboardActions$NewBranchAction`; text "New Branch", key Ctrl+Alt+N via keymap, icon `general/add.svg`)
4. **Update Selected** (`UpdateSelectedBranchAction`; fetch+merge/rebase of selected local branches)
5. **Delete Branch** / **Delete Branches** (`DeleteBranchAction`; plain "Delete" when selection includes tags; no icon)
6. **Compare with Current** (`ShowBranchDiffAction`, "Compare with Current")
7. **Show My Branches** (toggle, `ShowMyBranchesAction`, icon `general/search.svg` = AllIcons.Actions.Find)
8. **Fetch** (`Git.Fetch`, icon `vcs/fetch.svg`)
9. **Mark/Unmark As Favorite** (`ToggleFavoriteAction`, icon `nodes/star.svg`/`nodes/starEmpty.svg` = AllIcons.Nodes.Favorite)
10. **Navigate Log to Selected Branch Head** (`Git.Log.Branches.Navigate.Log.To.Selected.Branch`, key Alt+F1 (use-shortcut-of SelectIn), icon `general/locate.svg`)
11. group `Git.Log.Branches.Toolbar.Actions` (empty extension point)
12. --- separator
13. **Branches Pane Settings** popup (`Git.Log.Branches.Settings`, icon `general/settings.svg` = AllIcons.General.GearPlain):

- --- separator "On Single Click"
- **Update Branch Filter** | `Git.Log.Branches.Change.Branch.Filter.On.Selection` | class: BranchesDashboardActions$ChangeBranchFilterAction
- **Navigate Log to Branch Head** | `Git.Log.Branches.Navigate.Log.To.Branch.On.Selection` | class: BranchesDashboardActions$NavigateLogToBranchAction
- --- separator
- **Group by Directory** | `git.branches.group.by.directory` | icon: `actions/groupByPackage.svg` | class: GitGroupBranchByDirectoryAction
- **Group by Repository** | `git.branches.group.by.repository` | class: GitGroupBranchByRepositoryAction
- **Show Tags** | `git.branches.show.tags` | class: GitBranchesTreeShowTagsAction

14. **Expand All** (`ExpandAll`), 15. **Collapse All** (`CollapseAll`) (platform actions, icons `general/expandAll.svg`, `general/collapseAll.svg`).

Tree structure: top nodes **HEAD (Current Branch)**, **Local**, **Remote**, **Tags** (`Git.Tags.title`, only when "Show Tags"), remote groups per remote name, optional directory grouping (folder icon `nodes/folder.svg`), per-repository grouping; branch row decorations: favorite star, incoming/outgoing arrows. Search field above the tree (speed search; Ctrl+F focuses it).

Context menu (right-click, `BranchesTreeActionGroup` -> `BranchActionsBuilder.build`), depends on selection:
- exactly one local/remote branch or tag, or HEAD: single-ref action group `Git.Branch` (below)
- HEAD + one branch selected: **Compare Branches** (`ShowArbitraryBranchesDiffAction`) and **Show Files Diff** (`ShowArbitraryBranchesFileDiffAction`)
- several local branches: Compare Branches, Show Files Diff, Update Selected, Delete Branches (`MultipleLocalBranchActions`)
- one remote node: **Edit Remote** (`EditRemoteAction`), **Remove Remote** (`RemoveRemoteAction`, "Remove Remotes" for several); several remotes: Remove Remotes; "Remote" top node: **Manage Remotes...** (`Git.Configure.Remotes`)

Single-ref action group `Git.Branch` (shared by Log branches pane, Branches popup submenu, ref labels). Each action is visible only for ref types noted (rule from `GitSingleBranchAction`/`GitSingleRefAction.isEnabledForRef`):

- **(inline group: checkout variants)** | `Git.Branch.Checkout` | group
  - **(inline group)** | `Git.Branch.Backend.Checkout` | group
    - **Checkout** | `cls:GitCheckoutAction` | class: GitCheckoutAction | -> `git checkout <ref>` (remote branch -> creates tracking local branch)
    - **Open Worktree...** | `cls:GitOpenExistingWorkingTreeForLocalBranchAction` | class: GitOpenExistingWorkingTreeForLocalBranchAction
    - **New Branch from <ref>...  (template "New Branch from Current...")** | `cls:GitCheckoutAsNewBranch` | class: GitCheckoutAsNewBranch | -> New Branch dialog based on selected ref
    - **Checkout and Rebase onto <current>  (template "Checkout and Rebase onto Current")** | `cls:GitCheckoutWithRebaseAction` | class: GitCheckoutWithRebaseAction | -> checkout selected, rebase onto current in one step
  - **Checkout and Update** | `Git.Checkout.Update` | class: GitCheckoutWithUpdateAction | -> checkout then `git pull --ff-only`-like update of tracking branch (inferred)
- **(inline group)** | `Git.Branch.Placeholder` | group
  - **(inline group)** | `Git.Branch.Backend` | group
    - --- separator
    - **Compare with <current>  (template "Compare with Current")** | `Git.Ref.Compare.With` | class: GitCompareWithBranchAction | -> shows commits and file diff between selected ref and current (`git log cur..ref`, `git diff`)
    - **Show Diff with Working Tree** | `Git.Ref.Diff.With.Local` | class: GitShowDiffWithRefAction | -> diff selected ref vs working tree
    - --- separator
    - **Rebase <current> onto <ref>  (template "Rebase Current onto Selected")** | `cls:GitRebaseBranchAction` | class: GitRebaseBranchAction | -> `git rebase <ref>` on current branch
    - **Merge <ref> into <current>  (template "Merge into Current")** | `cls:GitMergeRefAction` | class: GitMergeRefAction | -> `git merge <ref>`
    - --- separator
    - **New Worktree...** | `Git.CreateNewWorkingTree` | class: GitCreateWorkingTreeAction | -> `git worktree add`
    - --- separator
    - **Update** | `cls:GitUpdateSelectedBranchAction` | class: GitUpdateSelectedBranchAction | -> update branch from tracked remote (fetch + merge/rebase; local only)
    - **Push...** | `cls:GitPushBranchAction` | key: `Ctrl+Shift+K` | class: GitPushBranchAction | -> push dialog for branch (local only; shortcut = Vcs.Push)
    - **Tracked Branch '<remote/branch>'  (submenu; template "Tracked Branch Actions")** | `Git.Branch.Tracked` | submenu
    - **Pull into <branch> Using Rebase  (template "Pull Into Selected Using Rebase")** | `cls:GitPullBranchAction$WithRebase` | class: GitPullBranchAction$WithRebase | -> remote branches only; `git pull --rebase`
    - **Pull into <branch> Using Merge  (template "Pull Into Selected Using Merge")** | `cls:GitPullBranchAction$WithMerge` | class: GitPullBranchAction$WithMerge | -> remote branches only; `git pull`
    - --- separator
    - **Push Tag  (one item per remote, submenu when >= 6 remotes)** | `Git.Push.Tags` | group
    - --- separator
    - **Rename...** | `Git.Rename.Local.Branch` | key: `F2, Shift+F6` | class: GitRenameBranchAction | -> `git branch -m` (local only)
    - **Delete** | `cls:GitDeleteRefAction` | key: `Delete` | class: GitDeleteRefAction | -> `git branch -d/-D`, `git push --delete` for remote, `git tag -d` for tags; hidden for current branch

Visibility matrix (from classes): Checkout - branch or tag (hidden if it is already current unless diverged); Open Worktree... - ref checked out in another worktree; New Branch from... - local+remote branches; Checkout and Rebase onto... - branches not current / not in another worktree; Compare with Current - branches not current; Show Diff with Working Tree - all refs; Rebase Current onto Selected - branches not current; Merge into Current - any ref not current; New Worktree - all; Update - local only; Push - local only; Tracked Branch - local with tracking; Pull into... Using Rebase/Merge - remote branches only; Push Tag - tags only; Rename - local only; Delete - any ref except current (disabled for protected remote branches).

## e. Branches popup (VCS widget in main toolbar, Ctrl+Shift+Backquote)

Opened by `Git.ShowBranches` (`GitBranchesComboBoxAction`, widget in `SegmentedVcsActionsBarGroup`/`MainToolbarVCSGroup`, text "Show Branches", key Ctrl+Shift+Backquote, icon `general/vcs.svg`) or `Git.Branches`. Popup = `GitDefaultBranchesPopup`; no title in New UI. Layout top to bottom:

1. Search field (speed search; context menu group `Git.Branches.Popup.SpeedSearch` = Cut, Paste) + header toolbar on the right: **Fetch** (`Git.Branches.Popup.Fetch`, class `GitBranchPopupFetchAction`) and **Settings (...)** (`Git.Branches.Popup.Settings`, icon `general/moreVertical.svg`):

- **(titled separator header, e.g. "Filter by")** | `git.branches.popup.filter.by.separator` | group
- **Actions** | `git.branches.popup.filter.by.action` | class: GitBranchesTreePopupFilterByAction
- **Repositories** | `git.branches.popup.filter.by.repository` | class: GitBranchesTreePopupFilterByRepository
- --- separator
- **Group by Directory** | `git.branches.group.by.directory` | icon: `actions/groupByPackage.svg` | class: GitGroupBranchByDirectoryAction
- **Group by Repository** | `git.branches.group.by.repository` | class: GitGroupBranchByRepositoryAction
- **Execute Branch Operations on All Roots** | `cls:GitBranchesTreePopupTrackReposSynchronouslyAction` | class: GitBranchesTreePopupTrackReposSynchronouslyAction
- **Show Recent Branches** | `git.branches.show.recent` | class: GitBranchesTreePopupShowRecentBranchesAction
- **Show Tags** | `git.branches.show.tags` | class: GitBranchesTreeShowTagsAction
- **Restore Popup Size** | `git.branches.popup.resize` | class: GitBranchesTreePopupResizeAction

2. Top actions, first step only in New UI (`Git.Experimental.Branch.Popup.Actions`): then a separator.

- **Update Project** | `Vcs.UpdateProject` | key: `Ctrl+T` | icon: `vcs/update.svg` | class: CommonUpdateProjectAction | -> `git fetch` + merge/rebase per "Update method" setting (Ctrl+T)
- **Commit...** | `CheckinProject` | key: `Ctrl+K` | icon: `vcs/commit.svg` | class: CommonCheckinProjectAction | -> opens Commit tool window (changelist mode)
- **Commit...** | `Git.Commit.Stage` | key: `Ctrl+K` | icon: `vcs/commit.svg` | class: GitCommitWithStagingAreaAction | -> Commit tool window in staging-area mode; replaces CheckinProject when the staging area is enabled (Ctrl+K)
- **Push...** | `Vcs.Push` | key: `Ctrl+Shift+K` | icon: `vcs/push.svg` | class: VcsPushAction | -> Push dialog -> `git push` (force option in dialog)

   (`Commit...` shows as `CheckinProject` or `Git.Commit.Stage` depending on staging-area mode; only one visible.)

3. Second action block (`Git.Branches.List`, all steps), then a separator:

- **(inline group, items visible only while that operation is in progress)** | `Git.Ongoing.Rebase.Actions` | group
  - **Abort Rebase** | `Git.Rebase.Abort` | class: GitRebaseAbort | -> `git rebase --abort`
  - **Abort Merge** | `Git.Merge.Abort` | class: GitAbortOperationAction$Merge | -> `git merge --abort`
  - **Abort Cherry-Pick** | `Git.CherryPick.Abort` | class: GitAbortOperationAction$CherryPick | -> `git cherry-pick --abort`
  - **Continue Cherry-Pick** | `Git.CherryPick.Continue` | class: GitCherryPickContinueAction | -> `git cherry-pick --continue`
  - **Abort Revert** | `Git.Revert.Abort` | class: GitAbortOperationAction$Revert | -> `git revert --abort`
  - **Continue Rebase** | `Git.Rebase.Continue` | class: GitRebaseContinue | -> `git rebase --continue`
  - **Skip Commit** | `Git.Rebase.Skip` | class: GitRebaseSkip | -> `git rebase --skip`
- **New Branch...** | `Git.CreateNewBranch` | key: `Ctrl+Alt+N` | icon: `general/add.svg` | class: GitCreateNewBranchAction | -> New Branch dialog -> `git checkout -b <name>` / `git branch <name>`
- **New Worktree...** | `Git.CreateNewWorkingTree` | class: GitCreateWorkingTreeAction | -> `git worktree add`
- **Checkout Tag or Revision...** | `cls:GitCheckoutFromInputAction` | class: GitCheckoutFromInputAction | -> prompt for tag/revision/branch -> `git checkout <input>` (detached HEAD)

4. Tree sections (class `GitBranchesTreeSingleRepoModel`, order): **Recent** (`Git.Recent.Branch.title`, if "Show Recent Branches"), **Local**, **Remote**, **Tags** (if "Show Tags"). Multi-repo: **Repositories** list first; sections titled "Local Branches in {repo}" etc. Rows: branch icon, name, favorite star toggled with Space (key registered in `GitBranchesPopupBase.installGeneralShortcutActions`; action text "Mark/Unmark As Favorite"), incoming/outgoing counters, "Fetch/Update" badges; "Group by Directory" makes `feature/` prefix folders.
5. Selecting a branch/tag row opens a **second-level submenu** = `Git.Branch` single-ref actions (section d, same matrix) for: local branch, remote branch, tag. Header of the submenu is the ref name. Local branch submenu order (XML order of `Git.Branch`): Checkout, Open Worktree... (only if checked out in another worktree), New Branch from <ref>..., Checkout and Rebase onto <current>, Checkout and Update, ---, Compare with <current>, Show Diff with Working Tree, ---, Rebase <current> onto <ref>, Merge <ref> into <current>, ---, New Worktree..., ---, Update, Push..., Tracked Branch ..., ---, Rename..., Delete. Remote branch submenu: Checkout, New Branch from <ref>..., Checkout and Rebase onto..., ---, Compare..., Show Diff..., ---, Rebase..., Merge..., ---, New Worktree..., ---, Pull into <current> Using Rebase / Merge, ---, Delete. Tag submenu: Checkout, ---, Show Diff with Working Tree, ---, Merge <tag> into <current>, ---, New Worktree..., ---, Push Tag (per remote), ---, Delete.

Ongoing-operation items (`Git.Ongoing.Rebase.Actions`, top of `Git.Branches.List`; visible only in that state): Abort Rebase, Abort Merge, Abort Cherry-Pick, Continue Cherry-Pick, Abort Revert, Continue Rebase, Skip Commit.

## f. Log "Changed Files" pane (changes browser)

Context menu = group `Vcs.Log.ChangesBrowser.Popup`:

- **(inline group)** | `Vcs.RepositoryChangesBrowserMenu` | group
  - **Compare with Local** | `Vcs.ShowDiffWithLocal` | class: ShowDiffAfterWithLocalAction | -> diff commit version vs working copy
  - **Compare Before with Local** | `Vcs.ShowDiffWithLocal.Before` | class: ShowDiffBeforeWithLocalAction
  - **Edit Source** | `Vcs.EditSource` | key: `F4` | icon: `general/edit.svg` | class: EditSourceFromChangesBrowserAction
  - **Open Repository Version** | `Vcs.OpenRepositoryVersion` | class: OpenRepositoryVersionAction
  - --- separator
  - **Revert Selected Changes** | `Vcs.RevertSelectedChanges` | icon: `vcs/revert.svg` | class: RevertSelectedChangesAction$Revert | -> reverse-apply selected file changes to working tree
  - **Cherry-Pick Selected Changes** | `Vcs.ApplySelectedChanges` | class: RevertSelectedChangesAction$Apply | -> apply selected file changes from commit to working tree
  - **Extract Selected Changes to Separate Commit...** | `Git.InMemory.Extract.Selected.Changes` | class: GitExtractSelectedChangesAction | -> split selected file changes into a new commit
  - **Drop Selected Changes** | `Git.Drop.Selected.Changes` | class: GitDropSelectedChangesAction | -> rewrite commit without the selected file changes (in-memory rebase)
  - **Create Patch...** | `ChangesView.CreatePatchFromChanges` | icon: `vcs/patch.svg` | class: CreatePatchFromChangesAction$Dialog
  - **Get** | `Vcs.GetVersion` | icon: `general/download.svg` | class: GetVersionAction | -> writes that revision of the file into the working copy (`git checkout <sha> -- file`, inferred)
  - **History Up to Here** | `Vcs.ShowHistoryForRevision` | icon: `general/history.svg` | class: TabbedShowHistoryForRevisionAction | -> file history for the paths of the selected change, up to this commit
- **Show Changes to Parents** | `Vcs.Log.ShowChangesFromParents` | class: ShowChangesFromParentsAction

Toolbar = group `Vcs.Log.ChangesBrowser.Toolbar` (+ platform changes-tree actions "Expand All"/"Collapse All"/"Select opened file" provided by `ChangesBrowserBase`):

- **(inline group)** | `Vcs.RepositoryChangesBrowserToolbar` | group
  - **Revert Selected Changes** | `Vcs.RevertSelectedChanges` | icon: `vcs/revert.svg` | class: RevertSelectedChangesAction$Revert | -> reverse-apply selected file changes to working tree
  - **History Up to Here** | `Vcs.ShowHistoryForRevision` | icon: `general/history.svg` | class: TabbedShowHistoryForRevisionAction | -> file history for the paths of the selected change, up to this commit
- **Show Only Affected Changes** | `Vcs.Log.ShowOnlyAffectedChanges` | icon: `nodes/folder.svg` | class: ShowOnlyAffectedChangesAction
- **View Options** | `Vcs.Log.ChangesBrowser.PresentationSettings` | submenu | icon: `general/show.svg`
  - **Group By** | `ChangesView.GroupBy` | submenu | icon: `general/show.svg`
    - --- separator "Group By"
    - **Directory** | `ChangesView.GroupBy.Directory` | key: `Ctrl+Alt+P` | class: SetDirectoryChangesGroupingAction
    - **Repository** | `ChangesView.GroupBy.Repository` | class: SetRepositoryChangesGroupingAction
  - **(inline group: change filters, e.g. "Show changes in selected paths"; inferred)** | `ChangesBrowser.FiltererGroup` | group
  - **Configure Layout** | `Vcs.Log.LayoutConfiguration` | group | icon: `general/layout.svg`
    - --- separator "Layout"
    - **Show Details** | `Vcs.Log.ShowDetailsAction` | class: ShowDetailsAction
    - **Show Diff Preview** | `Vcs.Log.ShowDiffPreview` | class: ShowDiffPreviewAction
    - **Diff Preview Location** | `Vcs.Log.Diff.Preview.Location` | submenu
      - **Bottom** | `Vcs.Log.MoveDiffPreviewToBottom` | class: MoveDiffPreviewToBottomAction
      - **Right** | `Vcs.Log.MoveDiffPreviewToRight` | class: MoveDiffPreviewToRightAction

Also: Diff preview toggle/location are in the "Configure Layout" group; `Diff.ShowDiff` (Ctrl+D) / double click opens diff.

## g. Commit tool window / Local Changes

Local Changes view context menu (`ChangesViewPopupMenu`, `ChangesViewPopupMenuShared` adds the VCS group). Git adds `Git.ChangesView.Conflicts` (first), `Git.RevertResolved` (first), `Git.Ignore.File` (after Add to VCS):

- **(inline group, shown for conflicted files)** | `Git.ChangesView.Conflicts` | group
  - **Merge...** | `Git.ChangesView.Merge` | icon: `vcs/merge.svg` | class: GitMergeConflictAction
  - **Accept Theirs** | `Git.ChangesView.AcceptTheirs` | class: GitAcceptTheirsAction
  - **Accept Yours** | `Git.ChangesView.AcceptYours` | class: GitAcceptYoursAction
  - --- separator
- **Revert Resolved** | `Git.RevertResolved` | icon: `vcs/revert.svg` | class: GitRevertResolvedAction | -> puts resolved files back into conflicted state (inferred `git checkout --merge`)
- **Commit File** | `CheckinFiles` | class: CommonCheckinFilesAction | -> commit selected file(s)
- **Rollback...** | `ChangesView.Revert` | key: `Ctrl+Alt+Z` | icon: `vcs/revert.svg` | class: RollbackAction
- **Rollback File...** | `ChangesView.RevertFiles` | class: RollbackFilesAction
- **Move to Another Changelist...** | `ChangesView.Move` | key: `Alt+Shift+M` | class: MoveChangesToAnotherListAction
- **Show Diff** | `Diff.ShowDiff` | key: `Ctrl+D` | icon: `vcs/diff.svg` | class: ShowDiffAction
- **Show Diff in a New Tab or Window** | `Diff.ShowStandaloneDiff` | icon: `vcs/diff.svg` | class: ShowStandaloneDiffAction
- **Jump to Source** | `ChangesView.EditSource` | key: `F4` | class: ChangesViewPopupJumpToSourceAction
- **Copy Path/Reference...** | `CopyReferencePopupGroup` | submenu
  - **(inline group)** | `CopyFileReference` | group
    - `CopyAbsolutePath` (id defined in another module; see keymap/bundle)
    - `CopyFileName` (id defined in another module; see keymap/bundle)
    - --- separator
    - `CopyPathWithLineNumber` (id defined in another module; see keymap/bundle)
    - `CopyContentRootPath` (id defined in another module; see keymap/bundle)
    - `CopySourceRootPath` (id defined in another module; see keymap/bundle)
    - **Path From Repository Root** | `CopyPathFromRepositoryRootProvider` | class: CopyPathFromRepositoryRootProvider
    - **(inline group contributed by hosting plugins: "Link to ..." )** | `Git.Hosting.Copy.Link.Group` | group
  - --- separator
  - **(inline group)** | `CopyExternalReferenceGroup` | group
    - `CopyTBXReference` (id defined in another module; see keymap/bundle)
  - `CopyReference` (id defined in another module; see keymap/bundle)
- --- separator
- **Delete** | `$Delete` | key: `Delete` | class: DeleteAction
- **Add to VCS** | `ChangesView.AddUnversioned` | key: `Ctrl+Alt+A` | class: ScheduleForAdditionWithIgnoredFilesConfirmationAction
- **Add to .gitignore** | `Git.Ignore.File` | group
- **Remove from VCS** | `ChangesView.RemoveDeleted` | icon: `general/remove.svg` | class: ScheduleForRemovalAction
- **Check Out** | `ChangesView.Edit` | class: EditAction
- --- separator
- **New Changelist...** | `ChangesView.NewChangeList` | icon: `general/add.svg` | class: AddChangeListAction
- **Delete Changelist** | `ChangesView.RemoveChangeList` | icon: `general/remove.svg` | class: RemoveChangeListAction
- **Set Active Changelist** | `ChangesView.SetDefault` | key: `Ctrl+Space` | icon: `actions/selectAll.svg` | class: SetDefaultChangeListAction
- **Edit Changelist...** | `ChangesView.Rename` | key: `F2, Shift+F6` | icon: `general/edit.svg` | class: RenameChangeListAction
- **Create Patch from Local Changes...** | `ChangesView.CreatePatch` | icon: `vcs/patch.svg` | class: CreatePatchAction
- **Copy as Patch to Clipboard** | `ChangesView.CreatePatchToClipboard` | class: CreatePatchFromChangesAction$Clipboard
- **Shelve Changes...** | `ChangesView.Shelve` | icon: `vcs/shelve.svg` | class: ShelveChangesAction | -> IDE-side shelf (not a git feature)
- --- separator
- **Refresh** | `ChangesView.Refresh` | icon: `general/refresh.svg` | class: RefreshAction
- --- separator
- **VCS/LVCS Actions** | `VersionControlsGroup` | group
  - **Version Control Group** | `VcsFileGroupPopup` | submenu

VCS submenu at the end of the menu = `VersionControlsGroup` -> `VcsFileGroupPopup` ("Version Control Group"), which holds the **"Git"** submenu (`Git.ContextMenu`, section h).

Toolbar (changelist mode; `ChangesViewToolbar.Shared`):

- **(inline group)** | `ChangesViewToolbar` | group
  - **Refresh** | `ChangesView.Refresh` | icon: `general/refresh.svg` | class: RefreshAction
  - **Commit...** | `CheckinProject` | key: `Ctrl+K` | icon: `vcs/commit.svg` | class: CommonCheckinProjectAction | -> opens Commit tool window (changelist mode)
  - **Toggle Commit UI...** | `ChangesView.ToggleCommitUi` | key: `Ctrl+K` | icon: `vcs/commit.svg` | class: ToggleChangesViewCommitUiAction
  - **Rollback...** | `ChangesView.Revert` | key: `Ctrl+Alt+Z` | icon: `vcs/revert.svg` | class: RollbackAction
  - **Show Diff** | `Diff.ShowDiff` | key: `Ctrl+D` | icon: `vcs/diff.svg` | class: ShowDiffAction
  - **Changelists** | `ChangesView.Changelists` | submenu | icon: `vcs/changelist.svg`
    - **New Changelist...** | `ChangesView.NewChangeList` | icon: `general/add.svg` | class: AddChangeListAction
    - **Edit Changelist...** | `ChangesView.Rename` | key: `F2, Shift+F6` | icon: `general/edit.svg` | class: RenameChangeListAction
    - **Delete Changelist** | `ChangesView.RemoveChangeList` | icon: `general/remove.svg` | class: RemoveChangeListAction
    - **Set Active Changelist** | `ChangesView.SetDefault` | key: `Ctrl+Space` | icon: `actions/selectAll.svg` | class: SetDefaultChangeListAction
    - **Move to Another Changelist...** | `ChangesView.Move` | key: `Alt+Shift+M` | class: MoveChangesToAnotherListAction
  - **Shelve Silently** | `ChangesView.ShelveSilently` | key: `Ctrl+Shift+H` | icon: `vcs/shelve.svg` | class: ShelveSilentlyAction
- **View Options** | `ChangesView.ViewOptions` | submenu | icon: `general/show.svg`
  - **Group By** | `ChangesView.GroupBy` | submenu | icon: `general/show.svg`
    - --- separator "Group By"
    - **Directory** | `ChangesView.GroupBy.Directory` | key: `Ctrl+Alt+P` | class: SetDirectoryChangesGroupingAction
    - **Repository** | `ChangesView.GroupBy.Repository` | class: SetRepositoryChangesGroupingAction
  - --- separator "Show"
  - **Ignored Files** | `ChangesView.ShowIgnored` | icon: `actions/toggleVisibility.svg` | class: ToggleShowIgnoredAction
  - **Hunks** | `ChangesView.ShowStructuralChanges` | class: ShowStructuralChangesAction
- --- separator
- **(inline group)** | `ChangesViewToolbar.Shared.Other` | group
  - **Preview Diff (inferred; ShowDiffPreviewAction subclass)** | `ChangesView.SingleClickPreview` | class: ToggleDetailsAction
- --- separator
- **Select Opened File in Changes View** | `ChangesView.SelectFile` | icon: `general/locate.svg` | class: SelectInChangesViewAction
- **Expand All** | `ExpandAll` | key: `Ctrl+Numpad+, Ctrl+=` | icon: `general/expandAll.svg` | class: ExpandAllAction
- **Collapse All** | `CollapseAll` | key: `Ctrl+Numpad-, Ctrl+-` | icon: `general/collapseAll.svg` | class: CollapseAllAction

Gear ("View options"/tool-window gear) additions: `LocalChangesView.GearActions`, `CommitView.GearActions` (Git adds Configure Local Changes + Commit All):

- **Show on Double-Click** | `CommitView.ShowOnDoubleClick` | submenu
  - **Show Diff on Double-Click** | `CommitView.ShowOnDoubleClick.EditorPreview` | class: ShowOnDoubleClickToggleAction$EditorPreview
  - **Show Source on Double-Click** | `CommitView.ShowOnDoubleClick.Source` | class: ShowOnDoubleClickToggleAction$Source
- **Configure Local Changes** | `Git.Stage.Configure` | submenu
  - --- separator "Display as"
  - **Staging Area** | `Git.Stage.Enable` | class: GitEnableStagingAreaAction
  - **Changelists** | `Git.Stage.Disable` | class: GitDisableStagingAreaAction
- **Close the Commit Tool Window in Window/Float Mode After Committing** | `CommitView.CloseWindowedFloatingTwOnCommit` | class: CloseWindowedFloatingTwOnCommitAction
- **Commit All when Nothing Is Staged** | `Git.Stage.ToggleCommitAll` | class: GitToggleCommitAllAction

Commit panel (bottom of Commit tool window, `ChangesView.CommitToolbar`; buttons built in code: **Commit**, **Commit and Push...** (`Git.Commit.And.Push.Executor`, `GitCommitAndPushExecutorAction`, group `Vcs.Commit.PrimaryCommitActions`), commit options gear (Ctrl+O `ChangesView.ShowCommitOptions` "Show Commit Options")):

- **Amend Commit** | `Vcs.ToggleAmendCommitMode` | key: `Alt+M` | class: ToggleAmendCommitModeAction
- **(inline group)** | `Vcs.MessageActionGroup` | group
  - **Commit Message History** | `Vcs.ShowMessageHistory` | key: `Ctrl+M` | icon: `general/history.svg` | class: ShowMessageHistoryAction

Staging-area mode (`Git.Stage.Enable`, Settings: "Enable staging area"; Commit tool window then shows Unstaged/Staged trees; `Git.Show.Stage` opens it) - tree context menu (`Git.Stage.Tree.Menu`):

- **Merge...** | `Git.Stage.Merge` | icon: `vcs/merge.svg` | class: GitStageMergeConflictAction
- **Accept Theirs** | `Git.Stage.AcceptTheirs` | class: GitStageAcceptTheirsAction
- **Accept Yours** | `Git.Stage.AcceptYours` | class: GitStageAcceptYoursAction
- **Stage** | `Git.Stage.Add` | key: `Ctrl+Alt+A` | class: GitAddAction | -> `git add`
- **Stage Without Content** | `Git.Stage.Add.No.Content` | class: GitAddWithoutContent | -> `git add -N` (intent-to-add)
- **Unstage** | `Git.Stage.Reset` | key: `Ctrl+Alt+Z` | class: GitResetAction | -> `git reset -- <files>` (unstage)
- **Stash Files** | `Git.Stage.Stash.Files` | class: GitStageStashFilesAction | -> `git stash push -- <files>`
- **Rollback** | `Git.Stage.Revert` | key: `Ctrl+Alt+Z` | class: GitRevertAction | -> `git checkout -- <files>` (discard)
- **Delete** | `$Delete` | key: `Delete` | class: DeleteAction
- **Add to .gitignore** | `Git.Ignore.File` | group
- --- separator
- **Show Diff** | `Diff.ShowDiff` | key: `Ctrl+D` | icon: `vcs/diff.svg` | class: ShowDiffAction
- **Show Diff in a New Tab or Window** | `Diff.ShowStandaloneDiff` | icon: `vcs/diff.svg` | class: ShowStandaloneDiffAction
- **Compare HEAD, Staged and Local Versions** | `Git.Stage.ThreeSideDiff` | class: GitStageThreeSideDiffAction | -> 3-way diff HEAD / Staged / Local
- **Jump to Source** | `EditSource` | key: `F4` | icon: `general/edit.svg` | class: EditSourceAction
- **Create Patch...** | `ChangesView.CreatePatchFromChanges` | icon: `vcs/patch.svg` | class: CreatePatchFromChangesAction$Dialog
- **Copy as Patch to Clipboard** | `ChangesView.CreatePatchToClipboard` | class: CreatePatchFromChangesAction$Clipboard
- --- separator
- **Show History** | `Vcs.ShowTabbedFileHistory` | icon: `general/history.svg` | class: TabbedShowHistoryAction | -> File History tab (`git log --follow -- <path>`)
- **(inline group; Local History plugin)** | `Git.Stage.Tree.Menu.LocalHistory` | group
  - `LocalHistory` (id defined in another module; see keymap/bundle)

Staging-area toolbar (`Git.Stage.Toolbar`):

- **Show Diff** | `Diff.ShowDiff` | key: `Ctrl+D` | icon: `vcs/diff.svg` | class: ShowDiffAction
- **Refresh** | `ChangesView.Refresh` | icon: `general/refresh.svg` | class: RefreshAction
- **Stage All Tracked** | `Git.Stage.Add.Tracked` | icon: `general/add.svg` | class: GitStageTrackedAction | -> `git add -u`
- **Stash Silently** | `Git.Stash.Silently` | icon: `module-icons/vcs-impl/stash.svg` | class: GitStashSilentlyAction | -> `git stash push` without dialog
- **View Options** | `Git.Stage.Ui.Settings` | submenu | icon: `general/show.svg`
  - **Group By** | `ChangesView.GroupBy` | submenu | icon: `general/show.svg`
    - --- separator "Group By"
    - **Directory** | `ChangesView.GroupBy.Directory` | key: `Ctrl+Alt+P` | class: SetDirectoryChangesGroupingAction
    - **Repository** | `ChangesView.GroupBy.Repository` | class: SetRepositoryChangesGroupingAction
  - --- separator "Show"
  - **Ignored Files** | `Git.Stage.ToggleIgnored` | icon: `actions/toggleVisibility.svg` | class: GitToggleIgnoredFilesAction

Per-file staged/local compare submenu added to editor popup (`Git.Stage.Index.File.Menu`, text "Git", visible when file is staged-changed): 

- **Show Local Version** | `Git.Stage.Show.Local` | class: GitShowLocalVersionAction
- **Compare with HEAD Version** | `Git.Stage.Compare.Staged.Head` | class: GitStageCompareStagedWithHeadAction
- **Compare with Local Version** | `Git.Stage.Compare.Staged.Local` | class: GitStageCompareStagedWithLocalAction
- **Compare HEAD, Staged and Local Versions** | `Git.Stage.Compare.Three.Versions` | class: GitStageCompareThreeVersionsAction

## h. Project view / editor right-click "Git" submenu

Included in `ProjectViewPopupMenu`, `NavbarPopupMenu`, `EditorPopupMenu.Run` (editor), `EditorTabPopupMenuEx` via `VersionControlsGroup` -> `VcsFileGroupPopup` ("Version Control Group") -> `VcsGroup` -> **"Git"** = `Git.ContextMenu` (popup, class `GitMenu`, added `VcsGroup anchor="last"`):

- **(inline group)** | `Git.FileActions` | group
  - **Commit File** | `CheckinFiles` | class: CommonCheckinFilesAction | -> commit selected file(s)
  - **Add** | `Git.Add` | key: `Ctrl+Alt+A` | icon: `general/add.svg` | class: ScheduleForAdditionWithIgnoredFilesConfirmationAction | -> `git add -- <files>`
  - **Add to .gitignore** | `Git.Ignore.File` | group
  - --- separator
  - **Annotate** | `Annotate` | class: AnnotateToggleAction | -> toggle gutter blame (`git blame --porcelain`, options: -w, -M, -C)
  - **Compare with Same Repository Version** | `Compare.SameVersion` | key: `Ctrl+D` | icon: `vcs/diff.svg` | class: CompareWithTheSameVersionAction | -> diff working copy vs HEAD (`git show HEAD:<path>`)
  - **Compare with Revision...** | `Compare.Selected` | class: CompareWithSelectedRevisionAction | -> popup of file revisions (`git log --follow`), then diff
  - **Compare with Branch or Tag...** | `Git.CompareWithBranch` | class: GitCompareWithRefAction | -> ref chooser then diff file vs ref
  - **Show History** | `Vcs.ShowTabbedFileHistory` | icon: `general/history.svg` | class: TabbedShowHistoryAction | -> File History tab (`git log --follow -- <path>`)
  - **Show History for Selection...** | `Vcs.ShowHistoryForBlock` | class: SelectedBlockHistoryAction | -> `git log -L <start>,<end>:<path>`
- **Show Current Revision** | `Show.Current.Revision` | class: ShowBaseRevisionAction
- **Rollback...** | `ChangesView.Revert` | key: `Ctrl+Alt+Z` | icon: `vcs/revert.svg` | class: RollbackAction
- **Rollback File...** | `ChangesView.RevertFiles` | class: RollbackFilesAction
- **(inline group)** | `Git.Stage.Local.File.Menu` | group
  - **Show Staged Version** | `Git.Stage.Show.Staged` | class: GitShowStagedVersionAction
  - **Compare with Staged Version** | `Git.Stage.Compare.Local.Staged` | class: GitStageCompareLocalWithStagedAction
  - **Compare HEAD, Staged and Local Versions** | `Git.Stage.Compare.Three.Versions` | class: GitStageCompareThreeVersionsAction
- --- separator
- **Resolve Conflicts...** | `Git.ResolveConflicts` | class: GitResolveConflictsAction | -> opens "Conflicts" dialog (see section m)
- **Revert Resolved** | `Git.RevertResolved` | icon: `vcs/revert.svg` | class: GitRevertResolvedAction | -> puts resolved files back into conflicted state (inferred `git checkout --merge`)
- --- separator
- **(inline group)** | `GitRepositoryActions` | group
  - **Push...** | `Vcs.Push` | key: `Ctrl+Shift+K` | icon: `vcs/push.svg` | class: VcsPushAction | -> Push dialog -> `git push` (force option in dialog)
  - **Pull...** | `Git.Pull` | class: GitPull | -> Pull dialog -> `git pull [--rebase|--no-ff|--ff-only|--squash] <remote> <branch>`
  - **Fetch** | `Git.Fetch` | icon: `vcs/fetch.svg` | class: GitFetch | -> `git fetch` (all remotes of repo)
  - --- separator
  - **Merge...** | `Git.Merge` | icon: `vcs/merge.svg` | class: GitMerge | -> Merge dialog -> `git merge <branch>` (--no-ff/--ff-only/--squash/-m)
  - **Merge** | `Git.MainMenu.MergeActions` | group | icon: `vcs/merge.svg` | -> only enabled while a merge is in progress
    - **Commit Merge** | `Git.Merge.Commit` | class: GitMergeCommitAction | -> finishes in-progress merge (`git commit`)
    - **Abort Merge** | `Git.Merge.Abort` | class: GitAbortOperationAction$Merge | -> `git merge --abort`
  - **Rebase...** | `Git.Rebase` | class: GitRebase | -> Rebase dialog -> `git rebase [--onto] [-i]`
  - **Rebase** | `Git.MainMenu.RebaseActions` | submenu
    - **Abort Rebase** | `Git.Rebase.Abort` | class: GitRebaseAbort | -> `git rebase --abort`
    - **Continue Rebase** | `Git.Rebase.Continue` | class: GitRebaseContinue | -> `git rebase --continue`
    - **Skip Commit** | `Git.Rebase.Skip` | class: GitRebaseSkip | -> `git rebase --skip`
  - --- separator
  - **Branches...** | `Git.Branches` | key: `Ctrl+Shift+Backquote` | icon: `general/vcs.svg` | class: GitBranchesAction | -> opens the Branches popup (section e)
  - **New Branch...** | `Git.CreateNewBranch` | key: `Ctrl+Alt+N` | icon: `general/add.svg` | class: GitCreateNewBranchAction | -> New Branch dialog -> `git checkout -b <name>` / `git branch <name>`
  - **New Tag...** | `Git.Tag` | class: GitTag | -> New Tag dialog -> `git tag [-a -m]`
  - **Reset HEAD...** | `Git.Reset` | class: GitResetHead | -> Reset HEAD dialog -> `git reset --soft|--mixed|--hard|--keep <rev>`
  - --- separator
  - **Stash Changes...** | `Git.Stash` | class: GitStash | -> Stash dialog -> `git stash push [-u] [--keep-index] [-m]`
  - **Unstash Changes...** | `Git.Unstash` | class: GitUnstash | -> Unstash dialog -> `git stash pop|apply|branch`
  - --- separator
  - **Manage Remotes...** | `Git.Configure.Remotes` | class: GitConfigureRemotesAction | -> remotes dialog (`git remote add|set-url|remove`)
  - **Clone...** | `Git.Clone` | class: GitCloneAction | -> `git clone` dialog
  - --- separator
  - **Abort Revert** | `Git.Revert.Abort` | class: GitAbortOperationAction$Revert | -> `git revert --abort`
  - **Abort Cherry-Pick** | `Git.CherryPick.Abort` | class: GitAbortOperationAction$CherryPick | -> `git cherry-pick --abort`
  - **Continue Cherry-Pick** | `Git.CherryPick.Continue` | class: GitCherryPickContinueAction | -> `git cherry-pick --continue`

`Git.Menu` (same content, used inside `VcsGlobalGroup` for the VCS Operations popup; no "Show Current Revision"/"Resolve Conflicts" items):

- **(inline group)** | `Git.FileActions` | group
  - **Commit File** | `CheckinFiles` | class: CommonCheckinFilesAction | -> commit selected file(s)
  - **Add** | `Git.Add` | key: `Ctrl+Alt+A` | icon: `general/add.svg` | class: ScheduleForAdditionWithIgnoredFilesConfirmationAction | -> `git add -- <files>`
  - **Add to .gitignore** | `Git.Ignore.File` | group
  - --- separator
  - **Annotate** | `Annotate` | class: AnnotateToggleAction | -> toggle gutter blame (`git blame --porcelain`, options: -w, -M, -C)
  - **Compare with Same Repository Version** | `Compare.SameVersion` | key: `Ctrl+D` | icon: `vcs/diff.svg` | class: CompareWithTheSameVersionAction | -> diff working copy vs HEAD (`git show HEAD:<path>`)
  - **Compare with Revision...** | `Compare.Selected` | class: CompareWithSelectedRevisionAction | -> popup of file revisions (`git log --follow`), then diff
  - **Compare with Branch or Tag...** | `Git.CompareWithBranch` | class: GitCompareWithRefAction | -> ref chooser then diff file vs ref
  - **Show History** | `Vcs.ShowTabbedFileHistory` | icon: `general/history.svg` | class: TabbedShowHistoryAction | -> File History tab (`git log --follow -- <path>`)
  - **Show History for Selection...** | `Vcs.ShowHistoryForBlock` | class: SelectedBlockHistoryAction | -> `git log -L <start>,<end>:<path>`
- --- separator
- **Rollback...** | `ChangesView.Revert` | key: `Ctrl+Alt+Z` | icon: `vcs/revert.svg` | class: RollbackAction
- --- separator
- **(inline group)** | `GitRepositoryActions` | group
  - **Push...** | `Vcs.Push` | key: `Ctrl+Shift+K` | icon: `vcs/push.svg` | class: VcsPushAction | -> Push dialog -> `git push` (force option in dialog)
  - **Pull...** | `Git.Pull` | class: GitPull | -> Pull dialog -> `git pull [--rebase|--no-ff|--ff-only|--squash] <remote> <branch>`
  - **Fetch** | `Git.Fetch` | icon: `vcs/fetch.svg` | class: GitFetch | -> `git fetch` (all remotes of repo)
  - --- separator
  - **Merge...** | `Git.Merge` | icon: `vcs/merge.svg` | class: GitMerge | -> Merge dialog -> `git merge <branch>` (--no-ff/--ff-only/--squash/-m)
  - **Merge** | `Git.MainMenu.MergeActions` | group | icon: `vcs/merge.svg` | -> only enabled while a merge is in progress
  - **Rebase...** | `Git.Rebase` | class: GitRebase | -> Rebase dialog -> `git rebase [--onto] [-i]`
  - **Rebase** | `Git.MainMenu.RebaseActions` | submenu
  - --- separator
  - **Branches...** | `Git.Branches` | key: `Ctrl+Shift+Backquote` | icon: `general/vcs.svg` | class: GitBranchesAction | -> opens the Branches popup (section e)
  - **New Branch...** | `Git.CreateNewBranch` | key: `Ctrl+Alt+N` | icon: `general/add.svg` | class: GitCreateNewBranchAction | -> New Branch dialog -> `git checkout -b <name>` / `git branch <name>`
  - **New Tag...** | `Git.Tag` | class: GitTag | -> New Tag dialog -> `git tag [-a -m]`
  - **Reset HEAD...** | `Git.Reset` | class: GitResetHead | -> Reset HEAD dialog -> `git reset --soft|--mixed|--hard|--keep <rev>`
  - --- separator
  - **Stash Changes...** | `Git.Stash` | class: GitStash | -> Stash dialog -> `git stash push [-u] [--keep-index] [-m]`
  - **Unstash Changes...** | `Git.Unstash` | class: GitUnstash | -> Unstash dialog -> `git stash pop|apply|branch`
  - --- separator
  - **Manage Remotes...** | `Git.Configure.Remotes` | class: GitConfigureRemotesAction | -> remotes dialog (`git remote add|set-url|remove`)
  - **Clone...** | `Git.Clone` | class: GitCloneAction | -> `git clone` dialog
  - --- separator
  - **Abort Revert** | `Git.Revert.Abort` | class: GitAbortOperationAction$Revert | -> `git revert --abort`
  - **Abort Cherry-Pick** | `Git.CherryPick.Abort` | class: GitAbortOperationAction$CherryPick | -> `git cherry-pick --abort`
  - **Continue Cherry-Pick** | `Git.CherryPick.Continue` | class: GitCherryPickContinueAction | -> `git cherry-pick --continue`

## i. Editor gutter annotation (blame) context menu

Toggle: **Annotate** (`Annotate`, `AnnotateToggleAction`, text "Annotate", synonym "Annotate with Git Blame"; no default shortcut) in editor popup (`Diff.EditorPopupMenu`), gutter popup (`Diff.EditorGutterPopupMenu`, first), Git file menu, VCS Operations popup. Right-click on the annotation column opens a popup built in `AnnotateToggleAction.doAnnotate` (`AnnotationPresentation.addAction`), order after insertion at index 1:

1. **Show Diff** (`ShowDiffFromAnnotation`; copies `Diff.ShowDiff`, shortcut cleared; icon `vcs/diff.svg`) -> diff of the line's commit
2. **View** submenu (`AnnotateActionGroup`, text "View"): one toggle per aspect ("Author", "Date", "Revision" - `line.annotation.aspect.*`), --- separator, **Colors** submenu (`ShowAnnotationColorsAction`: Author / Order / Hide), **Names** submenu (`ShowShortenNames`: Initials / First Name / Last Name / Full Name / Email), --- separator, **Show Diff On Hover** (toggle, `AnnotateDiffOnHoverToggleAction`)
3. **Copy Revision Number** (`CopyRevisionNumberFromAnnotateAction`, icon `general/copy.svg`)
4. --- separator
5. (VCS with merge source switcher only; not Git) "Show merge sources"/"Show original" (`SwitchAnnotationSourceAction`)
6. **Annotate Revision** (`AnnotateCurrentRevisionAction`) - re-annotate file at that commit in a new tab
7. **Annotate Previous Revision** (`AnnotatePreviousRevisionAction`)
8. --- separator (only if `AnnotationGutterActionProvider` EP has extensions), then Git's **Options** submenu (`GitToggleAnnotationOptionsActionProvider`, text "Options"): **Ignore Whitespaces**, **Detect Movements Within File**, **Detect Movements Across Files** (toggles -> `git blame -w`, `-M`, `-C`), **Show Commit Timestamp** (toggle, `Vcs.Log.PreferCommitDate`)

Plus clicking a gutter annotation navigates to the commit in Log (`Vcs.Log.SelectInLog` via `AnnotateRevisionAction` family) and hover popup shows commit tooltip. `Vcs.Operations.Popup.Annotate` ("Annotate operations" popup, group `ShowAnnotateOperationsPopupGroup`) is a keymap-only popup of the same actions.

## j. File History tab (Show History / "Git: File History")

Opened by `Vcs.ShowTabbedFileHistory` ("Show History", icon `general/history.svg`; for a selection: `Vcs.ShowHistoryForBlock`). Same log table without graph. Toolbar (`Vcs.FileHistory.Toolbar`):

- **Refresh** | `Vcs.Log.Refresh` | key: `Ctrl+F5` | icon: `general/refresh.svg` | class: RefreshLogAction
- **Show Diff** | `Diff.ShowDiff` | key: `Ctrl+D` | icon: `vcs/diff.svg` | class: ShowDiffAction
- **Show All Affected Files** | `Vcs.Log.ShowAllAffected` | key: `Alt+Shift+A` | icon: `vcs/changes.svg` | class: ShowAllAffectedFromHistoryAction
- --- separator
- **View Options** | `Vcs.FileHistory.PresentationSettings` | submenu | icon: `general/show.svg`
  - --- separator "Show"
  - **Commit Timestamp** | `Vcs.Log.PreferCommitDate` | class: PreferCommitDateAction
  - **Columns** | `Vcs.Log.ToggleColumns` | group
  - **Configure Layout** | `Vcs.Log.LayoutConfiguration` | group | icon: `general/layout.svg`
    - --- separator "Layout"
    - **Show Details** | `Vcs.Log.ShowDetailsAction` | class: ShowDetailsAction
    - **Show Diff Preview** | `Vcs.Log.ShowDiffPreview` | class: ShowDiffPreviewAction
    - **Diff Preview Location** | `Vcs.Log.Diff.Preview.Location` | submenu
      - **Bottom** | `Vcs.Log.MoveDiffPreviewToBottom` | class: MoveDiffPreviewToBottomAction
      - **Right** | `Vcs.Log.MoveDiffPreviewToRight` | class: MoveDiffPreviewToRightAction
- --- separator
- **(inline group; extension)** | `VcsHistoryActionsGroup.Toolbar` | group
  - **(inline group contributed by Git hosting plugins: "Open on GitHub/GitLab" etc.)** | `Git.Hosting.Open.In.Browser.Group` | group
- **Resume Indexing** | `Vcs.Log.ResumeIndexing` | icon: `progress/resume.svg` | class: ResumeIndexingAction

Right corner (`Vcs.FileHistory.Toolbar.RightCorner`): `Vcs.Log.SelectInLog` "Show in VCS Log". Row context menu (`Vcs.FileHistory.ContextMenu`):

- **Copy Revision Number** | `Vcs.CopyRevisionNumberAction` | key: `Ctrl+Alt+Shift+C` | icon: `general/copy.svg` | class: CopyRevisionNumberAction | -> copies full commit hash
- **Create Patch...** | `ChangesView.CreatePatchFromChanges` | icon: `vcs/patch.svg` | class: CreatePatchFromChangesAction$Dialog
- **(inline group)** | `Dvcs.FileHistory.ContextMenu` | group
  - **Cherry-Pick** | `Vcs.CherryPick` | icon: `module-icons/dvcs/cherryPick.svg` | class: VcsCherryPickAction | -> `git cherry-pick <sha>...` (also on log toolbar)
- --- separator
- **Get** | `Vcs.GetVersion` | icon: `general/download.svg` | class: GetVersionAction | -> writes that revision of the file into the working copy (`git checkout <sha> -- file`, inferred)
- **Show File at Revision** | `Vcs.Log.OpenRepositoryVersion` | class: OpenRepositoryVersionFromHistoryAction
- **Compare with Local** | `Vcs.ShowDiffWithLocal` | class: ShowDiffAfterWithLocalAction | -> diff commit version vs working copy
- **Show Diff** | `Diff.ShowDiff` | key: `Ctrl+D` | icon: `vcs/diff.svg` | class: ShowDiffAction
- **Show Diff in a New Tab or Window** | `Diff.ShowStandaloneDiff` | icon: `vcs/diff.svg` | class: ShowStandaloneDiffAction
- **Show All Affected Files** | `Vcs.Log.ShowAllAffected` | key: `Alt+Shift+A` | icon: `vcs/changes.svg` | class: ShowAllAffectedFromHistoryAction
- **Annotate** | `Vcs.Log.AnnotateRevisionAction` | icon: `general/listFiles.svg` | class: AnnotateRevisionFromHistoryAction
- **Show in VCS Log** | `Vcs.Log.SelectInLog` | icon: `toolwindows/vcs.svg` | class: ShowCommitInLogAction
- **(inline group)** | `Git.FileHistory.ContextMenu` | group
  - **Revert Commit** | `Git.Revert.In.Log` | class: GitRevertAction | -> `git revert <sha>`
  - **Fixup...** | `Git.Fixup.To.Commit` | class: GitCommitFixupBySubjectAction | -> fixup selected commit into target (rebase --autosquash style, inferred)
  - **Squash Into...** | `Git.Squash.Into.Commit` | class: GitCommitSquashBySubjectAction | -> squash selected commit into target (inferred)
  - --- separator
  - **New Tag...** | `Git.CreateNewTag` | class: GitCreateTagAction | -> `git tag <name> <sha>`
  - --- separator
- **(inline group; extension)** | `VcsHistoryActionsGroup` | group
  - **(inline group contributed by Git hosting plugins: "Open on GitHub/GitLab" etc.)** | `Git.Hosting.Open.In.Browser.Group` | group

Details/changes panel: same as section f (diff preview, "Show Details").

## k. Diff viewer toolbar actions

Toolbar is assembled in Java per viewer (`SimpleDiffViewer.createToolbarActions`), then `DiffRequestProcessor` prepends navigation. Left toolbar (side-by-side text viewer), in order:

1. **Previous Difference** (`PreviousDiff`, Shift+F7, icon `general/up.svg`) / **Next Difference** (`NextDiff`, F7, icon `general/down.svg`) (from `PrevNextDifferenceIterable`)
2. **Compare Previous File** (`Diff.PrevChange`, **Alt+Shift+Left**, icon `general/left.svg`) / **Compare Next File** (`Diff.NextChange`, **Alt+Shift+Right**, icon `general/right.svg`) (shown when the request has several files; also in Local Changes diff)
3. (conflict viewer only) Next/Previous Conflict (`Diff.NextConflict`/`Diff.PreviousConflict`, icons moveDown/moveUp)
4. **Collapse Unchanged Fragments** (`TextDiffViewerUtil.ToggleExpandByDefaultAction`, text "Collapse Unchanged Fragments", icon `general/collapseAll.svg`; Show Diff Settings Popup is Ctrl+Shift+D)
5. **Disable Editing** (`ReadOnlyLockAction`, text "Disable Editing", icon `diff/disableEditing.svg` = AllIcons.Diff.Lock)
6. --- separator, then group `Diff.ViewerToolbar` extension items (Swap Sides `SwapSidesInDiffWindow`, icon `actions/swapPanels.svg`; "Change Three-Side Viewer Mode"; also `Vcs.Diff.ToggleDiffAligningMode` "Align Changes In Side-by-Side Diff" in popup)
7. Per-change gutter arrows: `Diff.ApplyLeftSide` "Accept Left Side" (Ctrl+Alt+R, icon `diff/arrowRight@14x14.svg`), `Diff.ApplyRightSide` "Accept Right Side" (Ctrl+Alt+A, `diff/arrow@14x14.svg`), `Diff.AppendLeftSide`/`AppendRightSide`, `Diff.IgnoreLeftSide`/`IgnoreRightSide` (icon `diff/remove@14x14.svg`)
8. **Open in Editor** (`Diff.OpenInEditor`, F4 (use-shortcut-of EditSource)), **Open Selected Diff Request as Editor Tab** (`Diff.OpenDiffInEditor`), "Show Diff in Separate Window" (`Vcs.Diff.ShowDiffInNewWindow`), "Show All Files in One Diff View" (`Vcs.Diff.EnableDisableCombinedDiff`), "Collapse All Files" (`Vcs.CombinedDiff.ToggleCollapseAllBlock`), group `Diff.DiffModes`:

- **Show Diff in Editor Tab** | `Vcs.Diff.ShowDiffInEditorTab` | class: MoveDiffEditorAction$ToEditor
- **Show Diff in Separate Window** | `Vcs.Diff.ShowDiffInNewWindow` | icon: `actions/moveToWindow.svg` | class: MoveDiffEditorAction$ToWindow
- **Show All Files in One Diff View** | `Vcs.Diff.EnableDisableCombinedDiff` | class: CombinedDiffToggleAction

Right toolbar = **Settings gear** (`myEditorSettingsAction`; popup content = `TextDiffProviderBase.getDiffSettingsActions` + `addTwoSideSettingsActions` + editor settings): separator **"Ignore Differences"** -> radio None / Trim whitespaces / Ignore whitespaces / Ignore whitespaces and empty lines / Ignore formatting (/ Ignore language-specific changes); --- ; separator **"Highlighting Differences"** -> Lines / Split changes / Words / Characters / None; --- ; **Align Changes In Side-by-Side Diff** (`Vcs.Diff.ToggleDiffAligningMode`); **Synchronize Scrolling** (`ToggleAutoScrollAction`, icon `actions/synchronizeScrolling.svg`); then standard editor view toggles (Show Whitespaces, Show Line Numbers, Show Indent Guides, Soft-wrap, Show Breadcrumbs; inferred from `DiffEditorSettingsAction`). Merge viewer gear additionally has `Vcs.Diff.ResolveConflictsInImports` ("Resolve Conflicts in Import Statements").

Diff editor right-click (`Diff.EditorPopupMenu`): Replace/Append Selected Changes (left/right), then:

- **Compare with Clipboard** | `CompareClipboardWithSelection` | icon: `actions/diffWithClipboard.svg` | class: CompareClipboardWithSelectionAction
- **(inline group)** | `BlankDiffViewerEditorPopupMenu` | group
  - **Switch to Blank Editor** | `OpenBlankEditorInBlankDiffWindow` | class: SwitchToBlankEditorAction
  - **Switch to a File...** | `OpenFileEditorInBlankDiffWindow` | class: SwitchToFileEditorAction
  - **Switch to Recent** | `OpenRecentEditorInBlankDiffWindow` | submenu
  - **Toggle Three-Side Viewer** | `ToggleThreeSideInBlankDiffWindow` | class: BlankToggleThreeSideModeAction
- **Annotate** | `Annotate` | class: AnnotateToggleAction | -> toggle gutter blame (`git blame --porcelain`, options: -w, -M, -C)

Diff keymap (all from `Diff.KeymapGroup`, defaults): see the shortcut table at the end. Notable: Next Difference F7, Previous Difference Shift+F7, Compare Next/Previous File Alt+Shift+Right/Left (note: plain Alt+Left/Right in `$default.xml` are `NextTab`/`PreviousTab` = "Select Next/Previous Tab", not diff navigation), Show Diff Ctrl+D, Show Diff Settings Popup Ctrl+Shift+D, Select Opposite Diff Pane Ctrl+Shift+Tab, Accept Left Side Ctrl+Alt+R, Accept Right Side Ctrl+Alt+A.

## l. Stash tab (Git tool window "Stash" / "Stashes and Shelves")

Opened by `Git.Show.Stash` ("Show Git Stash"; also in Git main menu under Uncommitted Changes and `Vcs.Show.Toolwindow.Tab`). (`Git.Show.Stash.With.Shelf` "Show Stashes and Shelves" when shelf merged.) Left tree context menu (`Vcs.SavedPatches.ContextMenu`; stash rows get `Git.Stash.Operations.ContextMenu`, shelf rows `Vcs.Shelf.Operations.ContextMenu`):

- **(inline group)** | `Git.Stash.Operations.ContextMenu` | group
  - **Pop** | `Git.Stash.Pop` | class: GitPopStashAction | -> `git stash pop`
  - **Apply** | `Git.Stash.Apply` | class: GitApplyStashAction | -> `git stash apply`
  - **Unstash...** | `Git.Stash.UnstashAs` | class: GitUnstashAsAction | -> dialog: `git stash branch`/pop/apply with options
  - **Drop** | `Git.Stash.Drop` | key: `Delete` | class: GitDropStashAction | -> `git stash drop`
  - **Clear** | `Git.Stash.Clear` | class: GitClearStashesAction | -> `git stash clear`
- **(inline group, shelf entries only)** | `Vcs.Shelf.Operations.ContextMenu` | group
  - **Apply** | `Vcs.Shelf.Apply` | class: ApplyShelfAction
  - **Pop** | `Vcs.Shelf.Pop` | class: PopShelfAction
  - **Unshelve...** | `ShelveChanges.UnshelveWithDialog` | key: `Ctrl+Shift+U` | icon: `vcs/unshelve.svg` | class: UnshelveWithDialogAction
  - **Delete (inferred; key shelf.drop.action)** | `Vcs.Shelf.Drop` | key: `Delete` | class: DropShelfAction
  - **Restore Applied Shelved Change** | `ShelvedChanges.Restore` | class: RestoreShelvedChange
  - **Import Patches...** | `ShelvedChanges.ImportPatches` | class: ImportIntoShelfAction
- --- separator
- **Show Diff** | `Diff.ShowDiff` | key: `Ctrl+D` | icon: `vcs/diff.svg` | class: ShowDiffAction
- **Show Diff in a New Tab or Window** | `Diff.ShowStandaloneDiff` | icon: `vcs/diff.svg` | class: ShowStandaloneDiffAction
- **Compare with Local** | `Vcs.ShowDiffWithLocal` | class: ShowDiffAfterWithLocalAction | -> diff commit version vs working copy

Right-hand changes browser context menu (`Vcs.SavedPatches.ChangesBrowser.ContextMenu`) and toolbar (`Vcs.SavedPatches.ChangesBrowser.Toolbar` = **Preview Diff** `Git.Stash.Toggle.Split.Preview`, icon `general/previewVertically.svg`):

- **Compare with Local** | `Vcs.ShowDiffWithLocal` | class: ShowDiffAfterWithLocalAction | -> diff commit version vs working copy
- **(inline group)** | `Vcs.Shelf.ChangesBrowser.ContextMenu` | group
  - **Unshelve** | `Vcs.Shelf.UnshelveChanges` | class: UnshelveChangesAction
  - **Unshelve and Remove** | `Vcs.Shelf.UnshelveChangesAndRemove` | class: UnshelveChangesAndRemoveAction
- **(inline group)** | `Git.Stash.ChangesBrowser.ContextMenu` | group
  - **Compare Before with Local** | `Vcs.ShowDiffWithLocal.Before` | class: ShowDiffBeforeWithLocalAction
  - **Edit Source** | `Vcs.EditSource` | key: `F4` | icon: `general/edit.svg` | class: EditSourceFromChangesBrowserAction
  - **Open Repository Version** | `Vcs.OpenRepositoryVersion` | class: OpenRepositoryVersionAction
  - **Cherry-Pick Selected Changes** | `Vcs.ApplySelectedChanges` | class: RevertSelectedChangesAction$Apply | -> apply selected file changes from commit to working tree

Bottom action buttons (`SavedPatchesComponents.buildBottomToolbar`, `JButtonActionWrapper`): **Apply** (default button, Enter-style commit shortcut) and **Pop**. `Git.Stash.Refresh` "Refresh Stashes" (icon `general/refresh.svg`). Creating: `Git.Stash` "Stash Changes..." / `Git.Stash.Silently` "Stash Silently" / `Git.Stage.Stash.Files` "Stash Files". Drop = Delete key.

## m. Merge conflicts dialog / merge tool

Entry points: Git menu -> **Resolve Conflicts...** (`Git.ResolveConflicts`); Local Changes context menu for conflicted files (`Git.ChangesView.Conflicts`: Merge..., Accept Theirs, Accept Yours); notification "Resolve conflicts" link.

- **Merge...** | `Git.ChangesView.Merge` | icon: `vcs/merge.svg` | class: GitMergeConflictAction
- **Accept Theirs** | `Git.ChangesView.AcceptTheirs` | class: GitAcceptTheirsAction
- **Accept Yours** | `Git.ChangesView.AcceptYours` | class: GitAcceptYoursAction
- --- separator

**Conflicts dialog** (`MultipleFileMergeDialog`; title "Conflicts", `multiple.file.merge.title`): description "The following file(s) has/have conflicts:"; table (column "Name" + type/status columns; optional "Group by directory" checkbox); right-side buttons: **Accept Yours** (`multiple.file.merge.accept.yours`), **Accept Theirs** (`...accept.theirs`), **Merge...** (`...merge`; mnemonic M), **Open...** (`...open`, opens file in editor, only for some flows), plus the dialog close button (button set from `mergeFlowDelegate.createActions()`, inferred "Close"). Selecting a row and double-click opens the 3-way merge. 

**3-way merge viewer** (`MergeThreesideViewer`, title "Merge Revisions for <file>"; side headers "Yours"/"Result"/"Theirs"): left toolbar order: (1) **Compare Contents** popup (icon `vcs/diff.svg`; separator "Compare Contents"; items: Compare Left and Base / Right and Base / Left and Right, Compare with Base Left/Result/Right), (2) Collapse Unchanged Fragments toggle, (3) separator "Apply non-conflicting changes:", **Left** (`Diff.ApplyNonConflicts.Left`, icon `diff/applyNotConflictsLeft.svg`), **All** (`Diff.ApplyNonConflicts`, icon `diff/applyNotConflicts.svg`), **Right** (`Diff.ApplyNonConflicts.Right`, icon `diff/applyNotConflictsRight.svg`), (4) separator, **Resolve Simple Conflicts** (`Diff.MagicResolveConflicts`, icon `diff/magicResolveToolbar.svg`), **Revert Conflict Resolution** (`RevertConflictResolutionAction`), (5) `Diff.Conflicts.Additional.Actions`. Navigation F7/Shift+F7 (next/previous difference), `Diff.NextConflict`/`Diff.PreviousConflict`. Per-change gutter buttons: Accept Left/Right (Ctrl+Alt+R / Ctrl+Alt+A), Append Left/Right, Ignore Left/Right, `Diff.ResolveConflict` "Resolve Automatically" (icon `diff/magicResolve@14x14.svg`). Bottom buttons (`DiffBundle button.merge.resolve.*`): **Accept Left**, **Accept Right** (take whole side), **Apply Changes** (save result, marks file resolved; Git then stages it), **Cancel**; confirmation dialogs "Apply Changes" / "Unprocessed Changes" (buttons "Save Current Result" / "Back to Resolving") when conflicts remain. Dialog title "Merge" (`merge.files.dialog.title`) / "Merge Revisions for <file>". Right toolbar: gear (ignore policy, highlight policy, Synchronize Scrolling), Auto-scroll, Resolve Conflicts in Import Statements.

Staging-area mode equivalents: `Git.Stage.Merge`, `Git.Stage.AcceptTheirs`, `Git.Stage.AcceptYours` (first three entries of `Git.Stage.Tree.Menu`, section g).

## Final table: Git/VCS-related default shortcuts (Windows, `$default` keymap)

| Action | Action id | Shortcut |
|---|---|---|
| Accept Left Side | `Diff.ApplyLeftSide` | `Ctrl+Alt+R` |
| Accept Right Side | `Diff.ApplyRightSide` | `Ctrl+Alt+A` |
| Activate Commit Tool Window | `ActivateCommitToolWindow` | `Alt+0` |
| Activate Version Control (Git) Tool Window | `ActivateVersionControlToolWindow` | `Alt+9` |
| Add | `Git.Add` | `Ctrl+Alt+A` |
| Add to VCS | `ChangesView.AddUnversioned` | `Ctrl+Alt+A` |
| Amend Commit | `Vcs.ToggleAmendCommitMode` | `Alt+M` |
| Branches... | `Git.Branches` | `Ctrl+Shift+Backquote` |
| Group By Module | `ChangesView.GroupBy.Module` | `Ctrl+Alt+M` |
| Close Commit Dialog | `Vcs.Commit.CloseDialog` | `Esc` |
| Collapse All | `CollapseAll` | `Ctrl+Numpad-, Ctrl+-` |
| Commit Message History | `Vcs.ShowMessageHistory` | `Ctrl+M` |
| Commit... | `CheckinProject` | `Ctrl+K` |
| Commit... | `Git.Commit.Stage` | `Ctrl+K` |
| Compare Files | `CompareTwoFiles` | `Ctrl+D` |
| Compare Next File | `Diff.NextChange` | `Alt+Shift+Right` |
| Compare Previous File | `Diff.PrevChange` | `Alt+Shift+Left` |
| Compare with Same Repository Version | `Compare.SameVersion` | `Ctrl+D` |
| Copy Revision Number | `Vcs.CopyRevisionNumberAction` | `Ctrl+Alt+Shift+C` |
| Delete | `$Delete` | `Delete` |
| Delete | `git4idea.actions.ref.GitDeleteRefAction` | `Delete` |
| Delete Shelf entry | `Vcs.Shelf.Drop` | `Delete` |
| Delete Worktree | `Git.WorkingTrees.Remove` | `Delete` |
| Open in Editor (diff) | `Diff.OpenInEditor` | `F4` |
| Group By Directory | `ChangesView.GroupBy.Directory` | `Ctrl+Alt+P` |
| Drop | `Git.Stash.Drop` | `Delete` |
| Edit Changelist... | `ChangesView.Rename` | `F2, Shift+F6` |
| Edit Commit Message... | `Git.Reword.Commit` | `F2, Shift+F6` |
| Edit Source (changes browser) | `Vcs.EditSource` | `F4` |
| Expand All | `ExpandAll` | `Ctrl+Numpad+, Ctrl+=` |
| Focus Text Filter | `Vcs.Log.FocusTextFilter` | `Ctrl+L` |
| New Branch (Log branches pane) | `Git.New.Branch.In.Log` | `Ctrl+Alt+N` |
| Go to Child Commit | `Vcs.Log.GoToChild` | `Left` |
| Go To Hash/Branch/Tag | `Vcs.Log.GoToRef` | `Ctrl+F, Alt+F3` |
| Go to Parent Commit | `Vcs.Log.GoToParent` | `Right` |
| Jump to Source (Local Changes) | `ChangesView.EditSource` | `F4` |
| Jump to Source | `EditSource` | `F4` |
| Move Lines to Another Changelist... | `Vcs.MoveChangedLinesToChangelist` | `Alt+Shift+M` |
| Move to Another Changelist... | `ChangesView.Move` | `Alt+Shift+M` |
| Navigate Log to Selected Branch Head | `Git.Log.Branches.Navigate.Log.To.Selected.Branch` | `Alt+F1` |
| New Branch... | `Git.CreateNewBranch` | `Ctrl+Alt+N` |
| New Branch... | `Git.CreateNewBranch.FromCommit` | `Ctrl+Alt+N` |
| Next Change | `VcsShowNextChangeMarker` | `Ctrl+Alt+Shift+Down` |
| Next Difference | `NextDiff` | `F7` |
| Next File | `Vcs.CombinedDiff.CaretToNextBlock` | `Right, PgDn` |
| Previous Change | `VcsShowPrevChangeMarker` | `Ctrl+Alt+Shift+Up` |
| Previous Difference | `PreviousDiff` | `Shift+F7` |
| Previous File | `Vcs.CombinedDiff.CaretToPrevBlock` | `Left, PgUp` |
| Push... | `Vcs.Push` | `Ctrl+Shift+K` |
| Push... | `git4idea.actions.branch.GitPushBranchAction` | `Ctrl+Shift+K` |
| Refresh Worktrees | `Git.WorkingTrees.Refresh` | `Ctrl+Alt+Y` |
| Refresh | `Vcs.Log.Refresh` | `Ctrl+F5` |
| Rename branch | `Git.Rename.Local.Branch` | `F2, Shift+F6` |
| Rename... | `ShelvedChanges.Rename` | `F2, Shift+F6` |
| Rollback (staging) | `Git.Stage.Revert` | `Ctrl+Alt+Z` |
| Rollback Lines | `Vcs.RollbackChangedLines` | `Ctrl+Alt+Z` |
| Rollback... | `ChangesView.Revert` | `Ctrl+Alt+Z` |
| Select Opposite Diff Pane | `Diff.FocusOppositePane` | `Ctrl+Shift+Tab` |
| Set Active Changelist | `ChangesView.SetDefault` | `Ctrl+Space` |
| Shelve Silently | `ChangesView.ShelveSilently` | `Ctrl+Shift+H` |
| Show All Affected Files | `Vcs.Log.ShowAllAffected` | `Alt+Shift+A` |
| Show All Affected Files | `VcsHistory.ShowAllAffected` | `Alt+Shift+A` |
| Show Branches | `Git.ShowBranches` | `Ctrl+Shift+Backquote` |
| Show Commit Options | `ChangesView.ShowCommitOptions` | `Ctrl+O` |
| Show Commit Tooltip | `Vcs.Log.ShowTooltip` | `Ctrl+Q, Alt+Middle-click` |
| Show Diff | `Diff.ShowDiff` | `Ctrl+D` |
| Show Diff Settings Popup... | `Diff.ShowSettingsPopup` | `Ctrl+Shift+D` |
| Stage | `Git.Stage.Add` | `Ctrl+Alt+A` |
| Synchronize All | `DirDiffMenu.SynchronizeDiff.All` | `Ctrl+Enter` |
| Synchronize Selected | `DirDiffMenu.SynchronizeDiff` | `Enter` |
| Toggle Commit UI... | `ChangesView.ToggleCommitUi` | `Ctrl+K` |
| Unshelve... | `ShelveChanges.UnshelveWithDialog` | `Ctrl+Shift+U` |
| Unstage | `Git.Stage.Reset` | `Ctrl+Alt+Z` |
| Update Project | `Vcs.UpdateProject` | `Ctrl+T` |
| VCS Operations Popup... | `Vcs.QuickListPopupAction` | `Alt+Backquote` |
| Reformat Commit Message | `Vcs.ReformatCommitMessage` | `Ctrl+Alt+L` |
| Refresh File History | `Vcs.RefreshFileHistory` | `Ctrl+F5` |

Actions that look like Git actions but have **no** default Windows shortcut: Pull, Fetch, Merge, Rebase, Stash/Unstash, Resolve Conflicts, Show VCS Log, Annotate, Show History (`Vcs.ShowTabbedFileHistory`), Compare with Revision/Branch, Cherry-Pick, Reset HEAD, New Tag, Checkout in Log, Fixup/Squash/Drop, Interactive Rebase, Show Git Stash.

## Icon index (action -> New UI icon in `vendor/intellij-icons/`)

Resolved with `PlatformIconMappings.json` / module `*IconMappings.json` (old `AllIcons.X.Y` path -> `expui` path) or a same-path file under `platform/icons/src/expui`. `_dark` variant exists for each unless noted. Icons shown inline above; generic ones (not tied to an action) available in the same folder: folders `nodes/folder.svg`, branch `general/vcs.svg` (AllIcons.Vcs.Branch), tag `nodes/tag.svg`, star `nodes/star.svg` / `nodes/starEmpty.svg`, commit `vcs/commit.svg`, push `vcs/push.svg`, update/pull `vcs/update.svg`, fetch `vcs/fetch.svg`, merge `vcs/merge.svg`, refresh `general/refresh.svg`, diff `vcs/diff.svg`, history `general/history.svg`, annotate `general/listFiles.svg`, shelve `vcs/shelve.svg`, stash `module-icons/vcs-impl/stash.svg`, rollback `vcs/revert.svg`, cherry-pick `module-icons/dvcs/cherryPick.svg`, worktree `module-icons/git4idea/worktree.svg`, search `general/search.svg`, filter `general/filter.svg`, settings `general/settings.svg`, group-by/view `general/show.svg`, expand/collapse `general/expandAll.svg` / `general/collapseAll.svg`, chevrons `general/chevron*.svg`, close `general/close.svg`, arrows `general/up|down|left|right.svg`, `vcs/arrowLeft.svg`, `vcs/arrowRight.svg`, add `general/add.svg`, delete `general/delete.svg`, remove `general/remove.svg`, edit `general/edit.svg`, copy `general/copy.svg`, locate `general/locate.svg`, patch `vcs/patch.svg`, changelist `vcs/changelist.svg`, changes `vcs/changes.svg`, file types `fileTypes/*.svg`, "Git" tool window `toolwindows/vcs.svg`, log graph layout `graph/graphLayout.svg`.

Remote icon: there is no dedicated "remote" svg in `expui`; classic Git uses `nodes/` or text; (gap).
