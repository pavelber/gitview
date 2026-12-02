// JetBrains "Stash Changes" and "Unstash Changes" dialogs.
import { useState } from "react";
import { showDialog, confirmDialog, notify } from "../ui/overlays";
import { repo, useApp, refreshAll, runTask } from "../store";
import { openDiff } from "../workbench";
import { stashDiffRequests } from "../commit/diffs";
import { formatLogDate } from "../util/format";
import { Check, ERR_STYLE } from "./common";

// ------------------------------------------------------------------ stash

export interface StashOptions {
  message: string;
  keepIndex: boolean;
  includeUntracked: boolean;
}

export function showStashDialog(): Promise<StashOptions | undefined> {
  return showDialog<StashOptions>("Stash Changes", (close) => <StashBody close={close} />, { width: 460 });
}

function StashBody({ close }: { close: (v?: StashOptions) => void }) {
  const [message, setMessage] = useState("");
  const [keepIndex, setKeepIndex] = useState(false);
  const [includeUntracked, setIncludeUntracked] = useState(false);
  return (
    <>
      <div className="dbody">
        <label className="field">
          Message:
          <input className="input" autoFocus value={message} onChange={(e) => setMessage(e.target.value)} />
        </label>
        <Check checked={keepIndex} onChange={setKeepIndex}>
          Keep index
        </Check>
        <Check checked={includeUntracked} onChange={setIncludeUntracked}>
          Include untracked
        </Check>
      </div>
      <div className="dfooter">
        <button className="btn primary" onClick={() => close({ message: message.trim(), keepIndex, includeUntracked })}>
          Stash Changes
        </button>
        <button className="btn" onClick={() => close(undefined)}>
          Cancel
        </button>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ unstash

export interface UnstashOptions {
  ref: string;
  pop: boolean;
  reinstateIndex: boolean;
  branch: string | null;
}

export function showUnstashDialog(): Promise<UnstashOptions | undefined> {
  return showDialog<UnstashOptions>("Unstash Changes", (close) => <UnstashBody close={close} />, { width: 620, height: 460 });
}

function UnstashBody({ close }: { close: (v?: UnstashOptions) => void }) {
  const stashes = useApp((s) => s.stashes);
  const [selRef, setSelRef] = useState<string>(stashes[0]?.ref ?? "");
  const [pop, setPop] = useState(false);
  const [reinstate, setReinstate] = useState(false);
  const [asBranch, setAsBranch] = useState(false);
  const [branch, setBranch] = useState("");
  const sel = stashes.find((s) => s.ref === selRef) ?? stashes[0];
  const branchTaken = useApp((s) => s.branches.some((b) => b.type === "local" && b.name === branch.trim()));
  const branchErr = asBranch && (!branch.trim() ? "" : branchTaken ? `Branch '${branch.trim()}' already exists` : null);

  const view = async () => {
    if (!sel) return;
    const files = await repo().stashChanges(sel.ref);
    if (!files.length) return notify({ type: "info", title: "Stash is empty" });
    openDiff(await stashDiffRequests(sel, files), 0);
  };
  const drop = async () => {
    if (!sel) return;
    if (!(await confirmDialog("Drop Stash", `Do you want to drop stash ${sel.ref}: ${sel.message}?\nThis cannot be undone.`, "Drop"))) return;
    await runTask("Dropping stash", () => repo().stashDrop(sel.ref));
    setSelRef("");
  };
  const clear = async () => {
    if (!(await confirmDialog("Clear Stashes", "Do you want to delete all stashes?\nThis cannot be undone.", "Clear"))) return;
    await runTask("Clearing stashes", () => repo().stashClear());
    await refreshAll();
  };

  return (
    <>
      <div className="dbody" style={{ minHeight: 0 }}>
        <div className="list" style={{ flex: 1, minHeight: 120, border: "1px solid var(--border-2)", borderRadius: 4 }} tabIndex={0}>
          {stashes.map((s) => (
            <div
              key={s.ref}
              className={"trow" + (sel?.ref === s.ref ? " sel" : "")}
              style={{ height: 26, paddingLeft: 8, gap: 8 }}
              onMouseDown={() => setSelRef(s.ref)}
              onDoubleClick={() => close({ ref: s.ref, pop, reinstateIndex: reinstate, branch: asBranch ? branch.trim() : null })}
            >
              <span className="mono dim">{s.ref}</span>
              <span className="label" style={{ flex: 1 }}>
                {s.message}
              </span>
              <span className="dim">{s.branch}</span>
              <span className="dim" style={{ paddingRight: 8 }}>
                {formatLogDate(s.time)}
              </span>
            </div>
          ))}
          {stashes.length === 0 && <div className="empty-text">No stashes found</div>}
        </div>
        <div className="frow" style={{ gap: 16 }}>
          <Check checked={pop} onChange={setPop} disabled={asBranch}>
            Pop stash
          </Check>
          <Check checked={reinstate} onChange={setReinstate} disabled={asBranch}>
            Reinstate index
          </Check>
        </div>
        <div className="frow">
          <Check checked={asBranch} onChange={setAsBranch}>
            As new branch:
          </Check>
          <input className="input" style={{ flex: 1 }} disabled={!asBranch} value={branch} onChange={(e) => setBranch(e.target.value)} />
        </div>
        {branchErr && <div style={ERR_STYLE}>{branchErr}</div>}
      </div>
      <div className="dfooter">
        <div className="left">
          <button className="btn" disabled={!sel} onClick={view}>
            View
          </button>
          <button className="btn" disabled={!sel} onClick={drop}>
            Drop
          </button>
          <button className="btn" disabled={stashes.length === 0} onClick={clear}>
            Clear
          </button>
        </div>
        <button
          className="btn primary"
          disabled={!sel || (asBranch && branchErr !== null)}
          onClick={() => close({ ref: sel!.ref, pop, reinstateIndex: reinstate, branch: asBranch ? branch.trim() : null })}
        >
          Unstash
        </button>
        <button className="btn" onClick={() => close(undefined)}>
          Cancel
        </button>
      </div>
    </>
  );
}
