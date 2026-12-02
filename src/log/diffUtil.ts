// Helpers to turn change lists into diff chains and to apply/revert them.
import { EMPTY, WORKING } from "../git/repo";
import type { FileChange } from "../git/types";
import type { DiffRequest } from "../workbench";
import { openDiff } from "../workbench";
import { repo, runTask } from "../store";
import { notify } from "../ui/overlays";
import { EMPTY_TREE } from "./common";

const lbl = (rev: string) => (rev === EMPTY || rev === WORKING ? undefined : rev.slice(0, 8));

/** leftRev: revision before (undefined = root commit), rightRev: revision after. */
export function buildChain(changes: FileChange[], leftRev: string | undefined, rightRev: string): DiffRequest[] {
  return changes.map((f) => {
    const lrev = f.kind === "added" || !leftRev ? EMPTY : leftRev;
    const rrev = f.kind === "deleted" ? EMPTY : rightRev;
    return {
      title: f.path,
      left: { rev: lrev, path: f.orig ?? f.path, label: lbl(lrev) },
      right: { rev: rrev, path: f.path, label: lbl(rrev) },
    };
  });
}

export function showChainDiff(changes: FileChange[], leftRev: string | undefined, rightRev: string, index: number) {
  openDiff(buildChain(changes, leftRev, rightRev), index);
}

export function compareWithLocalChain(changes: FileChange[], rev: string): DiffRequest[] {
  return changes
    .filter((f) => f.kind !== "deleted")
    .map((f) => ({
      title: f.path,
      left: { rev, path: f.path, label: rev.slice(0, 8) },
      right: { rev: WORKING, path: f.path, label: "Local" },
    }));
}

/** Apply (or reverse-apply) the changes of `files` between leftRev..rightRev to the working tree. */
export async function applyChanges(files: FileChange[], leftRev: string | undefined, rightRev: string, reverse: boolean) {
  const paths = [...new Set(files.flatMap((f) => (f.orig ? [f.path, f.orig] : [f.path])))];
  const title = reverse ? "Reverting selected changes" : "Cherry-picking selected changes";
  await runTask(title, async () => {
    const r = repo();
    const patch = (await r.q(["diff", "--binary", "-M", leftRev ?? EMPTY_TREE, rightRev, "--", ...paths])).stdout;
    if (!patch.trim()) {
      notify({ type: "info", title: "Nothing to apply" });
      return;
    }
    const args = ["apply", "--whitespace=nowarn", ...(reverse ? ["-R"] : [])];
    const res = await r.run([...args, "-"], { input: patch, allowFail: true });
    if (res.code !== 0) {
      // fall back to a 3-way apply that can leave conflict markers
      const res2 = await r.run([...args, "--3way", "-"], { input: patch, allowFail: true });
      if (res2.code !== 0) {
        notify({ type: "error", title: reverse ? "Revert failed" : "Cherry-pick failed", message: (res2.stderr || res.stderr).trim() });
        return;
      }
    }
    notify({ type: "success", title: reverse ? "Selected changes reverted" : "Selected changes applied", message: `${paths.length} file${paths.length === 1 ? "" : "s"} in working tree` });
  });
}
