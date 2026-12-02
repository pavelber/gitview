// Commit tool window (left side, Alt+0): "Commit" tab and, when stashes exist, a "Stash" tab.
import { useState } from "react";
import { useApp } from "../store";
import { CommitTab } from "./CommitTab";
import { StashTab } from "./StashTab";

export function CommitToolWindow() {
  const stashCount = useApp((s) => s.stashes.length);
  const [tab, setTab] = useState<"commit" | "stash">("commit");
  const active = tab === "stash" && stashCount > 0 ? "stash" : "commit";
  return (
    <div className="toolwindow">
      <div className="tw-header">
        <span className={"tw-tab" + (active === "commit" ? " active" : "")} onClick={() => setTab("commit")}>
          Commit
        </span>
        {stashCount > 0 && (
          <span className={"tw-tab" + (active === "stash" ? " active" : "")} onClick={() => setTab("stash")}>
            Stash
          </span>
        )}
      </div>
      <div className="tw-body">{active === "commit" ? <CommitTab /> : <StashTab />}</div>
    </div>
  );
}
