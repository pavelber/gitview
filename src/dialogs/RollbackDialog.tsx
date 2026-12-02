// JetBrains "Rollback Changes" dialog: tree of changed files with checkboxes.
import { useMemo, useState } from "react";
import { showDialog } from "../ui/overlays";
import { Tree } from "../ui/Tree";
import { buildChangesNodes, collectItems } from "../ui/ChangesTree";
import type { StatusFile } from "../git/types";
import { Check } from "./common";

export interface RollbackResult {
  files: StatusFile[];
  deleteAdded: boolean;
}

export function showRollbackDialog(files: StatusFile[], preselected: Set<string>): Promise<RollbackResult | undefined> {
  return showDialog<RollbackResult>("Rollback Changes", (close) => <Body files={files} pre={preselected} close={close} />, { width: 560, height: 480 });
}

function Body({ files, pre, close }: { files: StatusFile[]; pre: Set<string>; close: (v?: RollbackResult) => void }) {
  const nodes = useMemo(() => buildChangesNodes(files), [files]);
  const [checked, setChecked] = useState<Set<string>>(pre);
  const [deleteAdded, setDeleteAdded] = useState(false);
  const chosen = collectItems(nodes).filter((f) => checked.has(f.path));
  const hasAdded = chosen.some((f) => f.kind === "added" || f.kind === "added-deleted");
  return (
    <>
      <div className="dbody" style={{ minHeight: 0 }}>
        <div className="dim">Select the changes you want to revert to their last committed state:</div>
        <div className="col" style={{ flex: 1, minHeight: 200, border: "1px solid var(--border-2)", borderRadius: 4 }}>
          <Tree nodes={nodes} checked={checked} onCheckedChange={setChecked} stateKey="rollback-dialog" autoFocus />
        </div>
        <Check checked={deleteAdded} onChange={setDeleteAdded} disabled={!hasAdded}>
          Delete local copies of added files
        </Check>
        <div className="dim">
          {chosen.length} of {files.length} file{files.length === 1 ? "" : "s"} selected
        </div>
      </div>
      <div className="dfooter">
        <button className="btn primary" disabled={chosen.length === 0} onClick={() => close({ files: chosen, deleteAdded })}>
          Rollback
        </button>
        <button className="btn" onClick={() => close(undefined)}>
          Cancel
        </button>
      </div>
    </>
  );
}
