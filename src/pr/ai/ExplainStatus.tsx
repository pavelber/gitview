// What the review guide shows before an explanation exists: start, progress, or a problem with
// exact steps to fix it (agent missing, not signed in, failed run).
import { useSyncExternalStore } from "react";
import type { PrData } from "../model";
import { AGENTS } from "./agents";
import { Elapsed, ProblemView } from "./ProblemView";
import { aiSettings, subscribeAiSettings } from "./settings";
import { cancelExplain, explain, type ExplainState } from "./store";
import { Sparkle } from "./ui";
import { openSettings } from "../../settings/SettingsDialog";

export function ExplainStatus({ d, st }: { d: PrData; st: Exclude<ExplainState, { status: "done" }> }) {
  const s = useSyncExternalStore(subscribeAiSettings, aiSettings);
  const agentLabel = s.agent === "auto" ? "the coding agent found on this computer" : s.agent === "custom" ? "the custom command" : AGENTS[s.agent].name;
  return (
    <div className="sys-page">
      <div className="sys-card" style={{ width: 640 }}>
        {st.status === "idle" && (
          <>
            <h2 className="row" style={{ gap: 8 }}>
              <Sparkle size={18} /> Explain #{d.pr.number}
            </h2>
            <p>
              A guided explanation of this pull request: a map of what it does, a route through the code by intent, and notes above the changed lines — at three levels of detail. Written in <b>{s.language}</b> by {agentLabel}, without
              tools and without access to your files.
            </p>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn primary" onClick={() => explain(d)}>
                Explain
              </button>
              <button className="btn" onClick={() => openSettings("ai")}>
                Settings…
              </button>
            </div>
          </>
        )}
        {st.status === "running" && (
          <>
            <h2 className="row" style={{ gap: 8 }}>
              <span className="ai-spinner" /> Explaining #{d.pr.number}…
            </h2>
            <p>
              {st.agent} is reading the pull request. This usually takes one to three minutes. <Elapsed since={st.startedAt} />
            </p>
            <button className="btn" onClick={() => cancelExplain(d)}>
              Stop
            </button>
          </>
        )}
        {st.status === "error" && (
          <>
            <ProblemView p={st} />
            <div className="row" style={{ gap: 8, marginTop: 10 }}>
              <button className="btn primary" onClick={() => explain(d)}>
                Try Again
              </button>
              <button className="btn" onClick={() => openSettings("ai")}>
                Settings…
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
