// Workbench state: editor tabs, tool windows, Git tool window tabs, and a small event bus.
// Panels open things through these functions rather than talking to each other directly.
import { observable } from "./util/observable";
import type React from "react";
import { useSyncExternalStore } from "react";
import type { MenuItem } from "./ui/overlays";

export interface DiffSide {
  rev: string; // commit hash, ref, or WORKING / INDEX / EMPTY (see git/repo.ts)
  path: string;
  label?: string; // shown above the pane, e.g. "a1b2c3d4" or "Your version"
}

/** Lines selected (or right-clicked) in one side of a diff. */
export interface DiffSelection {
  path: string;
  rev: string;
  side: "left" | "right";
  start: number;
  end: number;
  text: string;
}

/** Lines to highlight and scroll to. A new `seq` scrolls there again. */
export interface DiffFocus {
  side: "left" | "right";
  start: number;
  end: number;
  seq?: number;
}
let focusSeq = 0;
export const nextFocusSeq = () => ++focusSeq;

export interface DiffRequest {
  title: string; // usually the file path
  left: DiffSide;
  right: DiffSide;
  /** annotations key (see pr/annotations.ts): review threads / AI notes to show in this diff */
  annotations?: string;
  /** where contents come from when not from the local repository (e.g. the GitHub API) */
  /** more items for the context menu */
  menu?: (sel: DiffSelection) => MenuItem[];
  load?: (side: DiffSide) => Promise<{ content: string; binary: boolean; exists: boolean }>;
}

export type EditorTab =
  | { kind: "file"; id: string; title: string; path: string; line?: number; readOnlyRev?: string }
  | { kind: "diff"; id: string; title: string; chain: DiffRequest[]; index: number; focus?: DiffFocus }
  | { kind: "merge"; id: string; title: string; path: string }
  | { kind: "custom"; id: string; title: string; icon?: string; render: () => React.ReactNode };

export interface GitTab {
  id: string;
  title: string;
  closable: boolean;
  render?: () => React.ReactNode; // log/console are built in
}

export type LeftTool = "project" | "commit" | "pr" | null;

interface WbState {
  tabs: EditorTab[];
  active: string | null;
  left: LeftTool;
  bottomVisible: boolean;
  gitTabs: GitTab[];
  gitActive: string;
  dirty: Record<string, boolean>; // file path -> unsaved
}

let s: WbState = {
  tabs: [],
  active: null,
  left: (localStorage.getItem("wb.left") as LeftTool) ?? "project",
  bottomVisible: localStorage.getItem("wb.bottom") !== "0",
  gitTabs: [
    { id: "log", title: "Log", closable: false },
    { id: "console", title: "Console", closable: false },
  ],
  gitActive: "log",
  dirty: {},
};
const changes = observable(s);
const set = (p: Partial<WbState>) => {
  s = { ...s, ...p };
  changes.set(s);
};
export const useWb = <T>(sel: (s: WbState) => T): T =>
  useSyncExternalStore(changes.subscribe, () => sel(s));
export const wbState = () => s;

// ------------------------------------------------------------------ editor tabs

function upsertTab(tab: EditorTab) {
  const existing = s.tabs.find((t) => t.id === tab.id);
  const tabs = existing ? s.tabs.map((t) => (t.id === tab.id ? tab : t)) : insertAfterActive(tab);
  set({ tabs, active: tab.id });
}
function insertAfterActive(tab: EditorTab) {
  const i = s.tabs.findIndex((t) => t.id === s.active);
  const tabs = [...s.tabs];
  tabs.splice(i < 0 ? tabs.length : i + 1, 0, tab);
  return tabs;
}

export function openFile(path: string, line?: number) {
  const id = "file:" + path;
  const existing = s.tabs.find((t) => t.id === id);
  if (existing && existing.kind === "file") {
    upsertTab({ ...existing, line });
    if (line) emit("editor:reveal", { path, line });
  } else upsertTab({ kind: "file", id, title: path.split("/").pop()!, path, line });
}

/** Open a read-only file revision (e.g. "Open Repository Version"). */
export function openFileRevision(path: string, rev: string) {
  const id = `rev:${rev}:${path}`;
  upsertTab({ kind: "file", id, title: `${path.split("/").pop()} (${rev.slice(0, 8)})`, path, readOnlyRev: rev });
}

/** Open a diff; `chain` lets the user move between files with Alt+Left/Right like in JetBrains. */
export function openDiff(chain: DiffRequest[], index = 0, tabId?: string, focus?: DiffFocus) {
  if (!chain.length) return;
  const id = tabId ?? "diff:" + chain[index].left.rev + ":" + chain[index].right.rev + ":" + chain[index].title;
  upsertTab({ kind: "diff", id, title: diffTabTitle(chain[index]), chain, index, focus });
}
export function diffTabTitle(r: DiffRequest) {
  const name = r.title.split("/").pop();
  return `${name}`;
}
export function updateDiffIndex(id: string, index: number) {
  const t = s.tabs.find((x) => x.id === id);
  if (t && t.kind === "diff") upsertTab({ ...t, index, focus: undefined, title: diffTabTitle(t.chain[index]) });
}

export function openMerge(path: string) {
  upsertTab({ kind: "merge", id: "merge:" + path, title: "Merge " + path.split("/").pop(), path });
}

export function openCustomTab(id: string, title: string, render: () => React.ReactNode, icon?: string) {
  upsertTab({ kind: "custom", id, title, render, icon });
}

export function activateTab(id: string) {
  set({ active: id });
}

/** Asks before a tab with unsaved work is closed by the user; resolves to true to close it. */
const closeGuards = new Map<string, () => Promise<boolean>>();
export function setCloseGuard(id: string, guard: (() => Promise<boolean>) | null) {
  if (guard) closeGuards.set(id, guard);
  else closeGuards.delete(id);
}
/** Close a tab on the user's request. */
export async function requestCloseTab(id: string) {
  const guard = closeGuards.get(id);
  if (!guard || (await guard())) closeTab(id);
}
const hasUnsaved = (t: EditorTab) => closeGuards.has(t.id) || (t.kind === "file" && s.dirty[t.path]);

export function closeTab(id: string) {
  const i = s.tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  const closed = s.tabs[i];
  const tabs = s.tabs.filter((t) => t.id !== id);
  let active = s.active;
  if (active === id) active = tabs[Math.min(i, tabs.length - 1)]?.id ?? null;
  set({ tabs, active });
  emit("tabs:closed", [closed]);
}
function keepTabs(keep: (t: EditorTab) => boolean, active: string | null) {
  const closed = s.tabs.filter((t) => !keep(t));
  const tabs = s.tabs.filter(keep);
  set({ tabs, active: active ?? tabs[0]?.id ?? null });
  emit("tabs:closed", closed);
}
export const closeOtherTabs = (id: string) => keepTabs((t) => t.id === id || !!hasUnsaved(t), id);
export const closeAllTabs = () => keepTabs((t) => !!hasUnsaved(t), null);
export function setDirty(path: string, dirty: boolean) {
  if (!!s.dirty[path] === dirty) return;
  set({ dirty: { ...s.dirty, [path]: dirty } });
}

// ------------------------------------------------------------------ tool windows

export function setLeft(tool: LeftTool) {
  localStorage.setItem("wb.left", tool ?? "");
  set({ left: tool });
}
export function toggleLeft(tool: Exclude<LeftTool, null>) {
  setLeft(s.left === tool ? null : tool);
}
export function setBottomVisible(v: boolean) {
  localStorage.setItem("wb.bottom", v ? "1" : "0");
  set({ bottomVisible: v });
}
export function toggleGitWindow() {
  setBottomVisible(!s.bottomVisible);
}

export function showGitTab(id: string) {
  set({ gitActive: id, bottomVisible: true });
}
export function openGitTab(tab: GitTab) {
  const exists = s.gitTabs.some((t) => t.id === tab.id);
  set({
    gitTabs: exists ? s.gitTabs.map((t) => (t.id === tab.id ? tab : t)) : [...s.gitTabs, tab],
    gitActive: tab.id,
    bottomVisible: true,
  });
}
export function closeGitTab(id: string) {
  const i = s.gitTabs.findIndex((t) => t.id === id);
  const gitTabs = s.gitTabs.filter((t) => t.id !== id);
  set({ gitTabs, gitActive: s.gitActive === id ? gitTabs[Math.max(0, i - 1)].id : s.gitActive });
}

// ------------------------------------------------------------------ event bus

type Handler = (payload: any) => void;
const handlers = new Map<string, Set<Handler>>();
export function on(event: string, h: Handler) {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event)!.add(h);
  return () => {
    handlers.get(event)!.delete(h);
  };
}
export function emit(event: string, payload?: unknown) {
  handlers.get(event)?.forEach((h) => h(payload));
}

/** Select a commit in the Log tab (opens the Git tool window). Events: "log:select" {hash}. */
export function selectInLog(hash: string) {
  showGitTab("log");
  // allow the Log to mount first
  setTimeout(() => emit("log:select", { hash }), 0);
}
