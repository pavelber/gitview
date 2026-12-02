// File History tab (JetBrains "Show History"): commit table following renames + diff preview + details.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { formatLogDate, formatDate, shortHash } from "../util/format";

// ------------------------------------------------------------------ shared commit table

const ROW_H = 22;

/** Virtualized commit table (Subject | Author | Date | Hash) with multi-select. Also used by Compare views. */
export function CommitTable({
  rows,
  selected,
  onSelect,
  onOpen,
  onContext,
  onKeyDown,
  emptyText,
  hideHash,
}: {
  rows: Commit[];
  selected: string[];
  onSelect: (hashes: string[]) => void;
  onOpen?: (c: Commit) => void;
  onContext?: (e: React.MouseEvent, hashes: string[]) => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  emptyText?: string;
  hideHash?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 300 });
  const anchor = useRef<number>(-1);
  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setView((v) => ({ ...v, height: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const idxOf = (h: string) => rows.findIndex((r) => r.hash === h);
  const ensure = (i: number) => {
    const el = ref.current!;
    const top = i * ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_H - el.clientHeight;
  };
  const click = (e: React.MouseEvent, i: number) => {
    const h = rows[i].hash;
    if (e.ctrlKey || e.metaKey) onSelect(selected.includes(h) ? selected.filter((s) => s !== h) : [...selected, h]);
    else if (e.shiftKey && anchor.current >= 0) {
      const [a, b] = anchor.current < i ? [anchor.current, i] : [i, anchor.current];
      onSelect(rows.slice(a, b + 1).map((r) => r.hash));
    } else {
      onSelect([h]);
      anchor.current = i;
    }
  };
  const key = (e: React.KeyboardEvent) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    const cur = idxOf(selected[selected.length - 1]);
    const go = (i: number) => {
      i = Math.max(0, Math.min(rows.length - 1, i));
      if (!rows[i]) return;
      if (e.shiftKey && anchor.current >= 0) {
        const [a, b] = anchor.current < i ? [anchor.current, i] : [i, anchor.current];
        onSelect(rows.slice(a, b + 1).map((r) => r.hash));
      } else {
        onSelect([rows[i].hash]);
        anchor.current = i;
      }
      ensure(i);
    };
    if (e.key === "ArrowDown") go(cur + 1);
    else if (e.key === "ArrowUp") go(cur < 0 ? 0 : cur - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(rows.length - 1);
    else if (e.key === "PageDown") go(cur + 10);
    else if (e.key === "PageUp") go(cur - 10);
    else if (e.key === "Enter" && cur >= 0) onOpen?.(rows[cur]);
    else if (e.key === "a" && e.ctrlKey) onSelect(rows.map((r) => r.hash));
    else return;
    e.preventDefault();
  };
  const first = Math.max(0, Math.floor(view.top / ROW_H) - 5);
  const last = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW_H) + 5);
  return (
    <div className="ctable col" style={{ height: "100%" }}>
      <div className="ctable-head">
        <span className="c-subject">Subject</span>
        <span className="c-author">Author</span>
        <span className="c-date">Date</span>
        {!hideHash && <span className="c-hash">Hash</span>}
      </div>
      <div
        ref={ref}
        className="list"
        tabIndex={0}
        onKeyDown={key}
        onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
      >
        {rows.length === 0 && emptyText && <div className="empty-text">{emptyText}</div>}
        <div style={{ height: rows.length * ROW_H, position: "relative" }}>
          {rows.slice(first, last).map((c, k) => {
            const i = first + k;
            const sel = selected.includes(c.hash);
            return (
              <div
                key={c.hash}
                className={"trow ctrow" + (sel ? " sel" : "")}
                style={{ position: "absolute", top: i * ROW_H, left: 0, right: 0, height: ROW_H }}
                onMouseDown={(e) => {
                  if (e.button === 0) click(e, i);
                  else if (e.button === 2 && !sel) {
                    onSelect([c.hash]);
                    anchor.current = i;
                  }
                }}
                onDoubleClick={() => onOpen?.(c)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onContext?.(e, sel ? selected : [c.hash]);
                }}
              >
                <span className="c-subject ellipsis" title={c.subject}>
                  {c.refs.filter((r) => r.type !== "head").map((r) => (
                    <span key={r.type + r.name} className={"refchip ref-" + r.type}>{r.name}</span>
                  ))}
                  {c.subject}
                </span>
                <span className="c-author ellipsis">{c.author}</span>
                <span className="c-date ellipsis">{formatLogDate(c.time)}</span>
                {!hideHash && <span className="c-hash ellipsis">{shortHash(c.hash)}</span>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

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
        <div className="dfooter">
          <button className="btn primary" onClick={() => close()}>Close</button>
        </div>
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
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") showDiff();
    else if (e.altKey && e.shiftKey && e.key.toLowerCase() === "a" && current) showAffectedFiles(current);
    else if (e.ctrlKey && e.altKey && e.shiftKey && e.key.toLowerCase() === "c") copyRev();
    else if (e.ctrlKey && e.key === "F5") load();
    else return;
    e.preventDefault();
  };

  const table = (
    <CommitTable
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
        <button className="tbtn" title="Refresh (Ctrl+F5)" onClick={load}><Icon name="refresh" /></button>
        <button className="tbtn" title="Show Diff (Ctrl+D)" disabled={!current} onClick={() => showDiff()}><Icon name="diff" /></button>
        <button className="tbtn" title="Show All Affected Files (Alt+Shift+A)" disabled={!current} onClick={() => current && showAffectedFiles(current)}><Icon name="vcs/changes" /></button>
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

