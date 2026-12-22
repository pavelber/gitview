// Git tool window > Console tab: every git command executed, with output (like JetBrains).
import { useEffect, useRef, useSyncExternalStore } from "react";
import { gitConsole } from "./exec";

let version = 0;
gitConsole.subscribe(() => version++);

export function ConsoleTab() {
  useSyncExternalStore(gitConsole.subscribe, () => version);
  const ref = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  useEffect(() => {
    if (atBottom.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  });
  return (
    <div className="col grow">
      <div className="toolbar" style={{ borderBottom: "1px solid var(--border-2)" }}>
        <button className="tbtn" title="Clear All" onClick={() => gitConsole.clear()}>
          Clear
        </button>
      </div>
      <div
        ref={ref}
        className="grow mono selectable"
        style={{ overflow: "auto", padding: "6px 10px", fontSize: "var(--fs-md)", lineHeight: 1.5, background: "var(--bg)" }}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 20;
        }}
      >
        {gitConsole.entries.map((e) => (
          <div key={e.id} style={{ marginBottom: 2 }}>
            <span className="dim">{new Date(e.time).toLocaleTimeString()}: </span>
            <span style={{ color: e.code === 0 ? "var(--text)" : "var(--error)" }}>{e.cmd}</span>
            {e.output.trim() && <pre style={{ margin: "0 0 0 16px", color: e.code === 0 ? "var(--text-2)" : "var(--error)", whiteSpace: "pre-wrap" }}>{e.output.trim()}</pre>}
          </div>
        ))}
      </div>
    </div>
  );
}
