// Builds JetBrains-style "changes" trees: files grouped by directory (with single-child
// directory chains compacted, e.g. "src/main/java"), colored by change kind.
import type { TreeNode } from "./Tree";
import type { ChangeKind } from "../git/types";
import { fileIcon } from "./fileIcons";

export interface ChangeItem {
  path: string;
  orig?: string | null;
  kind: ChangeKind;
}

export function changeLabelClass(kind: ChangeKind) {
  return "st-" + kind;
}

/**
 * @param idPrefix prefix for node ids (so several groups can coexist in one tree)
 * @param groupByDir group files by directory (JetBrains "Group By > Directory")
 */
export function buildChangesNodes<T extends ChangeItem>(items: T[], idPrefix = "", groupByDir = true): TreeNode<T>[] {
  const leaf = (it: T): TreeNode<T> => {
    const name = it.path.split("/").pop()!;
    const dir = it.path.includes("/") ? it.path.slice(0, it.path.lastIndexOf("/")) : "";
    return {
      id: idPrefix + it.path,
      label: name,
      icon: fileIcon(it.path),
      className: changeLabelClass(it.kind),
      hint: groupByDir ? (it.orig ? `moved from ${it.orig}` : undefined) : [dir, it.orig ? `moved from ${it.orig}` : ""].filter(Boolean).join("  "),
      data: it,
    };
  };
  const sorted = [...items].sort((a, b) => a.path.localeCompare(b.path));
  if (!groupByDir) return sorted.map(leaf);

  interface Dir {
    name: string;
    path: string;
    dirs: Map<string, Dir>;
    files: T[];
  }
  const root: Dir = { name: "", path: "", dirs: new Map(), files: [] };
  for (const it of sorted) {
    const parts = it.path.split("/");
    let d = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts.slice(0, i + 1).join("/");
      if (!d.dirs.has(parts[i])) d.dirs.set(parts[i], { name: parts[i], path: p, dirs: new Map(), files: [] });
      d = d.dirs.get(parts[i])!;
    }
    d.files.push(it);
  }
  const toNodes = (d: Dir): TreeNode<T>[] => {
    const out: TreeNode<T>[] = [];
    for (const sub of [...d.dirs.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      let s = sub,
        name = sub.name;
      while (s.files.length === 0 && s.dirs.size === 1) {
        s = [...s.dirs.values()][0];
        name += "/" + s.name;
      }
      const children = toNodes(s);
      out.push({ id: idPrefix + "dir:" + s.path, label: name, icon: "folder", hint: `${countFiles(s)} file${countFiles(s) === 1 ? "" : "s"}`, children });
    }
    out.push(...d.files.map(leaf));
    return out;
  };
  const countFiles = (d: Dir): number => d.files.length + [...d.dirs.values()].reduce((n, x) => n + countFiles(x), 0);
  return toNodes(root);
}

/** Collect leaf data items from selected nodes (directories expand to their files). */
export function collectItems<T>(nodes: TreeNode<T>[]): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  const walk = (n: TreeNode<T>) => {
    if (n.children) n.children.forEach(walk);
    else if (n.data && !seen.has(n.id)) {
      seen.add(n.id);
      out.push(n.data);
    }
  };
  nodes.forEach(walk);
  return out;
}
