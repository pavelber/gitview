// Opening projects, JetBrains-style: one window per project.
// - project already open in some window -> that window is focused
// - nothing open in this window          -> open here
// - otherwise ask "This Window / New Window" (with "Remember, don't ask again")
import { useState } from "react";
import { DialogFooter } from "../ui/DialogFooter";
import { Icon } from "../ui/Icon";
import { Check } from "../dialogs/common";
import { backend } from "../backend";
import { getState, openRepository } from "../store";
import { showDialog, notify } from "../ui/overlays";
import { saveAll } from "../editor/FileEditor";

type Mode = "ask" | "this" | "new";
const MODE_KEY = "gv.openProjectMode";

export function getOpenProjectMode(): Mode {
  return (localStorage.getItem(MODE_KEY) as Mode) || "ask";
}
export function setOpenProjectMode(m: Mode) {
  localStorage.setItem(MODE_KEY, m);
}

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/$/, "").toLowerCase();

export async function openProject(path: string, opts: { forceNewWindow?: boolean } = {}): Promise<void> {
  const cur = getState().repo;
  if (cur && norm(cur.root) === norm(path)) return;
  try {
    // Already open in another window -> just bring that window to the front.
    if (await backend.focusProjectWindow(path)) return;
    if (!cur && !opts.forceNewWindow) {
      await openRepository(path);
      return;
    }
    let mode: Mode = opts.forceNewWindow ? "new" : getOpenProjectMode();
    if (mode === "ask") {
      const choice = await askWindow(path);
      if (!choice) return;
      mode = choice;
    }
    if (mode === "new") {
      await backend.openProjectWindow(path);
    } else {
      // Replace the project in this window: reload with a clean state.
      await saveAll();
      location.search = "?repo=" + encodeURIComponent(path);
    }
  } catch (e: any) {
    notify({ type: "error", title: "Cannot open project", message: String(e?.message || e) });
  }
}

function askWindow(path: string): Promise<"this" | "new" | undefined> {
  return showDialog<"this" | "new">("Open Project", (close) => <AskBody path={path} close={close} />, { width: 500 });
}

function AskBody({ path, close }: { path: string; close: (v?: "this" | "new") => void }) {
  const [remember, setRemember] = useState(false);
  const pick = (m: "this" | "new") => {
    if (remember) setOpenProjectMode(m);
    close(m);
  };
  return (
    <>
      <div className="dbody">
        <div className="row" style={{ gap: 12, alignItems: "flex-start" }}>
          <Icon name="general/questionDialog" size={32} />
          <div className="msg">
            Open the project in a new window or replace the project in the current window?
            <div className="dim" style={{ marginTop: 6, wordBreak: "break-all" }}>{path}</div>
          </div>
        </div>
      </div>
      <DialogFooter
        ok="New Window"
        onOk={() => pick("new")}
        onCancel={() => close(undefined)}
        left={
          <Check checked={remember} onChange={setRemember}>
            Remember, don't ask again
          </Check>
        }
      >
        <button className="btn" onClick={() => pick("this")}>
          This Window
        </button>
      </DialogFooter>
    </>
  );
}
