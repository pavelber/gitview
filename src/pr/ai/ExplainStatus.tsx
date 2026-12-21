// What the review guide shows before an explanation exists: start, progress, or a problem with
// exact steps to fix it (agent missing, not signed in, failed run).
import React, { useEffect, useState, useSyncExternalStore } from "react";
import { backend } from "../../backend";
import type { PrData } from "../model";
import type { Step } from "./agents";
import { aiSettings, subscribeAiSettings } from "./settings";
import { cancelExplain, explain, type ExplainState } from "./store";
import { Sparkle } from "./ui";
import { openSettings } from "../../settings/SettingsDialog";

export function CmdLine({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="sys-cmd">
      <code>{text}</code>
      <button
        className="btn"
        onClick={() => {
          navigator.clipboard?.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export function Steps({ steps }: { steps: Step[] }) {
  if (!steps.length) return null;
  return (
    <ol>
      {steps.map((s, i) => (
        <li key={i}>
          {s.text}{" "}
          {s.url && (
            <span className="link" onClick={() => backend.openUrl(s.url!)}>
              {s.url}
            </span>
          )}
          {s.cmd && <CmdLine text={s.cmd} />}
        </li>
      ))}
    </ol>
  );
}

function Elapsed({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.floor((Date.now() - since) / 1000);
  return (
    <span>
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
    </span>
  );
}

export function ExplainStatus({ d, st }: { d: PrData; st: Exclude<ExplainState, { status: "done" }> }) {
  const s = useSyncExternalStore(subscribeAiSettings, aiSettings);
  const agentLabel = s.agent === "auto" ? "the coding agent found on this computer" : { claude: "Claude Code", codex: "Codex CLI", grok: "Grok Build", custom: "the custom command" }[s.agent];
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
            <h2>{st.title}</h2>
            <p>{st.message}</p>
            {st.agents && (
              <table className="ai-agents">
                <tbody>
                  {st.agents.map((a) => (
                    <tr key={a.agent}>
                      <td>
                        <b>{a.name}</b>
                      </td>
                      <td>
                        {a.problem}
                        {a.found && <div className="dim ellipsis" title={a.found.path}>{a.found.path}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {(st.fix.length > 0 || st.agents) && <h3>How to fix</h3>}
            {st.agents ? (
              <>
                <p style={{ margin: "0 0 6px" }}>Install and sign in to one of them, for example Claude Code:</p>
                <Steps steps={(st.agents.find((a) => a.found)?.fix.length ? st.agents.find((a) => a.found)!.fix : st.agents[0].fix)} />
                <p className="dim" style={{ fontSize: 12 }}>
                  Already installed somewhere else? Set its path in Settings › Tools › AI Explanations.
                </p>
              </>
            ) : (
              <Steps steps={st.fix} />
            )}
            {st.output && (
              <details>
                <summary className="dim">Output</summary>
                <pre className="sys-pre">{st.output}</pre>
              </details>
            )}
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
