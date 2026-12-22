// Project tool window (Alt+1): file tree colored by VCS status, like JetBrains.
import { isKey } from "../system/keys";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { backend } from "../backend";
import { useApp, refreshAll } from "../store";
import { Tree, type TreeNode } from "../ui/Tree";
import { openFile } from "../workbench";
import { fileIcon } from "../ui/fileIcons";
import { showContextMenu, inputDialog, confirmDialog, notify, type MenuItem } from "../ui/overlays";
import { buildMenu } from "../actions/registry";
import type { ChangeKind } from "../git/types";

interface PNode {
  path: string; // repo-relative ("" = root)
  isDir: boolean;
}

const HIDDEN = new Set([".git"]);

export function ProjectView() {
  const r = useApp((s) => s.repo)!;
  const status = useApp((s) => s.status);
  const statusVersion = useApp((s) => s.statusVersion);
  const [dirs, setDirs] = useState<Map<string, { name: string; isDir: boolean }[]>>(new Map());
  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<string[]>([]);

  const loadDir = useCallback(
    async (rel: string) => {
      try {
        const list = await backend.listDir(rel ? r.abs(rel) : r.root);
        list.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) : a.isDir ? -1 : 1));
        setDirs((m) => new Map(m).set(rel, list.filter((e) => !HIDDEN.has(e.name))));
      } catch {
        setDirs((m) => new Map(m).set(rel, []));
      }
    },
    [r],
  );

  // initial + refresh loaded dirs when status changes (files may have appeared/disappeared)
  useEffect(() => {
    const loaded = [...dirs.keys()];
    if (!loaded.length) loadDir("");
    else loaded.forEach(loadDir);
    r.q(["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"], { allowFail: true }).then((res) =>
      setIgnored(new Set(res.stdout.split("\0").filter(Boolean).map((p) => p.replace(/\/$/, "")))),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r, statusVersion]);

  const statusMap = useMemo(() => {
    const m = new Map<string, ChangeKind>();
    const dirMod = new Set<string>();
    for (const f of status?.files ?? []) {
      m.set(f.path, f.kind);
      if (f.kind !== "unversioned") {
        const parts = f.path.split("/");
        for (let i = 1; i < parts.length; i++) dirMod.add(parts.slice(0, i).join("/"));
      }
    }
    return { m, dirMod };
  }, [status]);

  const nodes = useMemo(() => {
    const build = (rel: string): TreeNode<PNode>[] =>
      (dirs.get(rel) ?? []).map((e) => {
        const p = rel ? rel + "/" + e.name : e.name;
        const kind = statusMap.m.get(p);
        const isIgnored = ignored.has(p) || [...ignored].some((i) => p.startsWith(i + "/"));
        const cls = kind ? "st-" + kind : isIgnored ? "st-ignored" : e.isDir && statusMap.dirMod.has(p) ? "st-modified" : "";
        return {
          id: p,
          label: e.name,
          icon: e.isDir ? "folder" : fileIcon(p),
          className: cls,
          data: { path: p, isDir: e.isDir },
          children: e.isDir ? build(p) : undefined,
        };
      });
    return [
      {
        id: "",
        label: r.name,
        bold: true,
        hint: r.root,
        icon: "folder",
        data: { path: "", isDir: true },
        children: build(""),
      } as TreeNode<PNode>,
    ];
  }, [dirs, statusMap, ignored, r]);

  const onContext = (e: React.MouseEvent, ns: TreeNode<PNode>[]) => {
    const paths = ns.map((n) => n.data!.path);
    const files = ns.filter((n) => !n.data!.isDir).map((n) => n.data!.path);
    const one = ns.length === 1 ? ns[0].data! : null;
    const items: MenuItem[] = [
      {
        text: "New",
        children: [
          { text: "File", action: () => newEntry(one?.isDir ? one.path : parentOf(one?.path ?? ""), false) },
          { text: "Directory", action: () => newEntry(one?.isDir ? one.path : parentOf(one?.path ?? ""), true) },
        ],
      },
      "-",
      { text: "Copy Path", action: () => navigator.clipboard.writeText(paths.map((p) => r.abs(p)).join("\n")) },
      { text: "Copy Relative Path", action: () => navigator.clipboard.writeText(paths.join("\n")) },
      "-",
      { text: "Delete...", shortcut: "Delete", disabled: !paths.length || paths.includes(""), action: () => deletePaths(paths) },
      "-",
      { text: "Git", children: buildMenu("project.git", { paths, files, isDir: !!one?.isDir }) },
    ];
    showContextMenu(e, items);
  };

  async function newEntry(dir: string, isDir: boolean) {
    const name = await inputDialog(isDir ? "New Directory" : "New File", "Name:");
    if (!name) return;
    const p = dir ? dir + "/" + name : name;
    try {
      // a folder cannot be read as text, so an error means that something is there as well
      if (await backend.readTextFile(r.abs(p)).then((f) => f.exists, () => true)) {
        notify({ type: "error", title: "Cannot create " + p, message: "A file or folder with this name already exists." });
        return;
      }
      if (isDir) await backend.writeTextFile(r.abs(p + "/.keep-tmp"), "").then(() => backend.removePath(r.abs(p + "/.keep-tmp")));
      else await backend.writeTextFile(r.abs(p), "");
      await loadDir(dir);
      await refreshAll();
      if (!isDir) openFile(p);
    } catch (err: any) {
      notify({ type: "error", title: "Cannot create " + p, message: err.message });
    }
  }

  async function deletePaths(paths: string[]) {
    if (!(await confirmDialog("Delete", `Delete ${paths.length === 1 ? `"${paths[0]}"` : paths.length + " items"}?`, "Delete"))) return;
    for (const p of paths) await backend.removePath(r.abs(p));
    paths.map(parentOf).forEach((d) => loadDir(d));
    refreshAll();
  }

  return (
    <div className="toolwindow">
      <div className="tw-header">
        <span className="tw-title">Project</span>
        <span className="grow" />
      </div>
      <Tree<PNode>
        nodes={nodes}
        stateKey={"project:" + r.root}
        defaultCollapsed={(n) => n.id !== ""}
        selection={sel}
        onSelectionChange={setSel}
        onExpand={(n) => n.data?.isDir && loadDir(n.data.path)}
        onOpen={(n) => {
          if (!n.data?.isDir) openFile(n.data!.path);
        }}
        onContextMenu={onContext}
        onKeyDown={(e, ns) => {
          if (isKey(e, "F4") && ns[0] && !ns[0].data!.isDir) {
            e.preventDefault();
            openFile(ns[0].data!.path);
          } else if (isKey(e, "Delete") && ns.length) {
            e.preventDefault();
            deletePaths(ns.map((n) => n.data!.path).filter(Boolean));
          }
        }}
      />
    </div>
  );
}

const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
