// File History tab (JetBrains "Show History"): commit table following renames + diff preview + details.
import { isKey, withKeys } from "../system/keys";
import { CommitList } from "../ui/CommitList";
import { DialogFooter } from "../ui/DialogFooter";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { repo, useApp } from "../store";
import { EMPTY, WORKING } from "../git/repo";
import type { Commit, CommitDetails, FileChange, FileHistoryEntry } from "../git/types";
import { openGitTab, closeGitTab, openDiff, openFileRevision, selectInLog, emit, type DiffRequest } from "../workbench";
import { actions } from "../actions/gitActions";
import { DiffViewer } from "../editor/DiffViewer";
import { Split } from "../ui/Split";
import { Icon } from "../ui/Icon";
import { Tree } from "../ui/Tree";
import { buildChangesNodes } from "../ui/ChangesTree";
import { showContextMenu, showMenu, showDialog, type MenuItem } from "../ui/overlays";
import { formatDate, shortHash } from "../util/format";

// ------------------------------------------------------------------ helpers

export function changeToRequest(c: FileChange, leftRev: string, rightRev: string): DiffRequest {
  const added = c.kind === "added" || c.status === "A";
  const deleted = c.kind === "deleted" || c.status === "D";
  return {
    title: c.path,
    left: { rev: added ? EMPTY : leftRev, path: c.orig ?? c.path },
    right: { rev: deleted ? EMPTY : rightRev, path: c.path },
  };
}

export function commitChangeChain(c: { hash: string; parents: string[] }, changes: FileChange[]): DiffRequest[] {
  return changes.map((ch) => changeToRequest(ch, c.parents[0] ?? EMPTY, c.hash));
}

function entryRequest(e: FileHistoryEntry): DiffRequest {
  const parent = e.parents[0];
  const added = e.status === "A" || !parent;
  const deleted = e.status === "D";
  return {
    title: e.path,
    left: { rev: added ? EMPTY : parent, path: e.orig ?? e.path, label: added ? undefined : shortHash(parent) },
    right: { rev: deleted ? EMPTY : e.hash, path: e.path, label: shortHash(e.hash) },
  };
}

/** Dialog listing the files a commit changed (Show All Affected Files). */
export async function showAffectedFiles(c: Commit) {
  const changes = await repo().commitChanges(c.hash);
  const chain = commitChangeChain(c, changes);
  const nodes = buildChangesNodes(changes, "", true);
  await showDialog(
    `Changes in ${shortHash(c.hash)}`,
    (close) => (
      <>
        <div className="dbody" style={{ height: 380 }}>
          <div className="dim ellipsis">{c.subject}</div>
          <Tree
            nodes={nodes}
            emptyText="No files changed"
            onOpen={(n) => {
              if (n.data) {
                const idx = changes.findIndex((x) => x.path === (n.data as FileChange).path);
                if (idx >= 0) openDiff(chain, idx);
                close();
              }
            }}
          />
        </div>
        <DialogFooter ok="Close" onOk={() => close()} />
      </>
    ),
    { width: 560 },
  );
}

// ------------------------------------------------------------------ the tab

export function showFileHistory(path: string): void {
  const name = path.split("/").pop() || path;
  const id = "history:" + path;
  openGitTab({ id, title: "History: " + name, closable: true, render: () => <FileHistory key={id} path={path} tabId={id} /> });
}

function FileHistory({ path, tabId }: { path: string; tabId: string }) {
  const refsVersion = useApp((s) => s.refsVersion);
  const [entries, setEntries] = useState<FileHistoryEntry[] | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [details, setDetails] = useState<CommitDetails | null>(null);
  const [showPreview, setShowPreview] = useState(true);

  const load = useCallback(async () => {
    try {
      setError("");
      const list = await repo().fileHistory(path);
      setEntries(list);
      setSelected((s) => (s.length && list.some((e) => e.hash === s[0]) ? s : list[0] ? [list[0].hash] : []));
    } catch (e: any) {
      setError(String(e?.message || e));
      setEntries([]);
    }
  }, [path]);
  useEffect(() => {
    load();
  }, [load, refsVersion]);

  const rows = useMemo(() => {
    if (!entries) return [];
    const f = filter.trim().toLowerCase();
    if (!f) return entries;
    return entries.filter((e) => e.subject.toLowerCase().includes(f) || e.author.toLowerCase().includes(f) || e.hash.startsWith(f));
  }, [entries, filter]);

  const current = useMemo(() => entries?.find((e) => e.hash === selected[selected.length - 1]) ?? null, [entries, selected]);
  const chain = useMemo(() => (current ? [entryRequest(current)] : []), [current]);

  useEffect(() => {
    setDetails(null);
    if (!current) return;
    let dead = false;
    repo().commitDetails(current.hash).then((d) => !dead && setDetails(d)).catch(() => {});
    return () => {
      dead = true;
    };
  }, [current?.hash]);

  const selEntries = () => (entries ?? []).filter((e) => selected.includes(e.hash));

  const showDiff = (e: FileHistoryEntry | null = current) => {
    if (!e) return;
    openDiff([entryRequest(e)], 0, `diff:history:${e.hash}:${e.path}`);
  };
  const compareWithLocal = (e: FileHistoryEntry | null = current) => {
    if (!e || e.status === "D") return;
    openDiff([{ title: path, left: { rev: e.hash, path: e.path, label: shortHash(e.hash) }, right: { rev: WORKING, path } }], 0);
  };
  const copyRev = async () => {
    const hs = selEntries().map((e) => e.hash).join("\n");
    try {
      await navigator.clipboard.writeText(hs);
    } catch {
      /* ignore */
    }
  };

  const menu = (e: React.MouseEvent) => {
    const c = current;
    const one = selected.length === 1 && !!c;
    const items: MenuItem[] = [
      { text: "Copy Revision Number", shortcut: "Ctrl+Alt+Shift+C", icon: "copy", action: copyRev },
      { text: "Create Patch...", icon: "vcs/patch", disabled: !selected.length, action: () => actions.createPatch(selEntries().map((x) => x.hash)) },
      { text: "Cherry-Pick", icon: "cherryPick", disabled: !selected.length, action: () => actions.cherryPick(selEntries().map((x) => x.hash)) },
      "-",
      { text: "Get", icon: "general/download", disabled: !one || c!.status === "D", action: () => actions.getFromRevision([c!.path], c!.hash) },
      { text: "Show File at Revision", disabled: !one || c!.status === "D", action: () => openFileRevision(c!.path, c!.hash) },
      { text: "Compare with Local", disabled: !one || c!.status === "D", action: () => compareWithLocal() },
      { text: "Show Diff", icon: "diff", shortcut: "Ctrl+D", disabled: !one, action: () => showDiff() },
      { text: "Show Diff in a New Tab or Window", icon: "diff", disabled: !one, action: () => showDiff() },
      { text: "Show All Affected Files", icon: "vcs/changes", shortcut: "Alt+Shift+A", disabled: !one, action: () => showAffectedFiles(c!) },
      { text: "Annotate", icon: "general/listFiles", disabled: !one || c!.status === "D", action: () => emit("editor:annotate-revision", { path: c!.path, rev: c!.hash }) },
      { text: "Show in VCS Log", icon: "toolwindows/vcs", disabled: !one, action: () => selectInLog(c!.hash) },
      { text: "Revert Commit", disabled: !selected.length, action: () => actions.revertCommits(selEntries().map((x) => x.hash)) },
      { text: "Fixup...", disabled: !one, action: () => actions.fixup(c!.hash) },
      { text: "Squash Into...", disabled: !one, action: () => actions.squashInto(c!.hash) },
      "-",
      { text: "New Tag...", disabled: !one, action: () => actions.newTagDialog(c!.hash) },
    ];
    showContextMenu(e, items);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (isKey(e, "Ctrl+D")) showDiff();
    else if (isKey(e, "Alt+Shift+A") && current) showAffectedFiles(current);
    else if (isKey(e, "Ctrl+Alt+Shift+C")) copyRev();
    else if (isKey(e, "Ctrl+F5")) load();
    else return;
    e.preventDefault();
  };

  const table = (
    <CommitList
      rows={rows}
      selected={selected}
      onSelect={setSelected}
      onOpen={(c) => showDiff(c as FileHistoryEntry)}
      onContext={(e) => menu(e)}
      onKeyDown={onKey}
      emptyText={entries === null ? "Loading..." : error || "No history found"}
    />
  );

  const detailsPane = (
    <div className="hist-details selectable">
      {current && (
        <>
          <div style={{ fontWeight: 600, whiteSpace: "pre-wrap" }}>{details?.body ?? current.subject}</div>
          <div className="dim" style={{ marginTop: 6 }}>
            <span style={{ color: "var(--link)" }}>{shortHash(current.hash)}</span> {current.author}
            {details ? ` <${details.email}>` : ""} on {formatDate(current.time)}
          </div>
          {current.orig && <div className="dim">Renamed from {current.orig}</div>}
        </>
      )}
    </div>
  );

  return (
    <div className="col grow" style={{ height: "100%" }}>
      <div className="toolbar" style={{ borderBottom: "1px solid var(--border-2)" }}>
        <button className="tbtn" title={withKeys("Refresh (Ctrl+F5)")} onClick={load}><Icon name="refresh" /></button>
        <button className="tbtn" title={withKeys("Show Diff (Ctrl+D)")} disabled={!current} onClick={() => showDiff()}><Icon name="diff" /></button>
        <button className="tbtn" title={withKeys("Show All Affected Files (Alt+Shift+A)")} disabled={!current} onClick={() => current && showAffectedFiles(current)}><Icon name="vcs/changes" /></button>
        <span className="tsep" />
        <button className="tbtn" title="View Options" onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          showMenu(r.left, r.bottom + 2, [
            { text: "Show Diff Preview", checked: showPreview, action: () => setShowPreview(!showPreview) },
          ]);
        }}><Icon name="show" /></button>
        <span className="search" style={{ marginLeft: 6 }}>
          <Icon name="search" />
          <input placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </span>
        <span className="grow" />
        <button className="tbtn" title="Show in VCS Log" disabled={!current} onClick={() => current && selectInLog(current.hash)}>Show in VCS Log</button>
        <button className="tbtn" title="Close" onClick={() => closeGitTab(tabId)}><Icon name="close" /></button>
      </div>
      <div className="grow row" style={{ alignItems: "stretch" }}>
        {showPreview ? (
          <Split dir="h" initial={560} min={200} persistKey="filehistory.h">
            <Split dir="v" initial={150} second min={50} persistKey="filehistory.v1">
              {table}
              {detailsPane}
            </Split>
            <div className="col grow" style={{ height: "100%" }}>
              {current ? <DiffViewer tabId={tabId + ":preview"} chain={chain} index={0} /> : <div className="welcome">Select a revision</div>}
            </div>
          </Split>
        ) : (
          <Split dir="v" initial={150} second min={50} persistKey="filehistory.v2">
            {table}
            {detailsPane}
          </Split>
        )}
      </div>
    </div>
  );
}

