// Icons: IntelliJ Platform "expui" SVG icons (Apache 2.0, see vendor/intellij-icons/NOTICE.md).
// <Icon name="vcs/branch" /> resolves to vendor/intellij-icons/**/vcs/branch_dark.svg (or branch.svg).
// Semantic aliases (ICON_ALIASES) keep call sites independent of the vendored folder layout.
import React from "react";

const files = import.meta.glob("/vendor/intellij-icons/**/*.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;

// Index every path suffix ("expui/vcs/branch" -> "vcs/branch", "branch"); dark variants win.
const dark = new Map<string, string>();
const light = new Map<string, string>();
for (const [p, url] of Object.entries(files)) {
  const rel = p.replace(/^\/vendor\/intellij-icons\//, "").replace(/\.svg$/, "");
  const isDark = rel.endsWith("_dark");
  const parts = (isDark ? rel.slice(0, -5) : rel).split("/");
  for (let i = 0; i < parts.length; i++) {
    const key = parts.slice(i).join("/");
    const m = isDark ? dark : light;
    if (!m.has(key)) m.set(key, url);
  }
}
const byKey = { get: (k: string) => dark.get(k) ?? light.get(k) };

/** Semantic name -> candidate icon keys (first found wins). Filled in to match the vendored set. */
export const ICON_ALIASES: Record<string, string[]> = {
  folder: ["nodes/folder"],
  file: ["fileTypes/text"],
  branch: ["vcs/branch", "general/vcs"],
  tag: ["nodes/tag"],
  commit: ["vcs/commit"],
  push: ["vcs/push"],
  update: ["vcs/update"],
  fetch: ["vcs/fetch"],
  merge: ["vcs/merge"],
  refresh: ["general/refresh"],
  diff: ["vcs/diff", "actions/diff"],
  history: ["general/history", "vcs/history"],
  rollback: ["general/rollback", "vcs/revert", "general/undo"],
  revert: ["vcs/revert"],
  stash: ["vcs/shelve"],
  unstash: ["vcs/unshelve"],
  search: ["general/search"],
  settings: ["general/settings"],
  close: ["general/close", "general/closeSmall"],
  star: ["nodes/starEmpty"],
  starFilled: ["nodes/star"],
  add: ["general/add"],
  remove: ["general/remove"],
  expandAll: ["general/expandAll"],
  collapseAll: ["general/collapseAll"],
  cherryPick: ["vcs/cherryPick", "actions/cherryPick"],
  locate: ["general/locate"],
  filter: ["general/filter"],
  show: ["general/show"],
  edit: ["general/edit"],
  editSource: ["general/edit", "actions/editSource"],
  copy: ["general/copy"],
  delete: ["general/delete"],
  user: ["general/user"],
  previousOccurence: ["general/up", "actions/previousOccurence"],
  nextOccurence: ["general/down", "actions/nextOccurence"],
  back: ["vcs/arrowLeft", "general/left", "actions/back"],
  forward: ["vcs/arrowRight", "general/right", "actions/forward"],
  groupByDirectory: ["actions/groupByPackage", "general/groups"],
  changelist: ["vcs/changelist"],
  unversioned: ["vcs/showUnversionedFiles"],
  patch: ["vcs/patch"],
  abort: ["vcs/abort"],
  remote: ["nodes/folder"],
  sideBySide: ["diff/sideBySide"],
  unified: ["diff/unified"],
  more: ["general/moreVertical"],
  info: ["status/info"],
  warning: ["status/warning"],
  error: ["status/error"],
  success: ["status/success"],
  "toolwindows/vcs": ["toolwindows/vcs"],
};

const FALLBACK: Record<string, string> = {
  folder: "📁",
  file: "📄",
  branch: "⑂",
  tag: "🏷",
  commit: "●",
  push: "↑",
  update: "↙",
  fetch: "⇣",
  refresh: "⟳",
  diff: "⇄",
  history: "🕘",
  rollback: "↶",
  stash: "≡",
  search: "🔍",
  settings: "⚙",
  close: "✕",
  star: "☆",
  starFilled: "★",
  add: "+",
  remove: "−",
  expandAll: "⊞",
  collapseAll: "⊟",
  cherryPick: "🍒",
  annotate: "≣",
  locate: "◎",
};

export function iconUrl(name: string): string | undefined {
  for (const k of ICON_ALIASES[name] || [name]) {
    const u = byKey.get(k);
    if (u) return u;
  }
  return byKey.get(name);
}

export function Icon({ name, size = 16, title, style }: { name: string; size?: number; title?: string; style?: React.CSSProperties }) {
  const url = iconUrl(name);
  if (url) return <img src={url} width={size} height={size} title={title} draggable={false} style={{ flex: "none", ...style }} alt="" />;
  const fb = FALLBACK[name];
  return (
    <span title={title} style={{ width: size, height: size, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: size * 0.8, flex: "none", ...style }}>
      {fb ?? ""}
    </span>
  );
}
