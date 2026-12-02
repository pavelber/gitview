// Helpers shared by the Commit and Stash tabs: build diff chains and small utilities.
import type { StatusFile, FileChange, Stash } from "../git/types";
import { EMPTY, WORKING } from "../git/repo";
import type { DiffRequest } from "../workbench";
import { repo } from "../store";

/** Diff request for a local change (HEAD vs working copy). */
export function localDiffRequest(f: StatusFile): DiffRequest {
  const baseMissing = f.kind === "added" || f.kind === "unversioned" || f.kind === "added-deleted";
  const left = baseMissing ? { rev: EMPTY, path: f.path, label: "Base version" } : { rev: "HEAD", path: f.orig || f.path, label: "Base version" };
  const right = f.kind === "deleted" ? { rev: EMPTY, path: f.path, label: "Your version" } : { rev: WORKING, path: f.path, label: "Your version" };
  return { title: f.path, left, right };
}

/** Diff requests for stash files. Untracked files of a stash live in `<hash>^3`. */
export async function stashDiffRequests(stash: Stash, files: FileChange[]): Promise<DiffRequest[]> {
  const out: DiffRequest[] = [];
  for (const f of files) {
    let untracked = false;
    if (f.status === "A") {
      try {
        untracked = (await repo().fileAt(`${stash.hash}^3`, f.path)).exists;
      } catch {
        untracked = false;
      }
    }
    const label = stash.ref;
    if (untracked) out.push({ title: f.path, left: { rev: EMPTY, path: f.path, label: "Before" }, right: { rev: `${stash.hash}^3`, path: f.path, label } });
    else if (f.kind === "added") out.push({ title: f.path, left: { rev: EMPTY, path: f.path, label: "Before" }, right: { rev: stash.hash, path: f.path, label } });
    else if (f.kind === "deleted") out.push({ title: f.path, left: { rev: `${stash.hash}^1`, path: f.path, label: "Before" }, right: { rev: EMPTY, path: f.path, label } });
    else out.push({ title: f.path, left: { rev: `${stash.hash}^1`, path: f.orig || f.path, label: "Before" }, right: { rev: stash.hash, path: f.path, label } });
  }
  return out;
}

/** Paths git needs for committing / diffing a set of changes (renames contribute both paths). */
export function pathsOf(files: { path: string; orig?: string | null }[]): string[] {
  const s = new Set<string>();
  for (const f of files) {
    s.add(f.path);
    if (f.orig) s.add(f.orig);
  }
  return [...s];
}

export function hasConflicts(files: StatusFile[] | undefined) {
  return !!files?.some((f) => f.kind === "conflict");
}
