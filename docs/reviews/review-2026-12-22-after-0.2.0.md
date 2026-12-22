# Review after 0.2.0, 2026-12-22

Scope: what changed since the [full review](full-review-2026-12-22.md) of the same day, and the whole pull request and
AI code (`src/pr`, `src/github`), which that review covered least. Checked on github.com/cli/cli#15108.

"Reproduced" = seen in the running app (for 1, 6 and 7 with a changed GitHub answer). "By code" = read, not run.

## A. Bugs

| # | Where | Problem | Checked | Status |
|---|---|---|---|---|
| 1 | `PrOverview.tsx` `timeline` | A pull request with your own review that is started but not submitted (`PENDING`, has no `submitted_at`) throws while drawing, and **the whole window goes blank**. Any unsaved merge result is lost with it. In 0.1.0 and 0.2.0 | Reproduced | Fixed |
| 2 | `App.tsx` | No error boundary anywhere: every error while drawing any panel blanks the window. This is what turns 1 from a broken tab into a lost window | Reproduced | Fixed |
| 3 | `ReviewGuide.tsx` | Compare Previous / Next File, and F7 at the last change, do nothing in the diff of the guide: they move an editor tab named `ai-guide`, which does not exist | Reproduced | Fixed |
| 4 | `ReviewGuide.tsx` | Switching to another editor tab and back returns to Map and forgets the step, the file and the viewed marks: only the active tab is mounted | Reproduced | Fixed |
| 5 | `ReviewGuide.tsx`, `PullRequestsWindow.tsx` | "Viewed" in the guide and in the file list are two separate lists: 1/12 in one, 0/12 in the other | Reproduced | Fixed |
| 6 | `PullRequestsWindow.tsx` `PrFiles` | When loading the files of a commit fails, "Loading…" stays forever and the error is not shown | Reproduced | Fixed |
| 7 | `github/api.ts` | GitHub documents `user` of reviews and comments as nullable; the prompt handles that, the UI does not | By code | Fixed with 1 |
| 8 | `PullRequestsWindow.tsx` `PrFiles` | The number next to a file is "review threads", but counts AI notes too: 1 before leaving the Files tab, 10 after coming back | Reproduced | Fixed |
| 9 | `PullRequestsWindow.tsx` `openGuide` | The guide keeps the pull request as it was when the tab was opened. After Refresh with new commits it still explains and shows the old version | By code | Fixed |
| 10 | `PullRequestsWindow.tsx` | Switching the repository while a pull request is open asks the new repository for the old number first | By code | Fixed (the details are keyed) |

## B. UI

- 11. The overview of a merged or closed pull request says "wants to merge 6 commits". GitHub says "merged". Fixed.
- 12. In a tool window of the default width "Open on GitHub ↗" and "Checks passed" break into two lines. Fixed.
- 13. With the Git window open, the header of a pull request takes about 40% of the height of its tool window; the file list
  shows eight rows. Fixed.

## C. Architecture and code

- 14. Running an agent (choose it, make a folder, run, clean up, turn errors into advice) was written inside `explain()`.
  A second use would have copied it. Now `src/pr/ai/run.ts`.
- 15. "A value with subscribers" is written by hand in 11 modules. `ai/state.ts` has a small generic one that could serve the
  simple cases. Now `src/util/observable.ts`; all of them use it.
- 16. The key of a pull request is built in four places although `prKey` exists. Fixed.
- 17. Agent names are listed in three places (`agents.ts`, `ExplainStatus.tsx`, `SettingsDialog.tsx`). Fixed.
- 18. `Guide` in `ReviewGuide.tsx` is one component of 300 lines with six pieces of state. Fixing 4 and 5 means moving that state
  to a store per pull request, which also splits it. Fixed.
- 19. Files in `ai-cache` are never deleted. They are small, but hold text about private repositories. Fixed.
- 20. `JSON.parse(localStorage…)` without a guard in five places: one damaged value stops the app from starting. Fixed.
- 21. CI uses actions built for Node.js 20, which GitHub has deprecated. Fixed.

Fixes 1, 2, 7 and 10 came with the questions about pull requests (Ask), which are built on 14 and 16. The rest followed:

- 4, 5, 18: the place in the guide is in `ai/guideState.ts`, "viewed" is one list in `pr/viewed.ts`, the lists of the guide
  are in `ai/GuideLists.tsx`. Next File in Route switches to Files.
- 9: the guide reads the current version of the pull request. If it changed, the guide offers to explain it again.
- 19: a new explanation deletes those of earlier versions of the same pull request; Settings › Tools › AI Explanations
  deletes everything.
- 20: `stored()`; a structure test keeps `JSON.parse(localStorage…)` out of other modules.

No unused exports, no import cycles. The one repeated block of 6+ lines (`BranchesPane`, `ChangedFiles`) is now `ui/ExpandButtons.tsx`.

Good: agents get no tools, an empty folder that is always deleted, and the pull request marked as data; what they return is
checked against the diff before it is shown; results of cancelled runs cannot overwrite newer ones; writing of working
files goes through one queue that asks before overwriting.
