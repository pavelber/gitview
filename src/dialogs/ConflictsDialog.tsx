// JetBrains "Conflicts" dialog (MultipleFileMergeDialog): files merged with conflicts.
import { isKey, isMod } from "../system/keys";
import React, { useEffect, useRef, useState } from "react";
import { repo, useApp, refreshAll, getState, runTask } from "../store";
import type { StatusFile } from "../git/types";
import { showDialog, notify } from "../ui/overlays";
import { openMerge } from "../workbench";
import { actions } from "../actions/gitActions";
import { fileIcon } from "../ui/fileIcons";
import { Icon } from "../ui/Icon";

/** In a rebase git's "ours" is the upstream, so JetBrains swaps "Yours"/"Theirs". */
export const sidesReversed = () => getState().status?.operation === "rebase";

function describe(c: string, other: string): string {
  if (c === "D") return "Deleted";
  if (c === "A") return "Added";
  if (c === "U") return other === "A" ? "" : "Modified";
  return "";
}

/** [yours, theirs] description for a conflicted status entry. */
export function conflictSides(f: StatusFile): [string, string] {
  const [x, y] = [f.xy[0], f.xy[1]];
  const ours = describe(x, y);
  const theirs = describe(y, x);
  return sidesReversed() ? [theirs, ours] : [ours, theirs];
}

export const conflictedFiles = () => (getState().status?.files ?? []).filter((f) => f.kind === "conflict");

/** After resolving: notify when nothing is left and offer to continue the running operation. */
export function notifyIfAllResolved() {
  const st = getState().status;
  if (!st || conflictedFiles().length) return;
  const op = st.operation;
  notify({
    type: "success",
    title: "All conflicts resolved",
    actions: op ? [{ text: "Continue", run: () => void actions.continueOperation() }] : undefined,
  });
}

export function showConflictsDialog(): Promise<void> {
  return showDialog<void>("Conflicts", (close) => <ConflictsBody close={() => close()} />, { width: 640, height: 420 }).then(() => {});
}

function ConflictsBody({ close }: { close: () => void }) {
  const status = useApp((s) => s.status);
  const files = (status?.files ?? []).filter((f) => f.kind === "conflict").sort((a, b) => a.path.localeCompare(b.path));
  const [sel, setSel] = useState<string[]>([]);
  const [groupDir, setGroupDir] = useState(false);
  const [busy, setBusy] = useState(false);
  const anchor = useRef(-1);
  const had = useRef(files.length > 0);
  const reversed = status?.operation === "rebase";

  // initial refresh so the list is current
  useEffect(() => {
    refreshAll();
  }, []);

  // keep selection valid; auto-close when everything is resolved
  useEffect(() => {
    setSel((s) => s.filter((p) => files.some((f) => f.path === p)));
    if (files.length > 0) had.current = true;
    else if (had.current) {
      close();
      notifyIfAllResolved();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);
  useEffect(() => {
    if (!sel.length && files.length) setSel([files[0].path]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files.length]);

  const accept = async (yours: boolean) => {
    if (!sel.length) return;
    const side: "ours" | "theirs" = yours ? (reversed ? "theirs" : "ours") : reversed ? "ours" : "theirs";
    setBusy(true);
    await runTask(yours ? "Accepting yours" : "Accepting theirs", () => repo().acceptSide(sel, side));
    setBusy(false);
  };
  const merge = () => {
    if (sel.length !== 1) return;
    openMerge(sel[0]);
    close();
  };

  const click = (e: React.MouseEvent, i: number) => {
    const p = files[i].path;
    if (isMod(e)) setSel(sel.includes(p) ? sel.filter((x) => x !== p) : [...sel, p]);
    else if (e.shiftKey && anchor.current >= 0) {
      const [a, b] = anchor.current < i ? [anchor.current, i] : [i, anchor.current];
      setSel(files.slice(a, b + 1).map((f) => f.path));
    } else {
      setSel([p]);
      anchor.current = i;
    }
  };
  const onKey = (e: React.KeyboardEvent) => {
    const cur = files.findIndex((f) => f.path === sel[sel.length - 1]);
    if (e.key === "ArrowDown" && cur < files.length - 1) setSel([files[cur + 1].path]);
    else if (e.key === "ArrowUp" && cur > 0) setSel([files[cur - 1].path]);
    else if (isKey(e, "Ctrl+A")) setSel(files.map((f) => f.path));
    else if (e.key === "Enter") merge();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const name = (p: string) => (groupDir ? p.split("/").pop()! : p);
  return (
    <>
      <div className="dbody" style={{ flexDirection: "row", gap: 12, minHeight: 0 }}>
        <div className="col grow" style={{ gap: 6, minWidth: 0 }}>
          <div>The following file{files.length === 1 ? " has" : "s have"} conflicts:</div>
          <div className="conf-table">
            <div className="conf-head">
              <span className="c-name">File</span>
              <span className="c-side">Yours</span>
              <span className="c-side">Theirs</span>
            </div>
            <div className="list" tabIndex={0} onKeyDown={onKey}>
              {files.map((f, i) => {
                const [y, t] = conflictSides(f);
                return (
                  <div key={f.path} className={"trow" + (sel.includes(f.path) ? " sel" : "")} onMouseDown={(e) => click(e, i)} onDoubleClick={merge}>
                    <span className="icon"><Icon name={fileIcon(f.path)} /></span>
                    <span className="c-name ellipsis st-conflict" title={f.path}>{name(f.path)}</span>
                    {groupDir && <span className="dim ellipsis" style={{ flex: "none" }}>{f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ""}</span>}
                    <span className="c-side">{y}</span>
                    <span className="c-side">{t}</span>
                  </div>
                );
              })}
              {files.length === 0 && <div className="empty-text">No conflicts</div>}
            </div>
          </div>
          <label className="check">
            <input type="checkbox" checked={groupDir} onChange={(e) => setGroupDir(e.target.checked)} />
            Group files by directory
          </label>
        </div>
        <div className="col" style={{ gap: 8, width: 120, flex: "none", paddingTop: 24 }}>
          <button className="btn" disabled={!sel.length || busy} onClick={() => accept(true)}>Accept Yours</button>
          <button className="btn" disabled={!sel.length || busy} onClick={() => accept(false)}>Accept Theirs</button>
          <button className="btn primary" disabled={sel.length !== 1 || busy} onClick={merge}>Merge...</button>
        </div>
      </div>
      <div className="dfooter">
        <button className="btn" onClick={close}>Close</button>
      </div>
    </>
  );
}
