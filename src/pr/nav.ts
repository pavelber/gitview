// Which pull request and which of its tabs the Pull Requests tool window shows. Kept outside the
// window, so that it survives hiding it and other views can open it at the right place.
import { useSyncExternalStore } from "react";
import type { GhRepo } from "../github/api";
import { emit, setLeft } from "../workbench";
import { observable } from "../util/observable";

export const repoKey = (gh: GhRepo) => `${gh.host}/${gh.owner}/${gh.name}`;
export const prKey = (gh: GhRepo, n: number) => `${repoKey(gh)}#${n}`;

/** repoKey -> number of the open pull request */
export const openedPr = new Map<string, number>();

export type PrTab = "files" | "commits" | "ask";
const tabs = observable<Record<string, PrTab>>({});
export const usePrTab = (key: string): PrTab => useSyncExternalStore(tabs.subscribe, () => tabs.get()[key] ?? "files");
export const setPrTab = (key: string, tab: PrTab) => tabs.set({ ...tabs.get(), [key]: tab });

let pending: { gh: GhRepo; n: number } | null = null;
/** Taken by the window when it opens, or on "pr:show" when it is open already. */
export function takePending() {
  const p = pending;
  pending = null;
  return p;
}
export function showPr(gh: GhRepo, n: number, tab: PrTab) {
  openedPr.set(repoKey(gh), n);
  setPrTab(prKey(gh, n), tab);
  pending = { gh, n };
  setLeft("pr");
  emit("pr:show");
}
