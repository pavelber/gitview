// JetBrains "Create New Branch" dialog.
import { useEffect, useState } from "react";
import { showDialog } from "../ui/overlays";
import { getState, repo } from "../store";
import { Check, ERR_STYLE } from "./common";

export interface NewBranchResult {
  name: string;
  checkout: boolean;
  overwrite: boolean;
}

export function showNewBranchDialog(fromLabel: string): Promise<NewBranchResult | undefined> {
  return showDialog<NewBranchResult>("Create New Branch", (close) => <Body fromLabel={fromLabel} close={close} />, { width: 440 });
}

function Body({ fromLabel, close }: { fromLabel: string; close: (v?: NewBranchResult) => void }) {
  const [name, setName] = useState("");
  const [checkout, setCheckout] = useState(true);
  const [overwrite, setOverwrite] = useState(false);
  const [fmt, setFmt] = useState<string | null | undefined>(undefined); // undefined = checking
  const trimmed = name.trim();
  const exists = getState().branches.some((b) => b.type === "local" && b.name === trimmed);

  useEffect(() => {
    if (!trimmed) {
      setFmt(null);
      return;
    }
    setFmt(undefined);
    let dead = false;
    const t = window.setTimeout(async () => {
      const r = trimmed.startsWith("-") ? { code: 1 } : await repo().q(["check-ref-format", "--branch", trimmed], { allowFail: true });
      if (!dead) setFmt(r.code === 0 ? null : `'${trimmed}' is not a valid branch name`);
    }, 120);
    return () => {
      dead = true;
      window.clearTimeout(t);
    };
  }, [trimmed]);

  const err = !trimmed ? "" : fmt ? fmt : exists && !overwrite ? `Branch name '${trimmed}' already exists. Enable "Overwrite existing branch" to reset it.` : fmt === undefined ? "" : null;
  return (
    <>
      <div className="dbody">
        <label className="field">
          New branch name:
          <input className="input" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="dim">Create from: {fromLabel}</div>
        {err && <div style={ERR_STYLE}>{err}</div>}
        <Check checked={checkout} onChange={setCheckout}>
          Checkout branch
        </Check>
        <Check checked={overwrite} onChange={setOverwrite}>
          Overwrite existing branch
        </Check>
      </div>
      <div className="dfooter">
        <button className="btn primary" disabled={err !== null} onClick={() => close({ name: trimmed, checkout, overwrite })}>
          Create
        </button>
        <button className="btn" onClick={() => close(undefined)}>
          Cancel
        </button>
      </div>
    </>
  );
}
