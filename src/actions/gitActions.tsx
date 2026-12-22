// All user-level Git actions (dialogs + background task + JetBrains-style balloons), the
// "Git" main menu, the Branches popup entry point, keyboard shortcuts and context menu providers.
// The exported names/signatures of `actions`, initGitActions, showBranchesPopup, showVcsMenu are a
// contract used by other modules.
import type { ProcResult } from "../backend";
import { openSettings } from "../settings/SettingsDialog";
import { backend } from "../backend";
import { EMPTY, INDEX, WORKING } from "../git/repo";
import type { Branch, Commit, StatusFile } from "../git/types";
import { getState, repo, refreshAll, runTask } from "../store";
import { openProject } from "../project/openProject";
import { showMenu, notify, messageDialog, confirmDialog, inputDialog, type MenuItem } from "../ui/overlays";
import { registerCommand, registerMenu, registerShortcut } from "./registry";
import { emit, openDiff, openFile, openFileRevision, setLeft, showGitTab, wbState, type DiffRequest } from "../workbench";
import { saveAll } from "../editor/FileEditor";
import { formatDate, plural, shortHash } from "../util/format";
import { openBranchesPopup } from "../branches/BranchesPopup";
import { errMsg, type Rect } from "../dialogs/common";
import { showNewBranchDialog } from "../dialogs/NewBranchDialog";
import { showPushDialog, type PushEntry, type PushPlan } from "../dialogs/PushDialog";
import { showRollbackDialog } from "../dialogs/RollbackDialog";
import { showStashDialog, showUnstashDialog } from "../dialogs/StashDialogs";
import {
  showUpdateMethodDialog,
  showResetDialog,
  showPullDialog,
  showMergeDialog,
  showTagDialog,
  showCloneDialog,
  showPatchDialog,
  showApplyPatchDialog,
  showRemotesDialog,
  pickFromList,
  type PickItem,
  type UpdateMethod,
} from "../dialogs/SimpleDialogs";
// Modules provided by other features.
import { showFileHistory as openFileHistory } from "../history/FileHistoryTab";
import { showCompareBranches, showDiffWithWorkingTree as openDiffWithWorkingTree } from "../compare/CompareBranches";
import { showRepositoryAtRevision as openRepositoryAtRevision } from "../compare/RepoAtRevision";
import { showConflictsDialog } from "../dialogs/ConflictsDialog";
import { showInteractiveRebaseDialog } from "../dialogs/InteractiveRebaseDialog";

// ------------------------------------------------------------------ helpers

const hasRepo = () => !!getState().repo;
const curBranch = () => getState().status?.branch ?? null;
const curLabel = () => curBranch() ?? "HEAD";
const OP_NAMES = { merge: "Merge", rebase: "Rebase", "cherry-pick": "Cherry-Pick", revert: "Revert" } as const;

function out(res: ProcResult) {
  return (res.stderr + "\n" + res.stdout).trim();
}

/** Result of an operation that may stop with conflicts. Returns true when it completed. */
async function finishOp(title: string, res: ProcResult | undefined): Promise<boolean> {
  if (!res) return false;
  if (res.code === 0) return true;
  await refreshAll();
  let conflicts = false;
  try {
    conflicts = (await repo().status()).files.some((f) => f.kind === "conflict");
  } catch {
    /* ignore */
  }
  if (conflicts) {
    await resolveConflicts();
    return false;
  }
  notify({ type: "error", title: `${title} failed`, message: out(res) });
  return false;
}

async function fetchRemotes(): Promise<boolean> {
  const res = await runTask("Fetching", () => repo().fetch());
  if (res && res.code === 0) return true;
  notify({ type: "error", title: "Fetch failed", message: res ? out(res) : undefined });
  return false;
}

async function oldestFirst(hashes: string[]): Promise<string[]> {
  const r = await repo().q(["rev-list", "--topo-order", "--max-count=50000", "HEAD"], { allowFail: true });
  const order = new Map(r.stdout.split("\n").filter(Boolean).map((h, i) => [h, i] as const));
  return [...hashes].sort((a, b) => (order.get(b) ?? -1) - (order.get(a) ?? -1));
}

function remoteOf(ref: string): { remote: string; branch: string } {
  const names = getState().remotes.map((r) => r.name);
  const rem = names.filter((n) => ref.startsWith(n + "/")).sort((a, b) => b.length - a.length)[0];
  if (rem) return { remote: rem, branch: ref.slice(rem.length + 1) };
  const i = ref.indexOf("/");
  return { remote: ref.slice(0, i), branch: ref.slice(i + 1) };
}

async function ensureRemote(): Promise<boolean> {
  if (getState().remotes.length) return true;
  notify({ type: "warning", title: "No remotes defined", message: "Define a remote first." });
  await showRemotesDialog();
  return getState().remotes.length > 0;
}

// ------------------------------------------------------------------ checkout

const OVERWRITE_RE = /would be overwritten|Please commit your changes or stash|Your local changes/i;

async function checkoutFlow(label: string, run: (force: boolean) => Promise<unknown>, doneTitle: string): Promise<boolean> {
  await saveAll();
  const err = await runTask(`Checking out ${label}`, async () => {
    try {
      await run(false);
      return null;
    } catch (e) {
      return e as Error;
    }
  });
  if (err === undefined) return false;
  if (err === null) {
    notify({ type: "success", title: doneTitle });
    return true;
  }
  const msg = errMsg(err);
  if (!OVERWRITE_RE.test(msg)) {
    notify({ type: "error", title: "Checkout failed", message: msg });
    return false;
  }
  const files = msg
    .split("\n")
    .filter((l) => /^\s+\S/.test(l))
    .map((l) => l.trim());
  const choice = await messageDialog(
    "Git Checkout Problem",
    `Local changes would be overwritten by checkout of ${label}.\nGit can stash them, checkout, and unstash (Smart Checkout), or discard them (Force Checkout).` + (files.length ? "\n\n" + files.join("\n") : ""),
    [
      { key: "smart", text: "Smart Checkout", primary: true },
      { key: "force", text: "Force Checkout" },
      { key: "cancel", text: "Don't Checkout" },
    ],
    { icon: "warning", width: 560 },
  );
  if (choice === "force") {
    const r = await runTask(`Checking out ${label}`, async () => {
      await run(true);
      return true;
    });
    if (r) notify({ type: "success", title: doneTitle });
    return !!r;
  }
  if (choice !== "smart") return false;
  const res = await runTask("Smart checkout", async () => {
    const head = (await repo().revParse("HEAD")) ?? "HEAD";
    await repo().run(["stash", "push", "--include-untracked", "-m", `Uncommitted changes before Checkout at ${shortHash(head)}`]);
    try {
      await run(false);
    } catch (e) {
      await repo().run(["stash", "pop"], { allowFail: true });
      throw e;
    }
    return repo().run(["stash", "pop"], { allowFail: true });
  });
  if (!res) return false;
  notify({ type: "success", title: doneTitle });
  if (res.code !== 0) await finishOp("Unstash", res);
  return true;
}

async function checkoutBranch(b: Branch): Promise<boolean> {
  if (b.type === "tag") return checkoutDetached(b.name, `Checked out tag ${b.name}`);
  if (b.type === "local") {
    if (b.current) return true;
    return checkoutFlow(b.name, (force) => repo().run(["checkout", ...(force ? ["--force"] : []), b.name, "--"]), `Checked out ${b.name}`);
  }
  const local = b.name.split("/").slice(1).join("/");
  const exists = !!(await repo().revParse("refs/heads/" + local));
  return checkoutFlow(
    b.name,
    (force) => (exists ? repo().run(["checkout", ...(force ? ["--force"] : []), local, "--"]) : repo().run(["checkout", ...(force ? ["--force"] : []), "-b", local, "--track", b.name])),
    exists ? `Checked out ${local}` : `Checked out new branch ${local} from ${b.name}`,
  );
}

function checkoutDetached(rev: string, title?: string): Promise<boolean> {
  return checkoutFlow(rev, (force) => repo().run(["checkout", ...(force ? ["--force"] : []), "--detach", rev, "--"]), title ?? `Checked out ${shortHash(rev)} (detached HEAD)`);
}

async function checkout(b: Branch): Promise<void> {
  await checkoutBranch(b);
}

async function checkoutRevision(hash: string): Promise<void> {
  await checkoutDetached(hash);
}

async function checkoutTagOrRevisionDialog(): Promise<void> {
  const v = await inputDialog("Checkout", "Enter reference (branch, tag) name or commit hash:", "", { okText: "Checkout" });
  if (!v) return;
  const input = v.trim();
  const hash = await repo().revParse(input);
  if (!hash) {
    notify({ type: "error", title: "Checkout failed", message: `Cannot resolve '${input}' to a commit` });
    return;
  }
  if (await repo().revParse("refs/heads/" + input)) await checkoutFlow(input, (force) => repo().run(["checkout", ...(force ? ["--force"] : []), input, "--"]), `Checked out ${input}`);
  else await checkoutDetached(input, `Checked out ${input} (detached HEAD)`);
}

async function newBranchDialog(from?: string): Promise<void> {
  if (!hasRepo()) return;
  const base = from ?? curLabel();
  const o = await showNewBranchDialog(base);
  if (!o) return;
  const start = from ?? null;
  if (o.checkout) {
    await checkoutFlow(
      o.name,
      (force) => repo().run(["checkout", ...(force ? ["--force"] : []), o.overwrite ? "-B" : "-b", o.name, ...(start ? [start] : [])]),
      `Checked out new branch ${o.name} from ${base}`,
    );
  } else {
    const r = await runTask("Creating branch", () => repo().createBranch(o.name, start, false, o.overwrite));
    if (r) notify({ type: "success", title: `Created branch ${o.name} from ${base}` });
  }
}

async function checkoutAndRebase(b: Branch): Promise<void> {
  const prev = curBranch();
  if (!prev) return notify({ type: "error", title: "Cannot rebase", message: "HEAD is detached" });
  if (!(await checkoutBranch(b))) return;
  await rebaseCurrentOnto(prev);
}

// ------------------------------------------------------------------ remote operations

async function fetchAction(): Promise<void> {
  if (!hasRepo()) return;
  if (!(await ensureRemote())) return;
  if (await fetchRemotes()) notify({ type: "info", title: "Fetch successful" });
}

interface PullFlowOpts {
  remote?: string;
  branch?: string;
  rebase?: boolean;
  ffOnly?: boolean;
  noFf?: boolean;
  squash?: boolean;
  noCommit?: boolean;
  autostash?: boolean;
}

async function pullFlow(o: PullFlowOpts, title = "Pulling"): Promise<boolean> {
  await saveAll();
  const trackRef = o.remote && o.branch ? `${o.remote}/${o.branch}` : getState().status?.upstream ?? null;
  const r = await runTask(title, async () => {
    const before = trackRef ? await repo().revParse(trackRef) : null;
    const args = ["pull", "--no-edit", o.rebase ? "--rebase" : "--no-rebase"];
    if (o.autostash) args.push("--autostash");
    if (o.ffOnly) args.push("--ff-only");
    if (o.noFf) args.push("--no-ff");
    if (o.squash) args.push("--squash");
    if (o.noCommit) args.push("--no-commit");
    if (o.remote) args.push(o.remote);
    if (o.branch) args.push(o.branch);
    const res = await repo().run(args, { allowFail: true, env: { GIT_EDITOR: "true" } });
    const after = trackRef ? await repo().revParse(trackRef) : null;
    let files = 0;
    let commits = 0;
    if (before && after && before !== after) {
      commits = Number((await repo().q(["rev-list", "--count", `${before}..${after}`], { allowFail: true })).stdout.trim()) || 0;
      files = (await repo().q(["diff", "--name-only", before, after], { allowFail: true })).stdout.split("\n").filter(Boolean).length;
    }
    return { res, files, commits };
  });
  if (!r) return false;
  if (!(await finishOp("Update", r.res))) return false;
  if (r.commits > 0) notify({ type: "success", title: `${plural(r.files, "file")} updated in ${plural(r.commits, "commit")}` });
  else notify({ type: "info", title: "All files are up-to-date" });
  return true;
}

async function updateWith(method: UpdateMethod): Promise<void> {
  const st = getState().status;
  if (!st?.upstream) {
    if (getState().remotes.length) await fetchRemotes();
    notify({ type: "warning", title: "Can't update", message: `No tracked branch for '${st?.branch ?? "HEAD"}'. Fetched remote changes only.` });
    return;
  }
  await pullFlow({ rebase: method === "rebase", autostash: true }, "Updating");
}

async function updateProject(): Promise<void> {
  if (!hasRepo()) return;
  const m = await showUpdateMethodDialog();
  if (!m) return;
  await updateWith(m);
}

async function pullDialog(): Promise<void> {
  if (!hasRepo()) return;
  if (!(await ensureRemote())) return;
  const o = await showPullDialog();
  if (!o) return;
  await pullFlow({ ...o, autostash: true });
}

async function pullIntoCurrent(remoteBranch: string, rebase: boolean): Promise<void> {
  const { remote, branch } = remoteOf(remoteBranch);
  await pullFlow({ remote, branch, rebase, autostash: true });
}

async function pushDialog(opts?: { upTo?: string; branch?: string }): Promise<void> {
  if (!hasRepo()) return;
  if (!opts?.branch && !curBranch()) return void notify({ type: "warning", title: "Can't push", message: "HEAD is detached. Check out a branch first." });
  if (!(await ensureRemote())) return;
  await saveAll();
  const plan = await showPushDialog(opts ?? {});
  if (!plan) return;
  await executePush(plan);
}

async function executePush(plan: PushPlan): Promise<void> {
  for (const e of plan.entries) await pushEntry(e, plan.force, plan.tags, 0);
}

async function pushEntry(e: PushEntry, force: boolean, tags: boolean, attempt: number): Promise<void> {
  const res = await runTask(`Pushing ${e.branch}`, () => repo().push({ remote: e.remote, source: e.source, target: e.target, setUpstream: e.setUpstream, force, tags }));
  if (!res) return;
  if (res.code === 0) {
    notify({
      type: "success",
      title: e.isNew ? `Pushed ${e.branch} to new branch ${e.remote}/${e.target}` : `Pushed ${plural(e.count, "commit")} to ${e.remote}/${e.target}`,
    });
    return;
  }
  const text = out(res);
  // Merge and Rebase work on the checked out branch only.
  const isCurrent = e.branch === curBranch();
  if (!force && attempt < 2 && /rejected|non-fast-forward|fetch first|failed to push some refs/i.test(text) && !/Permission|authentication|denied|Could not read/i.test(text)) {
    const choice = await messageDialog(
      "Push Rejected",
      `Push of branch ${e.branch} to ${e.remote}/${e.target} was rejected because the remote contains work that you do not have locally.\n${isCurrent ? "Merge or rebase your changes with the remote branch and push again." : `To merge or rebase, check out ${e.branch} first.`}`,
      [
        ...(isCurrent
          ? [
              { key: "merge", text: "Merge", primary: true },
              { key: "rebase", text: "Rebase" },
            ]
          : []),
        { key: "force", text: "Force Push" },
        { key: "cancel", text: "Cancel", primary: !isCurrent },
      ],
      { icon: "warning", width: 560 },
    );
    if (choice === "force") return pushEntry(e, true, tags, attempt + 1);
    if (choice === "merge" || choice === "rebase") {
      if (!(await pullFlow({ remote: e.remote, branch: e.target, rebase: choice === "rebase", autostash: true }, "Updating"))) return;
      const outgoing = await repo().outgoing(e.source, e.remote, e.target).catch(() => [] as Commit[]);
      return pushEntry({ ...e, count: outgoing.length || e.count, isNew: false }, false, tags, attempt + 1);
    }
    return;
  }
  notify({ type: "error", title: "Push failed", message: text });
}

async function pushUpToHere(hash: string): Promise<void> {
  await pushDialog({ upTo: hash });
}

async function pushBranch(b: Branch): Promise<void> {
  await pushDialog({ branch: b.name });
}

// ------------------------------------------------------------------ working tree

async function commitDialog(): Promise<void> {
  if (!hasRepo()) return;
  await saveAll();
  setLeft("commit");
  setTimeout(() => emit("commit:focus"), 60);
}

async function rollbackDialog(paths?: string[]): Promise<void> {
  if (!hasRepo()) return;
  await saveAll();
  await refreshAll();
  const files = (getState().status?.files ?? []).filter((f) => f.kind !== "unversioned");
  if (!files.length) return void notify({ type: "info", title: "No changes to rollback" });
  const match = (f: StatusFile) => !paths || paths.some((p) => p === "" || f.path === p || f.path.startsWith(p + "/") || f.orig === p);
  const pre = new Set(files.filter(match).map((f) => f.path));
  if (!pre.size) return void notify({ type: "info", title: "No changes to rollback", message: "The selection has no uncommitted changes." });
  const r = await showRollbackDialog(files, pre);
  if (!r) return;
  await runTask("Rolling back changes", () => repo().rollback(r.files, r.deleteAdded));
  emit("files:reload", { paths: r.files.map((f) => f.path) });
}

async function stashDialog(): Promise<void> {
  if (!hasRepo()) return;
  const o = await showStashDialog();
  if (!o) return;
  await saveAll();
  const res = await runTask("Stashing changes", () => repo().stashPush(o.message, o));
  if (res && /No local changes to save/i.test(res.stdout + res.stderr)) notify({ type: "warning", title: "No local changes to save" });
}

async function unstashDialog(): Promise<void> {
  if (!hasRepo()) return;
  const o = await showUnstashDialog();
  if (!o) return;
  await saveAll();
  if (o.branch) {
    const r = await runTask("Unstashing", () => repo().stashBranch(o.ref, o.branch!));
    if (r) notify({ type: "success", title: `Created branch ${o.branch} from ${o.ref}` });
    return;
  }
  const res = await runTask("Unstashing", () => repo().stashApply(o.ref, o.pop, o.reinstateIndex));
  if (await finishOp("Unstash", res)) notify({ type: "success", title: o.pop ? `Stash ${o.ref} popped` : `Stash ${o.ref} applied` });
}

// ------------------------------------------------------------------ branches & tags

async function compareWithCurrent(b: Branch): Promise<void> {
  showCompareBranches(b.name, curLabel());
}

async function showDiffWithWorkingTree(ref: string): Promise<void> {
  openDiffWithWorkingTree(ref);
}

async function rebaseCurrentOnto(ref: string): Promise<void> {
  if (!hasRepo()) return;
  await saveAll();
  const cur = curLabel();
  const res = await runTask("Rebasing", () => repo().run(["rebase", "--autostash", ref], { allowFail: true, env: { GIT_EDITOR: "true" } }));
  if (await finishOp("Rebase", res)) notify({ type: "success", title: /up to date/i.test(res!.stdout) ? `${cur} is up to date with ${ref}` : `Rebased ${cur} onto ${ref}` });
}

async function mergeWith(ref: string, o: { noFf?: boolean; ffOnly?: boolean; squash?: boolean; noCommit?: boolean; message?: string } = {}): Promise<void> {
  await saveAll();
  const cur = curLabel();
  const res = await runTask("Merging", () => {
    const args = ["merge", "--autostash"];
    if (o.noFf) args.push("--no-ff");
    if (o.ffOnly) args.push("--ff-only");
    if (o.squash) args.push("--squash");
    if (o.noCommit) args.push("--no-commit");
    if (o.message) args.push("-m", o.message);
    else args.push("--no-edit");
    args.push(ref);
    return repo().run(args, { allowFail: true, env: { GIT_EDITOR: "true" } });
  });
  if (!(await finishOp("Merge", res))) return;
  notify(/Already up to date/i.test(res!.stdout) ? { type: "info", title: "Already up to date" } : { type: "success", title: `Merged ${ref} into ${cur}` });
}

async function mergeIntoCurrent(ref: string): Promise<void> {
  if (!hasRepo()) return;
  await mergeWith(ref);
}

async function mergeDialog(): Promise<void> {
  if (!hasRepo()) return;
  const o = await showMergeDialog();
  if (!o) return;
  await mergeWith(o.ref, o);
}

async function rebaseDialog(): Promise<void> {
  if (!hasRepo()) return;
  const items: PickItem[] = getState()
    .branches.filter((b) => !(b.type === "local" && b.current))
    .map((b) => ({ id: b.name, label: b.name, hint: b.type }));
  const ref = await pickFromList("Rebase " + curLabel(), items, { prompt: `Rebase '${curLabel()}' onto:`, okText: "Rebase" });
  if (ref) await rebaseCurrentOnto(ref);
}

async function renameBranch(b: Branch): Promise<void> {
  const taken = new Set(getState().branches.filter((x) => x.type === "local").map((x) => x.name));
  const n = await inputDialog("Rename Branch", `Rename branch ${b.name} to:`, b.name, {
    okText: "Rename",
    validate: (v) => (v.trim() === b.name ? "" : taken.has(v.trim()) ? `Branch '${v.trim()}' already exists` : /\s|^-|\.\.|[~^:?*[\\]/.test(v.trim()) ? "Invalid branch name" : null),
  });
  if (!n || n.trim() === b.name) return;
  await runTask("Renaming branch", () => repo().renameBranch(b.name, n.trim()));
}

async function deleteBranches(bs: Branch[]): Promise<void> {
  const locals = bs.filter((b) => b.type === "local");
  const remotes = bs.filter((b) => b.type === "remote");
  const current = locals.find((b) => b.current);
  if (current) notify({ type: "error", title: "Cannot delete branch", message: `Cannot delete the branch '${current.name}' which is currently checked out.` });
  const deletable = locals.filter((b) => !b.current);
  const deleted: Branch[] = [];
  for (const b of deletable) {
    let res = await runTask(`Deleting branch ${b.name}`, () => repo().run(["branch", "-d", b.name], { allowFail: true }));
    if (!res) continue;
    if (res.code !== 0 && /not fully merged/i.test(res.stderr)) {
      const ok = await confirmDialog("Branch Deletion Failed", `The branch '${b.name}' is not fully merged.\nDo you want to delete it anyway?`, "Force Delete", "Cancel");
      if (!ok) continue;
      res = await runTask(`Deleting branch ${b.name}`, () => repo().run(["branch", "-D", b.name], { allowFail: true }));
      if (!res) continue;
    }
    if (res.code === 0) deleted.push(b);
    else notify({ type: "error", title: `Cannot delete branch ${b.name}`, message: out(res) });
  }
  if (deleted.length) {
    notify({
      type: "info",
      title: deleted.length === 1 ? `Deleted branch ${deleted[0].name}` : `Deleted branches: ${deleted.map((b) => b.name).join(", ")}`,
      actions: [
        {
          text: "Restore",
          run: () => {
            runTask("Restoring branches", async () => {
              for (const b of deleted) await repo().createBranch(b.name, b.hash, false);
            });
          },
        },
      ],
    });
  }
  if (remotes.length) {
    const names = remotes.map((b) => b.name).join("\n");
    if (!(await confirmDialog("Delete Remote Branch", `Do you want to delete the remote branch${remotes.length > 1 ? "es" : ""}?\n${names}\nThis cannot be undone.`, "Delete", "Cancel"))) return;
    for (const b of remotes) {
      const ok = await runTask(`Deleting remote branch ${b.name}`, async () => {
        await repo().deleteRemoteBranch(b.name);
        return true;
      });
      if (ok) notify({ type: "info", title: `Deleted remote branch ${b.name}` });
    }
  }
}

async function updateBranches(bs: Branch[]): Promise<void> {
  const locals = bs.filter((b) => b.type === "local");
  if (!locals.length) return;
  const updated: string[] = [];
  const failed: string[] = [];
  const noTrack: string[] = [];
  for (const b of locals) {
    if (!b.upstream) {
      noTrack.push(b.name);
      continue;
    }
    if (b.current) {
      await updateWith((localStorage.getItem("gv.updateMethod") as UpdateMethod | null) ?? "merge");
      continue;
    }
    const { remote, branch } = remoteOf(b.upstream);
    const res = await runTask(`Updating ${b.name}`, () => repo().run(["fetch", remote, `${branch}:${b.name}`], { allowFail: true }));
    if (res && res.code === 0) updated.push(b.name);
    else failed.push(b.name);
  }
  if (updated.length) notify({ type: "success", title: `Updated ${updated.join(", ")}` });
  if (failed.length) notify({ type: "warning", title: "Cannot update", message: `Could not fast-forward: ${failed.join(", ")}` });
  if (noTrack.length) notify({ type: "warning", title: "Cannot update", message: `No tracked branch for: ${noTrack.join(", ")}` });
}

async function newTagDialog(rev: string): Promise<void> {
  if (!hasRepo()) return;
  const o = await showTagDialog(rev || "HEAD");
  if (!o) return;
  const ok = await runTask("Creating tag", async () => {
    const args = ["tag", ...(o.force ? ["-f"] : []), ...(o.message ? ["-a", "-m", o.message] : []), o.name, o.rev];
    await repo().run(args);
    return true;
  });
  if (ok) notify({ type: "success", title: `Created tag ${o.name} successfully` });
}

async function deleteTag(name: string): Promise<void> {
  const obj = (await repo().q(["rev-parse", "--verify", "refs/tags/" + name], { allowFail: true })).stdout.trim();
  const ok = await runTask("Deleting tag", async () => {
    await repo().deleteTag(name);
    return true;
  });
  if (!ok) return;
  notify({
    type: "info",
    title: `Deleted tag ${name}`,
    actions: obj ? [{ text: "Restore", run: () => void runTask("Restoring tag", () => repo().run(["update-ref", "refs/tags/" + name, obj])) }] : undefined,
  });
}

// ------------------------------------------------------------------ commits

async function sortedByAge(hashes: string[]) {
  return oldestFirst(hashes);
}

function commitLabel(c: { hash: string; subject: string }) {
  return `${shortHash(c.hash)} ${c.subject}`;
}

async function cherryPick(hashes: string[]): Promise<void> {
  if (!hasRepo() || !hashes.length) return;
  await saveAll();
  const ordered = await sortedByAge(hashes);
  const res = await runTask("Cherry-picking", () => repo().cherryPick(ordered));
  if (!(await finishOp("Cherry-pick", res))) return;
  if (ordered.length === 1) {
    const d = await repo().commitDetails(ordered[0]).catch(() => null);
    notify({ type: "success", title: "Cherry-picked " + (d ? commitLabel(d) : shortHash(ordered[0])) });
  } else notify({ type: "success", title: `Cherry-picked ${ordered.length} commits` });
}

async function revertCommits(hashes: string[]): Promise<void> {
  if (!hasRepo() || !hashes.length) return;
  await saveAll();
  const ordered = (await sortedByAge(hashes)).reverse();
  const res = await runTask("Reverting", () => repo().revert(ordered));
  if (!(await finishOp("Revert", res))) return;
  notify({ type: "success", title: ordered.length === 1 ? `Reverted ${shortHash(ordered[0])}` : `Reverted ${ordered.length} commits` });
}

async function showRepositoryAtRevision(hash: string): Promise<void> {
  openRepositoryAtRevision(hash);
}

async function compareWithLocal(hash: string): Promise<void> {
  if (!hasRepo()) return;
  await saveAll();
  const files = await runTask("Comparing", () => repo().diffFiles(hash, WORKING));
  if (!files) return;
  if (!files.length) return void notify({ type: "info", title: "No differences", message: `The working tree is identical to ${shortHash(hash)}.` });
  const label = shortHash(hash);
  const chain: DiffRequest[] = files.map((f) => ({
    title: f.path,
    left: f.kind === "added" ? { rev: EMPTY, path: f.path, label } : { rev: hash, path: f.orig ?? f.path, label },
    right: f.kind === "deleted" ? { rev: EMPTY, path: f.path, label: "Local" } : { rev: WORKING, path: f.path, label: "Local" },
  }));
  openDiff(chain, 0, "diff:local:" + hash);
}

async function resetCurrentBranchToHere(hash: string): Promise<void> {
  if (!hasRepo()) return;
  const mode = await showResetDialog(hash, hash === "HEAD" ? "HEAD" : shortHash(hash));
  if (!mode) return;
  await saveAll();
  await runTask("Resetting", () => repo().reset(hash, mode));
}

async function undoCommit(hash: string): Promise<void> {
  if (!hasRepo()) return;
  const st = getState().status;
  if (!st || st.oid !== hash) return void notify({ type: "error", title: "Can't undo commit", message: "Only the last commit of the current branch can be undone." });
  if ((await repo().isPushed(hash)) && !(await confirmDialog("Undo Commit", "This commit has already been pushed.\nUndo it anyway?", "Undo", "Cancel"))) return;
  const d = await repo().commitDetails(hash);
  const ok = await runTask("Undoing commit", async () => {
    if (d.parents.length) await repo().reset("HEAD~1", "soft");
    else await repo().run(["update-ref", "-d", "HEAD"]);
    return true;
  });
  if (!ok) return;
  setLeft("commit");
  setTimeout(() => {
    emit("commit:setMessage", d.body);
    emit("commit:focus");
  }, 120);
}

async function editCommitMessage(hash: string): Promise<void> {
  if (!hasRepo()) return;
  const st = getState().status;
  if (st && st.oid === hash) {
    const d = await repo().commitDetails(hash);
    const msg = await inputDialog("Edit Commit Message", "Commit message:", d.body, { multiline: true, okText: "OK" });
    if (msg === undefined || msg.trim() === d.body.trim()) return;
    await saveAll();
    await runTask("Editing commit message", () => repo().run(["commit", "--amend", "--only", "--allow-empty", "-F", "-"], { input: msg.trim() + "\n" }));
    return;
  }
  await showInteractiveRebaseDialog(hash, { action: "reword", hashes: [hash] });
}

async function autosquash(hash: string, kind: "fixup" | "squash"): Promise<void> {
  const d = await repo().commitDetails(hash);
  if (await repo().hasMergesSince(d.parents[0] ?? null)) {
    const name = kind === "fixup" ? "Fixup" : "Squash Into";
    await messageDialog(name, "There are merge commits after the selected commit; the rebase would remove them from the history.", undefined, { icon: "warning" });
    return;
  }
  const env = { GIT_EDITOR: "true", GIT_SEQUENCE_EDITOR: "true" };
  const made = await runTask(kind === "fixup" ? "Creating fixup commit" : "Creating squash commit", async () => {
    await repo().run(["commit", "--no-edit", `--${kind}=${hash}`], { env });
    return true;
  });
  if (!made) return;
  const res = await runTask("Squashing commits", () => repo().run(["rebase", "-i", "--autosquash", "--autostash", d.parents[0] ?? "--root"], { allowFail: true, env }));
  await finishOp("Rebase", res);
}

async function fixupOrSquash(hash: string, kind: "fixup" | "squash"): Promise<void> {
  if (!hasRepo()) return;
  await saveAll();
  await refreshAll();
  const staged = (getState().status?.files ?? []).some((f) => f.staged && f.kind !== "unversioned");
  if (staged) await autosquash(hash, kind);
  else await showInteractiveRebaseDialog(hash, { action: kind, hashes: [hash] });
}

const fixup = (hash: string) => fixupOrSquash(hash, "fixup");
const squashInto = (hash: string) => fixupOrSquash(hash, "squash");

async function dropCommits(hashes: string[]): Promise<void> {
  if (!hashes.length) return;
  const ordered = await sortedByAge(hashes);
  await showInteractiveRebaseDialog(ordered[0], { action: "drop", hashes: ordered });
}

async function squashCommits(hashes: string[]): Promise<void> {
  if (hashes.length < 2) return void notify({ type: "warning", title: "Can't squash", message: "Select at least two commits." });
  const ordered = await sortedByAge(hashes);
  await showInteractiveRebaseDialog(ordered[0], { action: "squash", hashes: ordered });
}

async function interactiveRebaseFromHere(hash: string): Promise<void> {
  await showInteractiveRebaseDialog(hash);
}

async function createPatch(hashes: string[]): Promise<void> {
  if (!hasRepo() || !hashes.length) return;
  const ordered = await sortedByAge(hashes);
  const text = await runTask("Creating patch", () => repo().formatPatch(ordered));
  if (text !== undefined) await showPatchDialog("Create Patch", text);
}

async function createPatchFromLocalChanges(): Promise<void> {
  if (!hasRepo()) return;
  await saveAll();
  const text = await runTask("Creating patch", () => repo().diffPatch([]));
  if (text === undefined) return;
  if (!text.trim()) return void notify({ type: "info", title: "No changes to create a patch from" });
  await showPatchDialog("Create Patch from Local Changes", text);
}

async function applyPatchText(text: string): Promise<void> {
  const res = await runTask("Applying patch", () => repo().run(["apply", "--whitespace=nowarn", "-"], { input: text, allowFail: true }));
  if (!res) return;
  if (res.code === 0) notify({ type: "success", title: "Patch applied successfully" });
  else notify({ type: "error", title: "Apply patch failed", message: out(res) });
}

async function applyPatchDialog(): Promise<void> {
  if (!hasRepo()) return;
  const t = await showApplyPatchDialog("");
  if (t) await applyPatchText(t);
}

async function applyPatchFromClipboard(): Promise<void> {
  if (!hasRepo()) return;
  let t = "";
  try {
    t = await navigator.clipboard.readText();
  } catch {
    /* fall through to dialog */
  }
  if (!/^(diff --git|---|From )/m.test(t)) {
    const d = await showApplyPatchDialog(t);
    if (d) await applyPatchText(d);
    return;
  }
  await applyPatchText(t.endsWith("\n") ? t : t + "\n");
}

// ------------------------------------------------------------------ operations in progress

async function resolveConflicts(): Promise<void> {
  await showConflictsDialog();
}

async function continueOperation(): Promise<void> {
  if (!hasRepo()) return;
  await saveAll();
  const st = await repo().status();
  const op = st.operation;
  if (!op) return void notify({ type: "info", title: "No operation in progress" });
  if (st.files.some((f) => f.kind === "conflict")) {
    await resolveConflicts();
    await refreshAll();
    if ((await repo().status()).files.some((f) => f.kind === "conflict")) return;
  }
  const res = await runTask(`Continuing ${OP_NAMES[op].toLowerCase()}`, () => repo().operationCmd(op, "continue"));
  if (await finishOp(OP_NAMES[op], res)) notify({ type: "success", title: `${OP_NAMES[op]} completed` });
}

async function skipRebase(): Promise<void> {
  if (!hasRepo()) return;
  const res = await runTask("Skipping commit", () => repo().operationCmd("rebase", "skip"));
  await finishOp("Rebase", res);
}

async function abortOperation(): Promise<void> {
  if (!hasRepo()) return;
  const op = (await repo().status()).operation;
  if (!op) return void notify({ type: "info", title: "No operation in progress" });
  const name = OP_NAMES[op];
  if (!(await confirmDialog(`Abort ${name}`, `Do you want to abort the ${name.toLowerCase()} in progress?\nAll changes made by it will be discarded.`, `Abort ${name}`, "Cancel"))) return;
  const res = await runTask(`Aborting ${name.toLowerCase()}`, () => repo().operationCmd(op, "abort"));
  if (res && res.code === 0) notify({ type: "info", title: `${name} aborted` });
  else if (res) notify({ type: "error", title: `Abort ${name} failed`, message: out(res) });
}

// ------------------------------------------------------------------ files

async function showFileHistory(path: string): Promise<void> {
  openFileHistory(path);
}

async function compareWithRevision(path: string): Promise<void> {
  if (!hasRepo()) return;
  await saveAll();
  const hist = await runTask("Loading file history", () => repo().fileHistory(path, 1000));
  if (!hist) return;
  if (!hist.length) return void notify({ type: "info", title: "No history", message: `${path} has no committed revisions.` });
  const items = hist.map((c) => ({ id: c.hash, label: c.subject, hint: `${shortHash(c.hash)}  ${c.author}  ${formatDate(c.time, true)}` }));
  const hash = await pickFromList("Compare with Revision", items, { prompt: `Select a revision of ${path.split("/").pop()}:`, okText: "Compare" });
  if (!hash) return;
  const c = hist.find((x) => x.hash === hash)!;
  openDiff([{ title: path, left: { rev: c.hash, path: c.path, label: shortHash(c.hash) }, right: { rev: WORKING, path, label: "Local" } }], 0);
}

async function compareWithBranch(path: string): Promise<void> {
  if (!hasRepo()) return;
  await saveAll();
  const items: PickItem[] = getState().branches.map((b) => ({ id: b.name, label: b.name, hint: b.type }));
  const ref = await pickFromList("Compare with Branch or Tag", items, { prompt: `Compare ${path.split("/").pop()} with:`, okText: "Compare" });
  if (!ref) return;
  const exists = (await repo().fileAt(ref, path)).exists;
  openDiff([{ title: path, left: { rev: exists ? ref : EMPTY, path, label: ref }, right: { rev: WORKING, path, label: "Local" } }], 0);
}

async function getFromRevision(paths: string[], rev: string): Promise<void> {
  if (!hasRepo() || !paths.length) return;
  const what = paths.length === 1 ? paths[0] : `${paths.length} files`;
  if (!(await confirmDialog("Get from Revision", `Replace the local version of ${what} with the version from ${shortHash(rev)}?\nLocal changes will be lost.`, "Get", "Cancel"))) return;
  await saveAll();
  const ok = await runTask("Getting from revision", async () => {
    await repo().checkoutFileFromRevision(rev, paths);
    return true;
  });
  if (ok) {
    emit("files:reload", { paths });
    notify({ type: "success", title: `Restored ${plural(paths.length, "file")} from ${shortHash(rev)}` });
  }
}

async function showCurrentRevision(path: string): Promise<void> {
  const head = await repo().revParse("HEAD"); // the commit, not the moving name
  if (head) openFileRevision(path, head);
}

async function annotate(path: string): Promise<void> {
  openFile(path);
  setTimeout(() => emit("editor:annotate", { path }), 150);
}

async function addPaths(paths: string[]): Promise<void> {
  if (!hasRepo() || !paths.length) return;
  await saveAll();
  await runTask("Adding to Git", () => repo().add(paths.map((p) => p || ".")));
}

async function addToGitignore(paths: string[]): Promise<void> {
  if (!hasRepo()) return;
  const file = repo().abs(".gitignore");
  const cur = await backend.readTextFile(file);
  if (!cur.utf8) return void notify({ type: "error", title: "Cannot change .gitignore", message: "The file is not in UTF-8." });
  const existing = cur.exists ? cur.content : "";
  const lines = existing.split(/\r?\n/);
  const add = paths.filter((p) => p && !lines.includes("/" + p)).map((p) => "/" + p);
  if (!add.length) return void notify({ type: "info", title: "Already ignored" });
  const sep = existing && !existing.endsWith("\n") ? "\n" : "";
  await backend.writeTextFile(file, existing + sep + add.join("\n") + "\n");
  await refreshAll();
  notify({ type: "info", title: "Added to .gitignore", message: add.join("\n") });
}

async function compareWithSameVersion(path: string): Promise<void> {
  if (!hasRepo()) return;
  await saveAll();
  openDiff([{ title: path, left: { rev: "HEAD", path, label: "HEAD" }, right: { rev: WORKING, path, label: "Local" } }], 0);
}

async function compareWithStaged(path: string): Promise<void> {
  if (!hasRepo()) return;
  await saveAll();
  openDiff([{ title: path, left: { rev: INDEX, path, label: "Staged" }, right: { rev: WORKING, path, label: "Local" } }], 0);
}

// ------------------------------------------------------------------ repository

async function openFolder(): Promise<void> {
  const p = await backend.pickFolder("Open Project");
  if (!p) return;
  try {
    await openProject(p);
  } catch (e) {
    notify({ type: "error", title: "Cannot open repository", message: errMsg(e) });
  }
}

async function openRepositoryDialog(anchor?: Rect): Promise<void> {
  if (!anchor) return openFolder();
  showMenu(anchor.left, anchor.bottom + 2, [
    { text: "Open...", action: openFolder },
    { text: "Get from VCS...", action: cloneDialog },
    ...recentItems(),
  ]);
}

function recentItems(): MenuItem[] {
  const recent = getState().recent;
  if (!recent.length) return [];
  return [
    "-",
    { header: "Recent Projects" },
    ...recent.slice(0, 10).map((p): MenuItem => ({
      text: `${p.split(/[\\/]/).pop()}  —  ${p}`,
      action: async () => {
        try {
          await openProject(p);
        } catch (e) {
          notify({ type: "error", title: "Cannot open repository", message: errMsg(e) });
        }
      },
    })),
  ];
}

async function cloneDialog(): Promise<void> {
  const o = await showCloneDialog();
  if (!o) return;
  localStorage.setItem("gv.cloneDir", o.parent);
  const target = o.parent + "/" + o.name;
  const res = await runTask("Cloning " + o.url, () => backend.gitRun(o.parent, ["clone", o.url, o.name]));
  if (!res) return;
  if (res.code !== 0) return void notify({ type: "error", title: "Clone failed", message: out(res) });
  notify({ type: "success", title: "Clone completed", message: target });
  try {
    await openProject(target);
  } catch (e) {
    notify({ type: "error", title: "Cannot open repository", message: errMsg(e) });
  }
}

// ------------------------------------------------------------------ exported actions object

export const actions = {
  // repository
  openRepositoryDialog,
  cloneDialog,
  // remote
  fetch: fetchAction,
  updateProject,
  pullDialog,
  pushDialog,
  // working tree
  commitDialog,
  rollbackDialog,
  stashDialog,
  unstashDialog,
  // branches & tags
  checkout,
  newBranchDialog,
  checkoutAndRebase,
  compareWithCurrent,
  showDiffWithWorkingTree,
  rebaseCurrentOnto,
  mergeIntoCurrent,
  pullIntoCurrent,
  pushBranch,
  renameBranch,
  deleteBranches,
  updateBranches,
  newTagDialog,
  deleteTag,
  checkoutTagOrRevisionDialog,
  // commits (Log)
  cherryPick,
  checkoutRevision,
  showRepositoryAtRevision,
  compareWithLocal,
  resetCurrentBranchToHere,
  revertCommits,
  undoCommit,
  editCommitMessage,
  fixup,
  squashInto,
  dropCommits,
  squashCommits,
  interactiveRebaseFromHere,
  pushUpToHere,
  createPatch,
  // operation in progress
  continueOperation,
  abortOperation,
  resolveConflicts,
  // files
  showFileHistory,
  compareWithRevision,
  compareWithBranch,
  getFromRevision,
  annotate,
  // extras (not part of the original contract)
  skipRebase,
  mergeDialog,
  rebaseDialog,
  addPaths,
  addToGitignore,
  compareWithSameVersion,
  compareWithStaged,
  createPatchFromLocalChanges,
  applyPatchDialog,
  applyPatchFromClipboard,
  manageRemotes: showRemotesDialog,
};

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

