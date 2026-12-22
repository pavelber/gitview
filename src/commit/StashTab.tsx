// Stash tab of the Commit tool window (JetBrains "Stash" tab): list of stashes + changed files of the selected one.
import { isKey } from "../system/keys";
import { useEffect, useMemo, useState } from "react";
import { Tree, type TreeNode } from "../ui/Tree";
import { Split } from "../ui/Split";
import { Icon } from "../ui/Icon";
import { buildChangesNodes, collectItems } from "../ui/ChangesTree";
import { confirmDialog, inputDialog, notify, showContextMenu, type MenuItem } from "../ui/overlays";
import { getState, refreshAll, repo, runTask, useApp } from "../store";
import { openDiff, openFile, openFileRevision } from "../workbench";
import { WORKING } from "../git/repo";
import type { FileChange, Stash } from "../git/types";
import { actions } from "../actions/gitActions";
import { formatDate } from "../util/format";
import { hasConflicts, stashDiffRequests } from "./diffs";

export function StashTab() {
  const stashes = useApp((s) => s.stashes);
  const [sel, setSel] = useState<string[]>([]);
  const stash = stashes.find((s) => s.hash === sel[0]) ?? stashes[0];
  const [files, setFiles] = useState<FileChange[]>([]);
  const [fileSel, setFileSel] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    setFiles([]);
    setFileSel([]);
    if (stash) {
      repo()
        .stashChanges(stash.ref)
        .then((f) => !cancelled && setFiles(f))
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [stash?.hash, stash?.ref]);

  const stashNodes: TreeNode<Stash>[] = useMemo(
    () =>
      stashes.map((s) => ({
        id: s.hash,
        label: s.message || s.ref,
        icon: "stash",
        hint: `${s.branch ? s.branch + "  " : ""}${formatDate(s.time, true)}`,
        data: s,
      })),
    [stashes],
  );
  const fileNodes = useMemo(() => buildChangesNodes(files, "f:", true), [files]);

  const afterApply = async (r: { code: number; stderr: string; stdout: string } | undefined, pop: boolean) => {
    if (!r) return;
    await refreshAll();
    if (hasConflicts(getState().status?.files)) {
      notify({ type: "warning", title: "Unstash completed with conflicts", message: "Resolve the conflicts to finish." });
      await actions.resolveConflicts();
    } else if (r.code !== 0) {
      notify({ type: "error", title: pop ? "Unstash failed" : "Apply stash failed", message: (r.stderr || r.stdout).trim() });
    } else {
      notify({ type: "success", title: pop ? "Stash popped" : "Stash applied", message: stash?.message });
    }
  };
  const apply = async (s: Stash, pop: boolean) => {
    const r = await runTask(pop ? "Popping stash" : "Applying stash", () => repo().stashApply(s.ref, pop));
    await afterApply(r, pop);
  };
  const toBranch = async (s: Stash) => {
    const name = await inputDialog("Unstash as New Branch", "Branch name:", "", {
      okText: "Create Branch",
      validate: (v) => (/[\s~^:?*\[\\]/.test(v) ? "Invalid branch name" : null),
    });
    if (!name) return;
    const r = await runTask("Unstashing to new branch", async () => {
      await repo().stashBranch(s.ref, name.trim());
      return true;
    });
    if (r) notify({ type: "success", title: `Checked out new branch ${name.trim()} and applied stash` });
  };
  const drop = async (s: Stash) => {
    if (!(await confirmDialog("Drop Stash", `Do you want to drop the stash "${s.message || s.ref}"?`, "Drop"))) return;
    await runTask("Dropping stash", () => repo().stashDrop(s.ref));
  };
  const clear = async () => {
    if (!(await confirmDialog("Clear Stashes", "Do you want to delete all stashes? This cannot be undone.", "Clear"))) return;
    await runTask("Clearing stashes", () => repo().stashClear());
  };

  const selectedFiles = () => {
    const ids = new Set(fileSel);
    const picked: TreeNode<FileChange>[] = [];
    const walk = (ns: TreeNode<FileChange>[]) =>
      ns.forEach((n) => {
        if (ids.has(n.id)) picked.push(n);
        else if (n.children) walk(n.children);
      });
    walk(fileNodes);
    return collectItems(picked);
  };
  const showDiff = async (all?: FileChange[], focus?: string) => {
    if (!stash) return;
    const list = all ?? files;
    const chain = await stashDiffRequests(stash, list);
    const idx = Math.max(0, list.findIndex((f) => f.path === focus));
    openDiff(chain, idx, "diff:stash:" + stash.hash);
  };

  const stashMenu = (e: React.MouseEvent, nodes: TreeNode<Stash>[]) => {
    const s = nodes[0]?.data;
    if (!s) return;
    showContextMenu(e, [
      { text: "Pop", action: () => apply(s, true) },
      { text: "Apply", action: () => apply(s, false) },
      { text: "Unstash...", action: () => actions.unstashDialog() },
      { text: "Unstash as New Branch...", action: () => toBranch(s) },
      { text: "Drop", shortcut: "Delete", action: () => drop(s) },
      { text: "Clear", action: clear },
      "-",
      { text: "Refresh", icon: "refresh", action: () => void refreshAll() },
    ]);
  };
  const fileMenu = (e: React.MouseEvent) => {
    const fs = selectedFiles();
    if (!fs.length || !stash) return;
    const f = fs[0];
    const items: MenuItem[] = [
      { text: "Show Diff", icon: "diff", shortcut: "Ctrl+D", action: () => showDiff(fs.length > 1 ? fs : undefined, f.path) },
      {
        text: "Compare with Local",
        action: async () => {
          const chain = (await stashDiffRequests(stash, fs)).map((r) => ({ ...r, left: r.right, right: { rev: WORKING, path: r.right.path, label: "Local" } }));
          openDiff(chain, 0, "diff:stash-local:" + stash.hash);
        },
      },
      "-",
      { text: "Edit Source", shortcut: "F4", disabled: f.kind === "deleted", action: () => openFile(f.path) },
      { text: "Open Repository Version", action: () => openFileRevision(f.path, stash.hash) },
    ];
    showContextMenu(e, items);
  };

  const sBtn = (icon: string, title: string, fn: () => void, disabled = false) => (
    <button className="tbtn" title={title} disabled={disabled} onClick={fn}>
      <Icon name={icon} />
    </button>
  );

  return (
    <div className="cm-col">
      <div className="toolbar" style={{ flexWrap: "wrap" }}>
        {sBtn("refresh", "Refresh Stashes", () => void refreshAll())}
        <span className="tsep" />
        <button className="tbtn" disabled={!stash} onClick={() => stash && apply(stash, false)}>
          Apply
        </button>
        <button className="tbtn" disabled={!stash} onClick={() => stash && apply(stash, true)}>
          Pop
        </button>
        <button className="tbtn" disabled={!stash} onClick={() => stash && toBranch(stash)}>
          Unstash as Branch...
        </button>
        <span className="tsep" />
        <button className="tbtn" disabled={!stash} onClick={() => stash && drop(stash)}>
          Drop
        </button>
        <button className="tbtn" disabled={!stashes.length} onClick={clear}>
          Clear
        </button>
      </div>
      <Split dir="v" initial={150} min={60} persistKey="stash.list">
        <Tree
          nodes={stashNodes}
          selection={stash ? [stash.hash] : []}
          onSelectionChange={(ids) => setSel(ids)}
          onContextMenu={stashMenu}
          onKeyDown={(e, nodes) => {
            const s = nodes[0]?.data;
            if (isKey(e, "Delete") && s) {
              e.preventDefault();
              void drop(s);
            }
          }}
          emptyText="No stashes"
          stateKey="stash-list"
        />
        <Tree
          nodes={fileNodes}
          selection={fileSel}
          onSelectionChange={setFileSel}
          onOpen={(n) => n.data && void showDiff(undefined, n.data.path)}
          onContextMenu={fileMenu}
          onKeyDown={(e) => {
            if (isKey(e, "Ctrl+D")) {
              e.preventDefault();
              const fs = selectedFiles();
              void showDiff(undefined, fs[0]?.path);
            } else if (isKey(e, "F4")) {
              e.preventDefault();
              const f = selectedFiles()[0];
              if (f && f.kind !== "deleted") openFile(f.path);
            }
          }}
          emptyText={stash ? "No changes" : ""}
          stateKey={"stash-files"}
        />
      </Split>
    </div>
  );
}
