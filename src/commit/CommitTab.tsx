// Commit tab of the Commit tool window: changes tree with checkboxes + commit message panel (non-modal commit).
import { isKey, isMod, withKeys } from "../system/keys";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Tree, type TreeNode } from "../ui/Tree";
import { Split } from "../ui/Split";
import { Icon } from "../ui/Icon";
import { buildChangesNodes, collectItems } from "../ui/ChangesTree";
import { confirmDialog, messageDialog, notify, showContextMenu, showDialog, showMenu, showPopup, type MenuItem } from "../ui/overlays";
import { getState, refreshAll, repo, runTask, useApp } from "../store";
import { on, openDiff, openFile } from "../workbench";
import { registerShortcut } from "../actions/registry";
import { actions } from "../actions/gitActions";
import { saveAll } from "../editor/FileEditor";
import type { StatusFile } from "../git/types";
import { plural, subjectOf } from "../util/format";
import { localDiffRequest, pathsOf } from "./diffs";

// ---- Ctrl+Alt+K (Commit and Push) is registered once; it only acts while the tab is mounted.
let commitAndPushHandler: (() => void) | null = null;
registerShortcut("Ctrl+Alt+K", () => {
  if (!commitAndPushHandler) return false;
  commitAndPushHandler();
});

const HISTORY_KEY = "commit.messageHistory";
const loadHistory = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
  } catch {
    return [];
  }
};
const pushHistory = (msg: string) => {
  const h = [msg, ...loadHistory().filter((m) => m !== msg)].slice(0, 20);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(h));
};
const lsGet = (k: string, d = "") => {
  try {
    return localStorage.getItem(k) ?? d;
  } catch {
    return d;
  }
};
const lsSet = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
};

type Group = "conflicts" | "changes" | "unversioned";
const PREFIX: Record<Group, string> = { conflicts: "x:", changes: "c:", unversioned: "u:" };
const groupOf = (f: StatusFile): Group => (f.kind === "conflict" ? "conflicts" : f.kind === "unversioned" ? "unversioned" : "changes");

const NO_FILES: StatusFile[] = []; // one array: a new one on every render would never settle

export function CommitTab() {
  const status = useApp((s) => s.status);
  const root = useApp((s) => s.repo?.root ?? "");
  const user = useApp((s) => s.user);

  const [groupByDir, setGroupByDir] = useState(() => lsGet("commit.groupByDir", "1") === "1");
  const [showUnversioned, setShowUnversioned] = useState(() => lsGet("commit.showUnversioned", "1") === "1");
  const [collapse, setCollapse] = useState<{ gen: number; all: boolean }>({ gen: 0, all: false });
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const known = useRef<Set<string>>(new Set());
  const [selection, setSelection] = useState<string[]>([]);

  const draftKey = "commit.draft:" + root;
  const [message, setMessage] = useState(() => lsGet(draftKey));
  const [amend, setAmend] = useState(false);
  const [author, setAuthor] = useState("");
  const [signOff, setSignOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const msgRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => lsSet(draftKey, message), [draftKey, message]);

  // ---------------------------------------------------------------- model

  const files = status?.files ?? NO_FILES;
  const { nodes, byId } = useMemo(() => {
    const byId = new Map<string, StatusFile>();
    const groups: Record<Group, StatusFile[]> = { conflicts: [], changes: [], unversioned: [] };
    for (const f of files) {
      const g = groupOf(f);
      groups[g].push(f);
      byId.set(PREFIX[g] + f.path, f);
    }
    const out: TreeNode<StatusFile>[] = [];
    const add = (g: Group, label: string, extra: Partial<TreeNode<StatusFile>> = {}) => {
      const list = groups[g];
      if (!list.length) return;
      out.push({
        id: "g:" + g,
        label,
        bold: true,
        hint: plural(list.length, "file"),
        children: buildChangesNodes(list, PREFIX[g], groupByDir),
        ...extra,
      });
    };
    add("conflicts", "Merge Conflicts", {
      right: (
        <span className="link" onMouseDown={(e) => e.stopPropagation()} onClick={() => void actions.resolveConflicts()}>
          Resolve
        </span>
      ),
    });
    add("changes", "Changes");
    if (showUnversioned) add("unversioned", "Unversioned Files");
    return { nodes: out, byId };
  }, [files, groupByDir, showUnversioned]);

  // Keep check state across refreshes: new tracked files are checked, unversioned ones are not.
  useEffect(() => {
    setChecked((prev) => {
      const next = new Set<string>();
      for (const id of byId.keys()) {
        if (!known.current.has(id)) {
          known.current.add(id);
          if (id.startsWith("c:")) next.add(id);
        } else if (prev.has(id)) next.add(id);
      }
      return next;
    });
  }, [byId]);

  const allNodes = useMemo(() => {
    const m = new Map<string, TreeNode<StatusFile>>();
    const walk = (ns: TreeNode<StatusFile>[]) =>
      ns.forEach((n) => {
        m.set(n.id, n);
        if (n.children) walk(n.children);
      });
    walk(nodes);
    return m;
  }, [nodes]);

  const selectedFiles = useCallback((): StatusFile[] => {
    const picked = selection.map((id) => allNodes.get(id)).filter(Boolean) as TreeNode<StatusFile>[];
    return collectItems(picked);
  }, [selection, allNodes]);

  const checkedFiles = (): StatusFile[] =>
    [...checked].map((id) => byId.get(id)).filter((f): f is StatusFile => !!f && f.kind !== "conflict");

  // ---------------------------------------------------------------- actions

  const showDiff = (list: StatusFile[]) => {
    if (list.some((f) => f.kind === "conflict") && list.every((f) => f.kind === "conflict")) {
      void actions.resolveConflicts();
      return;
    }
    const all = files.filter((f) => f.kind !== "conflict");
    const picked = list.filter((f) => f.kind !== "conflict");
    if (!all.length) return;
    const sorted = [...all].sort((a, b) => a.path.localeCompare(b.path));
    const chainFiles = picked.length > 1 ? [...picked].sort((a, b) => a.path.localeCompare(b.path)) : sorted;
    const focus = picked[0];
    const idx = Math.max(0, chainFiles.findIndex((f) => f.path === focus?.path));
    openDiff(chainFiles.map(localDiffRequest), idx, "diff:local-changes");
  };

  const jumpToSource = (list: StatusFile[]) => {
    for (const f of list) if (f.kind !== "deleted") openFile(f.path);
  };

  const deleteFiles = async (list: StatusFile[]) => {
    if (!list.length) return;
    const what = list.length === 1 ? `"${list[0].path.split("/").pop()}"` : plural(list.length, "file");
    if (!(await confirmDialog("Delete", `Delete ${what}?`, "Delete"))) return;
    await runTask("Deleting", () => repo().deleteUnversioned(list.map((f) => f.path)));
  };

  const addToVcs = async (list: StatusFile[]) => {
    const targets = list.filter((f) => f.kind === "unversioned");
    if (!targets.length) return;
    await runTask("Adding to VCS", () => repo().add(targets.map((f) => f.path)));
  };

  const rollback = (list: StatusFile[]) => {
    const paths = list.length ? pathsOf(list) : undefined;
    void actions.rollbackDialog(paths);
  };

  const patchText = async (list: StatusFile[]) => {
    const tracked = list.filter((f) => f.kind !== "unversioned" && f.kind !== "conflict");
    const paths = tracked.length || list.length ? pathsOf(tracked) : undefined;
    const r = await runTask("Creating patch", () => repo().diffPatch(paths ?? []), { refresh: false });
    return r ?? "";
  };
  const createPatch = async (list: StatusFile[]) => {
    const text = await patchText(list);
    if (!text) {
      notify({ type: "info", title: "Nothing to include in the patch" });
      return;
    }
    await showDialog<void>("Create Patch from Local Changes", (close) => <PatchBody patch={text} close={close} />, { width: 760 });
  };
  const copyPatch = async (list: StatusFile[]) => {
    const text = await patchText(list);
    if (!text) return notify({ type: "info", title: "Nothing to copy" });
    await navigator.clipboard.writeText(text);
    notify({ type: "success", title: "Patch copied to clipboard" });
  };

  const checkOnly = (list: StatusFile[]) => {
    const ids = new Set<string>();
    for (const f of list) ids.add(PREFIX[groupOf(f)] + f.path);
    setChecked(ids);
    msgRef.current?.focus();
  };

  const toggleAmend = async (on: boolean) => {
    setAmend(on);
    if (on && !message.trim()) {
      try {
        const d = await repo().commitDetails("HEAD");
        setMessage(d.body);
      } catch {
        /* no commits yet */
      }
    }
  };

  const doCommit = async (push: boolean) => {
    if (busy) return;
    const list = checkedFiles();
    if (!list.length && !amend) {
      await messageDialog("Commit", "No changes selected", undefined, { icon: "warning" });
      return;
    }
    const msg = message.replace(/\s+$/, "");
    if (!msg.trim()) {
      await messageDialog("Commit", "Please enter a commit message", undefined, { icon: "warning" });
      msgRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await saveAll();
      const paths = pathsOf(list);
      const extras = repo().wholeCommitExtras(getState().status, paths);
      if (extras.length) {
        const shown = extras.slice(0, 10).join("\n") + (extras.length > 10 ? `\n… and ${extras.length - 10} more` : "");
        if (!(await confirmDialog("Commit Merge", `Git can only commit a merge as a whole. These staged files will be included too:\n${shown}`, "Commit"))) return;
      }
      const ok = await runTask("Committing", async () => {
        await repo().commit(msg, paths.length ? paths : null, { amend, author: author.trim() || undefined, signOff });
        return true;
      });
      if (!ok) return;
      pushHistory(msg);
      setMessage("");
      lsSet(draftKey, "");
      setAmend(false);
      notify({ type: "success", title: `${plural(Math.max(list.length, 1), "file")} committed: ${subjectOf(msg)}` });
      if (push) await actions.pushDialog();
    } finally {
      setBusy(false);
    }
  };
  const commitRef = useRef(doCommit);
  commitRef.current = doCommit;

  useEffect(() => {
    commitAndPushHandler = () => void commitRef.current(true);
    const offFocus = on("commit:focus", () => msgRef.current?.focus());
    const offMsg = on("commit:setMessage", (m: string) => setMessage(String(m ?? "")));
    return () => {
      commitAndPushHandler = null;
      offFocus();
      offMsg();
    };
  }, []);

  const showHistory = (anchor: { x: number; y: number }) => {
    const h = loadHistory();
    if (!h.length) return notify({ type: "info", title: "No commit messages in history" });
    const items: MenuItem[] = h.map((m) => ({ text: subjectOf(m).slice(0, 80) || "(empty)", action: () => setMessage(m) }));
    showMenu(anchor.x, anchor.y, items, { minWidth: 240 });
  };

  const showOptions = (anchor: { x: number; y: number }) => {
    showPopup(anchor, () => (
      <CommitOptions author={author} placeholder={`${user.name} <${user.email}>`} signOff={signOff} onAuthor={setAuthor} onSignOff={setSignOff} />
    ));
  };

  // ---------------------------------------------------------------- menus

  const contextMenu = (e: React.MouseEvent, ns: TreeNode<StatusFile>[]) => {
    const list = collectItems(ns);
    if (!list.length) return;
    const single = list.length === 1;
    const f = list[0];
    const hasConflict = list.some((x) => x.kind === "conflict");
    const hasUnv = list.some((x) => x.kind === "unversioned");
    const hasTracked = list.some((x) => x.kind !== "unversioned" && x.kind !== "conflict");
    const abs = (p: string) => repo().abs(p);
    const items: MenuItem[] = [
      ...(hasConflict
        ? ([
            { text: "Merge...", icon: "merge", action: () => actions.resolveConflicts() },
            {
              text: "Accept Theirs",
              action: () => void runTask("Accepting theirs", () => repo().acceptSide(list.filter((x) => x.kind === "conflict").map((x) => x.path), "theirs")),
            },
            {
              text: "Accept Yours",
              action: () => void runTask("Accepting yours", () => repo().acceptSide(list.filter((x) => x.kind === "conflict").map((x) => x.path), "ours")),
            },
            "-",
          ] as MenuItem[])
        : []),
      { text: single ? "Commit File..." : "Commit Files...", icon: "commit", disabled: hasConflict && !hasTracked && !hasUnv, action: () => checkOnly(list.filter((x) => x.kind !== "conflict")) },
      { text: "Rollback...", icon: "rollback", shortcut: "Ctrl+Alt+Z", disabled: !hasTracked && !hasUnv, action: () => rollback(list) },
      { text: "Show Diff", icon: "diff", shortcut: "Ctrl+D", action: () => showDiff(list) },
      { text: "Jump to Source", shortcut: "F4", disabled: list.every((x) => x.kind === "deleted"), action: () => jumpToSource(list) },
      {
        text: "Copy Path/Reference...",
        children: [
          { text: "Absolute Path", action: () => void navigator.clipboard.writeText(abs(f.path)) },
          { text: "File Name", action: () => void navigator.clipboard.writeText(f.path.split("/").pop()!) },
          "-",
          { text: "Path From Repository Root", action: () => void navigator.clipboard.writeText(list.map((x) => x.path).join("\n")) },
        ],
      },
      "-",
      { text: "Delete", shortcut: "Delete", action: () => deleteFiles(list) },
      { text: "Add to VCS", shortcut: "Ctrl+Alt+A", disabled: !hasUnv, action: () => addToVcs(list) },
      "-",
      { text: "Create Patch from Local Changes...", icon: "patch", disabled: !hasTracked, action: () => createPatch(list) },
      { text: "Copy as Patch to Clipboard", disabled: !hasTracked, action: () => copyPatch(list) },
      { text: "Stash Changes...", icon: "stash", action: () => actions.stashDialog() },
      "-",
      { text: "Refresh", icon: "refresh", action: () => void refreshAll() },
      "-",
      {
        text: "Git",
        children: [
          { text: single ? "Commit File" : "Commit Files", action: () => checkOnly(list.filter((x) => x.kind !== "conflict")) },
          { text: "Add", shortcut: "Ctrl+Alt+A", icon: "add", disabled: !hasUnv, action: () => addToVcs(list) },
          "-",
          { text: "Annotate", disabled: !single || f.kind === "unversioned" || f.kind === "added" || f.kind === "deleted", action: () => actions.annotate(f.path) },
          { text: "Compare with Same Repository Version", icon: "diff", shortcut: "Ctrl+D", action: () => showDiff(list) },
          { text: "Compare with Revision...", disabled: !single || !hasTracked, action: () => actions.compareWithRevision(f.path) },
          { text: "Compare with Branch or Tag...", disabled: !single || !hasTracked, action: () => actions.compareWithBranch(f.path) },
          { text: "Show History", icon: "history", disabled: !single || f.kind === "unversioned", action: () => actions.showFileHistory(f.path) },
          "-",
          { text: "Rollback...", icon: "rollback", shortcut: "Ctrl+Alt+Z", action: () => rollback(list) },
          "-",
          { text: "Resolve Conflicts...", disabled: !hasConflict, action: () => actions.resolveConflicts() },
          "-",
          { text: "Push...", icon: "push", shortcut: "Ctrl+Shift+K", action: () => actions.pushDialog() },
          { text: "Pull...", action: () => actions.pullDialog() },
          { text: "Fetch", icon: "fetch", action: () => actions.fetch() },
          "-",
          { text: "New Branch...", shortcut: "Ctrl+Alt+N", action: () => actions.newBranchDialog() },
          { text: "New Tag...", action: () => actions.newTagDialog("HEAD") },
          "-",
          { text: "Stash Changes...", action: () => actions.stashDialog() },
          { text: "Unstash Changes...", action: () => actions.unstashDialog() },
        ],
      },
    ];
    showContextMenu(e, items);
  };

  const onTreeKey = (e: React.KeyboardEvent, ns: TreeNode<StatusFile>[]) => {
    const list = collectItems(ns);
    if (isKey(e, "Ctrl+D")) {
      e.preventDefault();
      if (list.length) showDiff(list);
    } else if (isKey(e, "F4")) {
      e.preventDefault();
      jumpToSource(list);
    } else if (isKey(e, "Delete")) {
      e.preventDefault();
      void deleteFiles(list);
    } else if (isKey(e, "Ctrl+Alt+Z")) {
      e.preventDefault();
      rollback(list);
    } else if (isKey(e, "Ctrl+Alt+A")) {
      e.preventDefault();
      void addToVcs(list);
    }
  };

  const viewOptions = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    showMenu(r.left, r.bottom, [
      { header: "Group By" },
      {
        text: "Directory",
        shortcut: "Ctrl+Alt+P",
        checked: groupByDir,
        action: () => {
          lsSet("commit.groupByDir", groupByDir ? "0" : "1");
          setGroupByDir(!groupByDir);
        },
      },
      "-",
      { header: "Show" },
      {
        text: "Unversioned Files",
        checked: showUnversioned,
        action: () => {
          lsSet("commit.showUnversioned", showUnversioned ? "0" : "1");
          setShowUnversioned(!showUnversioned);
        },
      },
    ]);
  };

  const selForActions = selectedFiles();
  const hasChanges = files.length > 0;
  const nChecked = checkedFiles().length;

  return (
    <div className="cm-col">
      <div className="toolbar">
        <button className="tbtn" title="Refresh" onClick={() => void refreshAll()}>
          <Icon name="refresh" />
        </button>
        <button className="tbtn" title={withKeys("Rollback...  (Ctrl+Alt+Z)")} disabled={!hasChanges} onClick={() => rollback(selForActions)}>
          <Icon name="rollback" />
        </button>
        <button className="tbtn" title={withKeys("Show Diff  (Ctrl+D)")} disabled={!hasChanges} onClick={() => showDiff(selForActions)}>
          <Icon name="diff" />
        </button>
        <button className="tbtn" title="View Options" onClick={viewOptions}>
          <Icon name="show" />
          <span className="chev">▾</span>
        </button>
        <span className="tsep" />
        <button className="tbtn" title="Expand All" onClick={() => setCollapse((c) => ({ gen: c.gen + 1, all: false }))}>
          <Icon name="expandAll" />
        </button>
        <button className="tbtn" title="Collapse All" onClick={() => setCollapse((c) => ({ gen: c.gen + 1, all: true }))}>
          <Icon name="collapseAll" />
        </button>
      </div>
      <Split dir="v" initial={190} second min={120} persistKey="commit.msg">
        <Tree
          key={collapse.gen}
          nodes={nodes}
          selection={selection}
          onSelectionChange={setSelection}
          checked={checked}
          onCheckedChange={setChecked}
          onOpen={(n) => {
            if (n.data) showDiff([n.data]);
          }}
          onContextMenu={contextMenu}
          onKeyDown={onTreeKey}
          defaultCollapsed={() => collapse.all}
          stateKey={"commit-tree-" + collapse.gen}
          emptyText="No changes"
        />
        <div className="cm-panel">
          <div className="cm-box">
            <textarea
              ref={msgRef}
              className="cm-msg"
              placeholder="Commit Message"
              spellCheck={false}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (isMod(e) && e.key === "Enter") {
                  e.preventDefault();
                  void doCommit(false);
                } else if (isKey(e, "Ctrl+M")) {
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  showHistory({ x: r.left, y: r.top + 24 });
                } else if (isKey(e, "Ctrl+O")) {
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  showOptions({ x: r.right - 200, y: r.bottom - 80 });
                } else if (isKey(e, "Alt+M")) {
                  e.preventDefault();
                  void toggleAmend(!amend);
                }
              }}
            />
            <button
              className="tbtn cm-hist"
              title={withKeys("Commit Message History  (Ctrl+M)")}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                showHistory({ x: r.left, y: r.bottom });
              }}
            >
              <Icon name="history" />
            </button>
          </div>
          <div className="cm-actions">
            <label className="check" title={withKeys("Amend Commit  (Alt+M)")}>
              <input type="checkbox" checked={amend} onChange={(e) => void toggleAmend(e.target.checked)} />
              Amend
            </label>
            <span style={{ flex: 1 }} />
            <button
              className="tbtn"
              title={withKeys("Show Commit Options  (Ctrl+O)")}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                showOptions({ x: r.left - 200, y: r.top - 110 });
              }}
            >
              <Icon name="settings" />
            </button>
          </div>
          <div className="cm-actions">
            <button className="btn primary" disabled={busy} onClick={() => void doCommit(false)} title={nChecked ? withKeys(`Commit ${plural(nChecked, "file")}  (Ctrl+Enter)`) : "No changes selected"}>
              {amend ? "Amend Commit" : "Commit"}
            </button>
            <button className="btn" disabled={busy} onClick={() => void doCommit(true)} title={withKeys("Commit and Push...  (Ctrl+Alt+K)")}>
              Commit and Push...
            </button>
          </div>
        </div>
      </Split>
    </div>
  );
}

function CommitOptions({ author, placeholder, signOff, onAuthor, onSignOff }: { author: string; placeholder: string; signOff: boolean; onAuthor: (v: string) => void; onSignOff: (v: boolean) => void }) {
  const [a, setA] = useState(author);
  const [s, setS] = useState(signOff);
  return (
    <div className="cm-options">
      <label className="field">
        Author:
        <input
          className="input"
          placeholder={placeholder}
          value={a}
          onChange={(e) => {
            setA(e.target.value);
            onAuthor(e.target.value);
          }}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={s}
          onChange={(e) => {
            setS(e.target.checked);
            onSignOff(e.target.checked);
          }}
        />
        Sign-off commit
      </label>
    </div>
  );
}

function PatchBody({ patch, close }: { patch: string; close: () => void }) {
  return (
    <>
      <div className="dbody">
        <textarea className="input" readOnly value={patch} rows={22} style={{ fontFamily: "var(--font-mono)", fontSize: 12, whiteSpace: "pre", resize: "none" }} />
      </div>
      <div className="dfooter">
        <button
          className="btn primary"
          onClick={async () => {
            await navigator.clipboard.writeText(patch);
            notify({ type: "success", title: "Patch copied to clipboard" });
          }}
        >
          Copy
        </button>
        <button className="btn" onClick={close}>
          Close
        </button>
      </div>
    </>
  );
}
