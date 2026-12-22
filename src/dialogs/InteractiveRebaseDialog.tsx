// JetBrains "Rebasing Commits" dialog (interactive rebase with a todo editor).
import { isKey, isMod, withKeys } from "../system/keys";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { repo, runTask, refreshAll, getState } from "../store";
import type { Commit, CommitDetails, FileChange } from "../git/types";
import { showDialog, showContextMenu, notify, messageDialog, confirmDialog, inputDialog, type MenuItem } from "../ui/overlays";
import { openDiff } from "../workbench";
import { actions } from "../actions/gitActions";
import { Tree } from "../ui/Tree";
import { buildChangesNodes } from "../ui/ChangesTree";
import { commitChangeChain } from "../history/FileHistoryTab";
import { formatDate, shortHash } from "../util/format";

type Action = "pick" | "edit" | "reword" | "squash" | "fixup" | "drop";
const ACTION_LABEL: Record<Action, string> = { pick: "Pick", edit: "Edit", reword: "Reword", squash: "Squash", fixup: "Fixup", drop: "Drop" };
const ACTIONS: Action[] = ["pick", "edit", "reword", "squash", "fixup", "drop"];

interface Row {
  commit: Commit;
  action: Action;
  message?: string; // edited message (reword) or combined message override (group base)
}

type Entry = { hash: string; action: "pick" | "reword" | "squash" | "fixup" | "drop" | "edit"; message?: string };

async function loadCommits(fromHash: string): Promise<{ base: string | null; commits: Commit[] }> {
  const d = await repo().commitDetails(fromHash);
  const base = d.parents[0] ?? null;
  const list = base ? await repo().commitsBetween(base, "HEAD") : await repo().log({ branches: ["HEAD"] }, 0, 5000);
  return { base, commits: [...list].reverse() };
}

const msgOf = (d: CommitDetails | undefined, c: Commit) => (d?.body ?? c.subject).replace(/\s+$/, "");

/** Find group members: a base row (not squash/fixup/drop) followed by squash/fixup rows. */
function groupOf(rows: Row[], i: number): { base: number; members: number[] } | null {
  let b = i;
  if (rows[i].action === "drop") return null;
  while (b >= 0 && (rows[b].action === "squash" || rows[b].action === "fixup" || rows[b].action === "drop")) b--;
  if (b < 0) return null;
  const members: number[] = [];
  for (let k = b + 1; k < rows.length; k++) {
    const a = rows[k].action;
    if (a === "squash" || a === "fixup") members.push(k);
    else if (a === "drop") continue;
    else break;
  }
  return { base: b, members };
}

function buildEntries(rows: Row[], details: Map<string, CommitDetails>): Entry[] {
  const out: Entry[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.action === "drop") continue;
    if (r.action === "squash" || r.action === "fixup") continue; // emitted with their group
    const g = groupOf(rows, i);
    const members = g?.members ?? [];
    const hasSquash = members.some((k) => rows[k].action === "squash");
    if (!members.length) {
      out.push({ hash: r.commit.hash, action: r.action as Entry["action"], message: r.action === "reword" ? r.message ?? msgOf(details.get(r.commit.hash), r.commit) : undefined });
      continue;
    }
    // group with squash/fixup members
    const base = r.action === "reword" || r.action === "edit" ? r.action : "pick";
    if (!hasSquash) {
      out.push({ hash: r.commit.hash, action: base === "reword" ? "reword" : (base as Entry["action"]), message: base === "reword" ? r.message ?? msgOf(details.get(r.commit.hash), r.commit) : undefined });
      for (const k of members) out.push({ hash: rows[k].commit.hash, action: "fixup" });
    } else {
      out.push({ hash: r.commit.hash, action: base === "edit" ? "edit" : "pick" });
      const msg = r.message ?? combinedMessage(rows, i, members, details);
      members.forEach((k, n) => {
        const last = n === members.length - 1;
        out.push(last ? { hash: rows[k].commit.hash, action: "squash", message: msg } : { hash: rows[k].commit.hash, action: rows[k].action as Entry["action"] });
      });
    }
  }
  return out;
}

function combinedMessage(rows: Row[], base: number, members: number[], details: Map<string, CommitDetails>) {
  const parts = [rows[base].message ?? msgOf(details.get(rows[base].commit.hash), rows[base].commit)];
  for (const k of members) if (rows[k].action === "squash") parts.push(msgOf(details.get(rows[k].commit.hash), rows[k].commit));
  return parts.join("\n\n");
}

/** Run the rebase, handle conflicts and report the result like JetBrains. */
async function runRebase(base: string | null, entries: Entry[], doneText = "Rebase successful") {
  const r = await runTask("Rebasing", () => repo().rebaseInteractive(base, entries));
  await refreshAll();
  const st = getState().status;
  if (!r) return;
  if (st?.files.some((f) => f.kind === "conflict")) {
    notify({ type: "warning", title: "Rebase stopped due to conflicts", message: "Resolve the conflicts and continue the rebase." });
    await actions.resolveConflicts();
    return;
  }
  if (r.code === 0 && st?.operation === "rebase") {
    notify({ type: "info", title: "Rebase stopped for editing", message: "Amend the commit and continue the rebase.", actions: [{ text: "Continue", run: () => void actions.continueOperation() }, { text: "Abort", run: () => void actions.abortOperation() }] });
  } else if (r.code === 0) {
    notify({ type: "success", title: doneText });
  } else {
    notify({
      type: "error",
      title: "Rebase failed",
      message: (r.stderr || r.stdout).trim().slice(0, 600),
      actions: st?.operation === "rebase" ? [{ text: "Abort", run: () => void actions.abortOperation() }] : undefined,
    });
  }
}

export async function showInteractiveRebaseDialog(fromHash: string, preset?: { action: "squash" | "drop" | "reword" | "fixup"; hashes: string[] }): Promise<void> {
  const st = getState().status;
  if (st?.operation) {
    await messageDialog("Rebasing Commits", `Cannot rebase while a ${st.operation} is in progress.`, undefined, { icon: "warning" });
    return;
  }
  let loaded: { base: string | null; commits: Commit[] };
  try {
    loaded = await loadCommits(fromHash);
  } catch (e: any) {
    notify({ type: "error", title: "Rebase failed", message: String(e?.message || e) });
    return;
  }
  if (loaded.commits.some((c) => c.parents.length > 1)) {
    await messageDialog("Rebasing Commits", "The selected range contains merge commits; interactive rebase cannot be performed on them.", undefined, { icon: "warning" });
    return;
  }
  const { base, commits } = loaded;
  const details = new Map<string, CommitDetails>();
  await Promise.all(commits.slice(0, 300).map((c) => repo().commitDetails(c.hash).then((d) => details.set(c.hash, d)).catch(() => {})));
  const rows: Row[] = commits.map((c) => ({ commit: c, action: "pick" }));

  // Direct operations like JetBrains' "Drop Commits" / "Edit Commit Message".
  if (preset?.action === "drop") {
    const n = preset.hashes.length;
    if (!(await confirmDialog("Drop Commits", `Drop ${n} commit${n === 1 ? "" : "s"}? This rewrites history.`, "Drop", "Cancel"))) return;
    rows.forEach((r) => preset.hashes.includes(r.commit.hash) && (r.action = "drop"));
    await runRebase(base, buildEntries(rows, details), "Drop successful");
    return;
  }
  if (preset?.action === "reword") {
    const h = preset.hashes[0];
    const r = rows.find((x) => x.commit.hash === h);
    if (!r) return;
    const msg = await inputDialog("Edit Commit Message", "Commit message:", msgOf(details.get(h), r.commit), { multiline: true, okText: "OK" });
    if (msg === undefined) return;
    r.action = "reword";
    r.message = msg;
    await runRebase(base, buildEntries(rows, details), "Edit message successful");
    return;
  }
  if (preset?.action === "squash" || preset?.action === "fixup") {
    const idx = rows.map((r, i) => (preset.hashes.includes(r.commit.hash) ? i : -1)).filter((i) => i >= 0);
    // squash all but the oldest into the oldest
    idx.slice(1).forEach((i) => (rows[i].action = preset.action as Action));
  }

  await showDialog<void>(
    "Rebasing Commits",
    (close) => <RebaseBody initial={rows} details={details} base={base} presetSquash={preset?.action === "squash"} close={() => close()} />,
    { width: 920, height: 560 },
  );
}

function RebaseBody({ initial, details, base, presetSquash, close }: { initial: Row[]; details: Map<string, CommitDetails>; base: string | null; presetSquash: boolean; close: () => void }) {
  const [rows, setRows] = useState<Row[]>(initial);
  const [sel, setSel] = useState<string[]>(() => {
    const first = initial.findIndex((r) => r.action === "squash");
    return [initial[first >= 1 ? first - 1 : 0]?.commit.hash].filter(Boolean);
  });
  const [files, setFiles] = useState<FileChange[]>([]);
  const anchor = useRef(-1);
  const listRef = useRef<HTMLDivElement>(null);
  const original = useRef(initial.map((r) => r.commit.hash).join());
  const changed = rows.map((r) => r.commit.hash).join() !== original.current || rows.some((r) => r.action !== "pick");

  const cur = rows.findIndex((r) => r.commit.hash === sel[sel.length - 1]);
  const curRow = cur >= 0 ? rows[cur] : null;

  useEffect(() => {
    setFiles([]);
    if (!curRow) return;
    let dead = false;
    repo().commitChanges(curRow.commit.hash).then((f) => !dead && setFiles(f)).catch(() => {});
    return () => {
      dead = true;
    };
  }, [curRow?.commit.hash]);

  const idxs = rows.map((r, i) => (sel.includes(r.commit.hash) ? i : -1)).filter((i) => i >= 0);

  const setAction = (a: Action) => {
    setRows((rs) => {
      const next = rs.map((r) => ({ ...r }));
      for (const i of idxs) {
        if ((a === "squash" || a === "fixup") && !next.slice(0, i).some((r) => r.action !== "drop")) continue; // nothing above to squash into
        next[i].action = a;
        if (a === "reword" && next[i].message === undefined) next[i].message = msgOf(details.get(next[i].commit.hash), next[i].commit);
        if (a !== "reword" && !(next[i].message !== undefined && groupOf(next, i)?.members.length)) next[i].message = undefined;
      }
      return next;
    });
  };
  const canSquashHere = idxs.length > 0 && idxs.every((i) => rows.slice(0, i).some((r) => r.action !== "drop"));

  const move = (dir: -1 | 1) => {
    if (!idxs.length) return;
    if (dir < 0 && idxs[0] === 0) return;
    if (dir > 0 && idxs[idxs.length - 1] === rows.length - 1) return;
    setRows((rs) => {
      const next = [...rs];
      const order = dir < 0 ? idxs : [...idxs].reverse();
      for (const i of order) [next[i], next[i + dir]] = [next[i + dir], next[i]];
      return next;
    });
  };

  const click = (e: React.MouseEvent, i: number) => {
    const h = rows[i].commit.hash;
    if (isMod(e)) setSel(sel.includes(h) ? sel.filter((s) => s !== h) : [...sel, h]);
    else if (e.shiftKey && anchor.current >= 0) {
      const [a, b] = anchor.current < i ? [anchor.current, i] : [i, anchor.current];
      setSel(rows.slice(a, b + 1).map((r) => r.commit.hash));
    } else {
      setSel([h]);
      anchor.current = i;
    }
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.altKey && e.key === "ArrowUp") move(-1);
    else if (e.altKey && e.key === "ArrowDown") move(1);
    else if (!e.altKey && e.key === "ArrowDown" && cur < rows.length - 1) setSel([rows[cur + 1].commit.hash]);
    else if (!e.altKey && e.key === "ArrowUp" && cur > 0) setSel([rows[cur - 1].commit.hash]);
    else if (isKey(e, "Ctrl+A")) setSel(rows.map((r) => r.commit.hash));
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const menu = (e: React.MouseEvent) => {
    const items: MenuItem[] = [
      ...ACTIONS.map<MenuItem>((a) => ({ text: ACTION_LABEL[a], disabled: (a === "squash" || a === "fixup") && !canSquashHere, action: () => setAction(a) })),
      "-",
      { text: "Move Up", shortcut: "Alt+Up", action: () => move(-1) },
      { text: "Move Down", shortcut: "Alt+Down", action: () => move(1) },
    ];
    showContextMenu(e, items);
  };

  // message editing target
  const group = curRow ? groupOf(rows, cur) : null;
  const isBaseWithSquash = !!group && group.base === cur && group.members.some((k) => rows[k].action === "squash");
  const editMessage = (v: string) => setRows((rs) => rs.map((r, i) => (i === cur ? { ...r, message: v } : r)));
  const combined = isBaseWithSquash && group ? curRow!.message ?? combinedMessage(rows, cur, group.members, details) : "";
  const baseOfCur = curRow && (curRow.action === "squash" || curRow.action === "fixup") && group ? rows[group.base] : null;

  const dropped = rows.filter((r) => r.action === "drop").length;
  const start = async () => {
    const entries = buildEntries(rows, details);
    if (!entries.length) {
      await messageDialog("Rebasing Commits", "Cannot drop all commits.", undefined, { icon: "warning" });
      return;
    }
    // base moves up when leading commits are untouched? Keep full range; git skips identical picks quickly.
    close();
    await runRebase(base, entries);
  };

  const nodes = useMemo(() => buildChangesNodes(files, "", true), [files]);

  return (
    <>
      <div className="dbody" style={{ flexDirection: "row", gap: 0, padding: 0, minHeight: 0 }}>
        <div className="col" style={{ width: "58%", minWidth: 0, borderRight: "1px solid var(--border-2)" }}>
          <div className="toolbar rb-toolbar" style={{ flexWrap: "wrap" }}>
            {ACTIONS.map((a) => (
              <button key={a} className="btn small" disabled={!idxs.length || ((a === "squash" || a === "fixup") && !canSquashHere)} onClick={() => setAction(a)}>
                {ACTION_LABEL[a]}
              </button>
            ))}
            <span className="tsep" />
            <button className="btn small" title={withKeys("Move Up (Alt+Up)")} disabled={!idxs.length || idxs[0] === 0} onClick={() => move(-1)}>Move Up</button>
            <button className="btn small" title={withKeys("Move Down (Alt+Down)")} disabled={!idxs.length || idxs[idxs.length - 1] === rows.length - 1} onClick={() => move(1)}>Move Down</button>
          </div>
          <div className="rb-head">
            <span className="rb-act">Action</span>
            <span className="rb-subj">Commit</span>
            <span className="rb-auth">Author</span>
          </div>
          <div ref={listRef} className="list" tabIndex={0} onKeyDown={onKey}>
            {rows.map((r, i) => (
              <div
                key={r.commit.hash}
                className={"trow rb-row act-" + r.action + (sel.includes(r.commit.hash) ? " sel" : "")}
                onMouseDown={(e) => {
                  if (e.button === 0) click(e, i);
                  else if (e.button === 2 && !sel.includes(r.commit.hash)) {
                    setSel([r.commit.hash]);
                    anchor.current = i;
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  menu(e);
                }}
              >
                <span className="rb-act">{ACTION_LABEL[r.action]}</span>
                <span className="rb-subj ellipsis" title={r.commit.subject}>{r.action === "reword" && r.message ? r.message.split("\n")[0] : r.commit.subject}</span>
                <span className="rb-auth ellipsis dim">{r.commit.author}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="col grow" style={{ minWidth: 0, padding: "8px 12px", gap: 8 }}>
          {curRow ? (
            <>
              <div className="dim selectable">
                <span style={{ color: "var(--link)" }}>{shortHash(curRow.commit.hash)}</span> {curRow.commit.author} {formatDate(curRow.commit.time)}
              </div>
              {curRow.action === "reword" && (
                <label className="field col" style={{ gap: 4 }}>
                  New commit message
                  <textarea className="input" rows={6} value={curRow.message ?? ""} onChange={(e) => editMessage(e.target.value)} style={{ userSelect: "text" }} />
                </label>
              )}
              {isBaseWithSquash && (
                <label className="field col" style={{ gap: 4 }}>
                  Combined commit message
                  <textarea className="input" rows={7} value={combined} onChange={(e) => editMessage(e.target.value)} style={{ userSelect: "text" }} />
                </label>
              )}
              {baseOfCur && <div className="dim">{ACTION_LABEL[curRow.action]}ed into: {baseOfCur.commit.subject}</div>}
              {curRow.action === "drop" && <div className="dim">This commit will be dropped.</div>}
              {curRow.action !== "reword" && !isBaseWithSquash && (
                <div className="selectable" style={{ whiteSpace: "pre-wrap", maxHeight: 110, overflow: "auto" }}>{msgOf(details.get(curRow.commit.hash), curRow.commit)}</div>
              )}
              <div className="dim">Changed files ({files.length})</div>
              <Tree
                nodes={nodes}
                stateKey="rb-files"
                emptyText="No files"
                onOpen={(n) => {
                  const ch = n.data as FileChange | undefined;
                  if (!ch) return;
                  openDiff(commitChangeChain(curRow.commit, files), Math.max(0, files.findIndex((f) => f.path === ch.path)));
                }}
              />
            </>
          ) : (
            <div className="dim">Select a commit</div>
          )}
        </div>
      </div>
      <div className="dfooter">
        <span className="left dim">{dropped ? `${dropped} commit${dropped === 1 ? "" : "s"} will be dropped` : presetSquash ? "Edit the combined message on the right" : ""}</span>
        <button className="btn primary" disabled={!changed} onClick={start}>Start Rebasing</button>
        <button className="btn" onClick={close}>Cancel</button>
      </div>
    </>
  );
}
