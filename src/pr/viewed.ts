// Files of a pull request that the user marked as viewed: one list for the file tree and the review guide.
// path -> blob that was viewed, so a mark is gone once the file changes but survives a rebase that keeps it.
import { useSyncExternalStore } from "react";
import { observable } from "../util/observable";
import { stored } from "../util/stored";
import type { PrData, PrFile } from "./model";

type Marks = Record<string, string>;
const marks = new Map<string, Marks>();
const changes = observable(0);

function marksOf(key: string): Marks {
  if (!marks.has(key)) marks.set(key, stored<Marks>("pr.viewed:" + key, {}));
  return marks.get(key)!;
}

export function setViewed(d: PrData, files: PrFile[], on: boolean) {
  const next = { ...marksOf(d.key) };
  for (const f of files) {
    if (on) next[f.path] = f.blob;
    else delete next[f.path];
  }
  marks.set(d.key, next);
  localStorage.setItem("pr.viewed:" + d.key, JSON.stringify(next));
  changes.set(changes.get() + 1);
}
export const isViewed = (d: PrData, f: PrFile) => !!f.blob && marksOf(d.key)[f.path] === f.blob;

/** Paths of the viewed files. */
export function useViewed(d: PrData): Set<string> {
  useSyncExternalStore(changes.subscribe, changes.get);
  return new Set(d.files.filter((f) => isViewed(d, f)).map((f) => f.path));
}
