// Single-ref action group (`Git.Branch`): shared by the Branches pane and ref labels in the table.
import type { MenuItem } from "../ui/overlays";
import { actions } from "../actions/gitActions";
import { getState, repo, runTask, currentBranch } from "../store";
import type { Branch } from "../git/types";

export function refMenu(b: Branch): MenuItem[] {
  const cur = currentBranch() ?? "HEAD";
  const local = b.type === "local";
  const remote = b.type === "remote";
  const tag = b.type === "tag";
  const notCurrent = !b.current;
  const remotes = getState().remotes;
  const items: MenuItem[] = [];

  if (notCurrent) items.push({ text: "Checkout", action: () => actions.checkout(b) });
  if (local || remote) items.push({ text: `New Branch from '${b.name}'...`, action: () => actions.newBranchDialog(b.name) });
  if (notCurrent && (local || remote)) items.push({ text: `Checkout and Rebase onto '${cur}'`, action: () => actions.checkoutAndRebase(b) });
  if (local && notCurrent)
    items.push({
      text: "Checkout and Update",
      action: async () => {
        await runTask(`Checking out ${b.name}`, async () => {
          await repo().checkout(b.name);
          await repo().pull({ ffOnly: true });
        });
      },
    });
  items.push("-");
  if (notCurrent && !tag) items.push({ text: `Compare with '${cur}'`, action: () => actions.compareWithCurrent(b) });
  items.push({ text: "Show Diff with Working Tree", action: () => actions.showDiffWithWorkingTree(b.name) });
  items.push("-");
  if (notCurrent && !tag) items.push({ text: `Rebase '${cur}' onto '${b.name}'`, action: () => actions.rebaseCurrentOnto(b.name) });
  if (notCurrent) items.push({ text: `Merge '${b.name}' into '${cur}'`, action: () => actions.mergeIntoCurrent(b.name) });
  items.push("-");
  if (local) {
    items.push({ text: "Update", action: () => actions.updateBranches([b]) });
    items.push({ text: "Push...", shortcut: "Ctrl+Shift+K", action: () => actions.pushBranch(b) });
    if (b.upstream) {
      const up = b.upstream;
      items.push({
        text: `Tracked Branch '${up}'`,
        children: [
          { text: `Compare with '${cur}'`, hidden: !notCurrent, action: () => actions.compareWithCurrent({ ...b, name: up, fullName: "refs/remotes/" + up, type: "remote", current: false }) },
          { text: "Show Diff with Working Tree", action: () => actions.showDiffWithWorkingTree(up) },
          { text: `Rebase '${cur}' onto '${up}'`, action: () => actions.rebaseCurrentOnto(up) },
          { text: `Merge '${up}' into '${cur}'`, action: () => actions.mergeIntoCurrent(up) },
        ],
      });
    }
  }
  if (remote) {
    items.push({ text: `Pull into '${cur}' Using Rebase`, action: () => actions.pullIntoCurrent(b.name, true) });
    items.push({ text: `Pull into '${cur}' Using Merge`, action: () => actions.pullIntoCurrent(b.name, false) });
  }
  if (tag) {
    items.push("-");
    for (const r of remotes)
      items.push({
        text: remotes.length > 1 ? `Push Tag '${b.name}' to ${r.name}` : `Push Tag '${b.name}'`,
        action: async () => {
          await runTask(`Pushing tag ${b.name}`, async () => {
            await repo().run(["push", r.name, `refs/tags/${b.name}`]);
          });
        },
      });
  }
  items.push("-");
  if (local) items.push({ text: "Rename...", shortcut: "F2", action: () => actions.renameBranch(b) });
  if (notCurrent) items.push({ text: "Delete", shortcut: "Delete", action: () => deleteRefs([b]) });
  return items;
}

export function deleteRefs(bs: Branch[]) {
  const tags = bs.filter((b) => b.type === "tag");
  const rest = bs.filter((b) => b.type !== "tag");
  if (rest.length) actions.deleteBranches(rest);
  for (const t of tags) actions.deleteTag(t.name);
}

/** Look up a store Branch for a ref label name. */
export function branchForRef(type: "head" | "local" | "remote" | "tag" | "detached", name: string): Branch | undefined {
  const want = type === "head" || type === "local" ? "local" : type;
  return getState().branches.find((b) => b.type === want && b.name === name);
}
