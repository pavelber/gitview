// Commit row context menu (`Vcs.Log.ContextMenu` + Git groups), in spec order.
import type { MenuItem } from "../ui/overlays";
import { inputDialog } from "../ui/overlays";
import { actions } from "../actions/gitActions";
import { getState, repo, runTask } from "../store";
import type { Commit } from "../git/types";
import { shortHash } from "../util/format";
import { copyText } from "./common";
import { branchForRef, refMenu } from "./refMenu";
import { buildChain } from "./diffUtil";
import { openDiff } from "../workbench";

export interface CommitMenuCtx {
  commits: Commit[]; // selected, newest first
  headSet: Set<string>;
  headHash: string | null;
  headPushed: boolean;
  goParent: () => void;
  goChild: () => void;
}

export function commitMenu(ctx: CommitMenuCtx): MenuItem[] {
  const { commits } = ctx;
  const hashes = commits.map((c) => c.hash);
  const oldestFirst = [...hashes].reverse();
  const one = commits.length === 1;
  const c0 = commits[0];
  const many = commits.length > 1;
  const allInHead = commits.every((c) => ctx.headSet.has(c.hash));
  const hasRemote = getState().remotes.length > 0;
  const onHead = one && allInHead;
  const isHeadCommit = one && c0.hash === ctx.headHash;

  const checkout: MenuItem = (() => {
    if (!one) return { text: "Checkout", disabled: true };
    const refs = c0.refs.filter((r) => r.type !== "detached");
    if (!refs.length) return { text: `Checkout Revision ${shortHash(c0.hash)}`, action: () => actions.checkoutRevision(c0.hash) };
    const children: MenuItem[] = [];
    for (const r of refs) {
      const b = branchForRef(r.type, r.name);
      if (b) children.push({ text: r.name, icon: r.type === "tag" ? "tag" : "branch", disabled: b.current, action: () => actions.checkout(b) });
    }
    children.push("-", { text: `Revision ${shortHash(c0.hash)}`, action: () => actions.checkoutRevision(c0.hash) });
    return { text: "Checkout", children };
  })();

  const refItems: MenuItem[] = [];
  if (one)
    for (const r of c0.refs) {
      if (r.type === "detached") continue;
      const b = branchForRef(r.type, r.name);
      if (!b) continue;
      const sub = refMenu(b);
      if (sub.length) refItems.push({ text: r.name, icon: r.type === "tag" ? "tag" : "branch", children: sub });
    }

  return [
    {
      text: "Copy Revision Number",
      icon: "copy",
      shortcut: "Ctrl+Alt+Shift+C",
      action: () => copyText(hashes.join("\n")),
    },
    { text: "Create Patch...", icon: "patch", action: () => actions.createPatch(hashes) },
    {
      text: "Cherry-Pick",
      icon: "cherryPick",
      disabled: allInHead,
      action: () => actions.cherryPick(oldestFirst),
    },
    "-",
    checkout,
    { text: "Show Repository at Revision", disabled: !one, action: () => actions.showRepositoryAtRevision(c0.hash) },
    {
      text: "Compare Versions",
      icon: "diff",
      disabled: commits.length !== 2,
      action: async () => {
        const [newer, older] = commits;
        const changes = await repo().diffFiles(older.hash, newer.hash);
        openDiff(buildChain(changes, older.hash, newer.hash), 0);
      },
    },
    { text: "Compare with Local", disabled: !one, action: () => actions.compareWithLocal(c0.hash) },
    "-",
    { text: "Reset Current Branch to Here...", icon: "revert", disabled: !one, action: () => actions.resetCurrentBranchToHere(c0.hash) },
    { text: "Revert Commit", action: () => actions.revertCommits(oldestFirst) },
    { text: "Undo Commit...", disabled: !(isHeadCommit && !ctx.headPushed), action: () => actions.undoCommit(c0.hash) },
    "-",
    { text: "Edit Commit Message...", shortcut: "F2", disabled: !onHead, action: () => actions.editCommitMessage(c0.hash) },
    { text: "Fixup...", disabled: !onHead, action: () => actions.fixup(c0.hash) },
    { text: "Squash Into...", disabled: !onHead, action: () => actions.squashInto(c0.hash) },
    { text: "Drop Commits", disabled: !allInHead, action: () => actions.dropCommits(hashes) },
    { text: "Squash Commits...", disabled: !(many && allInHead), action: () => actions.squashCommits(hashes) },
    { text: "Interactively Rebase from Here...", disabled: !onHead, action: () => actions.interactiveRebaseFromHere(c0.hash) },
    { text: "Push All up to Here...", disabled: !(onHead && hasRemote), action: () => actions.pushUpToHere(c0.hash) },
    {
      text: "Add Commits to Remote Branch...",
      disabled: !hasRemote,
      action: async () => {
        const st = getState();
        const def = st.status?.upstream ?? st.branches.find((b) => b.type === "remote")?.name ?? "";
        const target = await inputDialog("Add Commits to Remote Branch", "Remote branch (remote/branch):", def, {
          validate: (v) => (/^[^/\s]+\/\S+$/.test(v.trim()) ? null : "Enter as remote/branch"),
          okText: "Push",
        });
        if (!target) return;
        const i = target.indexOf("/");
        const remote = target.slice(0, i);
        const branch = target.slice(i + 1);
        await runTask(`Pushing to ${target}`, async () => {
          await repo().run(["push", remote, `${hashes[0]}:refs/heads/${branch}`]);
        });
      },
    },
    "-",
    ...refItems,
    { text: "New Branch...", shortcut: "Ctrl+Alt+N", disabled: !one, action: () => actions.newBranchDialog(c0.hash) },
    { text: "New Tag...", disabled: !one, action: () => actions.newTagDialog(c0.hash) },
    "-",
    { text: "Go to Child Commit", shortcut: "Left", disabled: !one, action: ctx.goChild },
    { text: "Go to Parent Commit", shortcut: "Right", disabled: !one || !c0.parents.length, action: ctx.goParent },
  ];
}
