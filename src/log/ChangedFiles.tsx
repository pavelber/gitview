// "Changed Files" pane of the Log: tree of files changed by the selected commit(s).
import React, { useEffect, useMemo, useState } from "react";
import { Tree, type TreeNode } from "../ui/Tree";
import { buildChangesNodes, collectItems } from "../ui/ChangesTree";
import { Icon } from "../ui/Icon";
import { showContextMenu, showMenu, notify, type MenuItem } from "../ui/overlays";
import { repo } from "../store";
import { actions } from "../actions/gitActions";
import { openDiff, openFile, openFileRevision } from "../workbench";
import { WORKING } from "../git/repo";
import type { Commit, FileChange } from "../git/types";
import { EMPTY_TREE, copyText, type LogSettings } from "./common";
import { applyChanges, buildChain, compareWithLocalChain } from "./diffUtil";
import { plural } from "../util/format";

interface Props {
  commits: Commit[]; // selected, newest first
  settings: LogSettings;
  update: (p: Partial<LogSettings>) => void;
  paths: string[];
}

export function ChangedFiles({ commits, settings, update, paths }: Props) {
  const [changes, setChanges] = useState<FileChange[]>([]);
  const [loading, setLoading] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [mode, setMode] = useState<{ n: number; collapse: boolean | null }>({ n: 0, collapse: null });

  const key = commits.map((c) => c.hash).join(",");
  const newest = commits[0];
  const oldest = commits[commits.length - 1];
  const left = oldest?.parents[0]; // undefined for a root commit
  const right = newest?.hash;

  useEffect(() => {
    let dead = false;
    setSel([]);
    if (!commits.length) {
      setChanges([]);
      return;
    }
    setLoading(true);
    const p = commits.length === 1 ? repo().commitChanges(newest.hash) : repo().diffFiles(left ?? EMPTY_TREE, newest.hash);
    p.then((c) => {
      if (!dead) setChanges(c);
    })
      .catch(() => !dead && setChanges([]))
      .finally(() => !dead && setLoading(false));
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const shown = useMemo(() => {
    if (!settings.onlyAffected || !paths.length) return changes;
    return changes.filter((c) => paths.some((p) => c.path === p || c.path.startsWith(p.replace(/\/$/, "") + "/")));
  }, [changes, settings.onlyAffected, paths]);

  const nodes = useMemo(() => buildChangesNodes(shown, "", settings.changesGroupByDir), [shown, settings.changesGroupByDir]);
  const selNodes = useMemo(() => {
    const out: TreeNode<FileChange>[] = [];
    const walk = (ns: TreeNode<FileChange>[]) =>
      ns.forEach((n) => {
        if (sel.includes(n.id)) out.push(n);
        if (n.children) walk(n.children);
      });
    walk(nodes);
    return out;
  }, [nodes, sel]);
  const selFiles = collectItems(selNodes);

  const showDiff = (file?: FileChange) => {
    if (!right) return;
    const chain = buildChain(shown, left, right);
    const target = file ?? selFiles[0] ?? shown[0];
    openDiff(chain, Math.max(0, shown.indexOf(target)));
  };
  const compareLocal = (before: boolean) => {
    if (!right) return;
    const files = selFiles.length ? selFiles : shown;
    if (before) {
      const rev = left;
      const chain = files
        .filter((f) => f.kind !== "added")
        .map((f) => ({
          title: f.path,
          left: { rev: rev ?? "", path: f.orig ?? f.path, label: rev?.slice(0, 8) },
          right: { rev: WORKING, path: f.path, label: "Local" },
        }));
      openDiff(chain, 0);
    } else openDiff(compareWithLocalChain(files, right), 0);
  };
  const edit = () => {
    selFiles.forEach((f) => f.kind !== "deleted" && openFile(f.path));
  };
  const openRepoVersion = () => {
    if (right) selFiles.forEach((f) => f.kind !== "deleted" && openFileRevision(f.path, right));
  };
  const revert = () => {
    if (right && selFiles.length) void applyChanges(selFiles, left, right, true);
  };
  const cherry = () => {
    if (right && selFiles.length) void applyChanges(selFiles, left, right, false);
  };
  const patch = async () => {
    if (!right || !selFiles.length) return;
    const ps = [...new Set(selFiles.flatMap((f) => (f.orig ? [f.path, f.orig] : [f.path])))];
    const text = (await repo().q(["diff", "--binary", "-M", left ?? EMPTY_TREE, right, "--", ...ps])).stdout;
    copyText(text);
    notify({ type: "info", title: "Patch copied to clipboard", message: plural(selFiles.length, "file") });
  };
  const history = () => {
    if (selFiles[0]) void actions.showFileHistory(selFiles[0].path);
  };

  const menu = (): MenuItem[] => {
    const none = selFiles.length === 0;
    return [
      { text: "Show Diff", icon: "diff", shortcut: "Ctrl+D", disabled: none, action: () => showDiff() },
      { text: "Compare with Local", disabled: none, action: () => compareLocal(false) },
      { text: "Compare Before with Local", disabled: none || !left, action: () => compareLocal(true) },
      { text: "Edit Source", icon: "edit", shortcut: "F4", disabled: none, action: edit },
      { text: "Open Repository Version", disabled: none, action: openRepoVersion },
      "-",
      { text: "Revert Selected Changes", icon: "revert", disabled: none, action: revert },
      { text: "Cherry-Pick Selected Changes", disabled: none, action: cherry },
      { text: "Create Patch...", icon: "patch", disabled: none, action: patch },
      { text: "Get", icon: "general/download", disabled: none || !right, action: () => right && actions.getFromRevision(selFiles.map((f) => f.path), right) },
      { text: "History Up to Here", icon: "history", disabled: selFiles.length !== 1, action: history },
    ];
  };

  const viewOptions = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    showMenu(r.left, r.bottom, [
      { header: "Group By" },
      { text: "Directory", shortcut: "Ctrl+Alt+P", checked: settings.changesGroupByDir, action: () => update({ changesGroupByDir: !settings.changesGroupByDir }) },
      "-",
      { header: "Layout" },
      { text: "Show Details", checked: settings.showDetails, action: () => update({ showDetails: !settings.showDetails }) },
    ]);
  };

  const title = !commits.length ? "Select commit to view changes" : loading ? "Loading changes..." : plural(shown.length, "file");

  return (
    <div className="log-changes">
      <div className="toolbar">
        <span className="log-changes-title">{title}</span>
        <span className="grow" style={{ flex: 1 }} />
        <button className="tbtn" title="Revert Selected Changes" disabled={!selFiles.length} onClick={revert}>
          <Icon name="revert" />
        </button>
        <button className="tbtn" title="History Up to Here" disabled={selFiles.length !== 1} onClick={history}>
          <Icon name="history" />
        </button>
        <button className={"tbtn" + (settings.onlyAffected ? " on" : "")} title="Show Only Affected Changes" disabled={!paths.length} onClick={() => update({ onlyAffected: !settings.onlyAffected })}>
          <Icon name="folder" />
        </button>
        <button className="tbtn" title="View Options" onClick={viewOptions}>
          <Icon name="show" />
        </button>
        <button className="tbtn" title="Expand All" onClick={() => setMode((m) => ({ n: m.n + 1, collapse: false }))}>
          <Icon name="expandAll" />
        </button>
        <button className="tbtn" title="Collapse All" onClick={() => setMode((m) => ({ n: m.n + 1, collapse: true }))}>
          <Icon name="collapseAll" />
        </button>
      </div>
      <Tree<FileChange>
        key={mode.n}
        nodes={nodes}
        selection={sel}
        onSelectionChange={(ids) => setSel(ids)}
        onOpen={(n) => {
          if (!n.children && n.data) showDiff(n.data);
        }}
        onKeyDown={(e, ns) => {
          const files = collectItems(ns);
          if (e.ctrlKey && e.key.toLowerCase() === "d") {
            showDiff(files[0]);
            e.preventDefault();
          } else if (e.key === "F4") {
            edit();
            e.preventDefault();
          } else if (e.ctrlKey && e.key.toLowerCase() === "c" && files.length) {
            copyText(files.map((f) => f.path).join("\n"));
            e.preventDefault();
          }
        }}
        onContextMenu={(e) => showContextMenu(e, menu())}
        defaultCollapsed={(n) => (mode.collapse != null ? (n.children ? mode.collapse : false) : false)}
        rowHeight={24}
        emptyText={commits.length && !loading ? "No changes" : undefined}
      />
    </div>
  );
}
