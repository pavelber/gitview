// What every agent run shows: the time it has been running, or its problem with the steps that fix it.
import { useEffect, useState } from "react";
import type { Problem } from "./run";
import { Steps } from "./Steps";

export function Elapsed({ since }: { since: number }) {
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

export function ProblemView({ p }: { p: Problem }) {
  return (
    <>
      <h2>{p.title}</h2>
      <p>{p.message}</p>
      {p.agents && (
        <table className="ai-agents">
          <tbody>
            {p.agents.map((a) => (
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
      {(p.fix.length > 0 || p.agents) && <h3>How to fix</h3>}
      {p.agents ? (
        <>
          <p style={{ margin: "0 0 6px" }}>Install and sign in to one of them, for example Claude Code:</p>
          <Steps steps={(p.agents.find((a) => a.found)?.fix.length ? p.agents.find((a) => a.found)!.fix : p.agents[0].fix)} />
          <p className="dim" style={{ fontSize: "var(--fs-md)" }}>
            Already installed somewhere else? Set its path in Settings › Tools › AI Explanations.
          </p>
        </>
      ) : (
        <Steps steps={p.fix} />
      )}
      {p.output && (
        <details>
          <summary className="dim">Output</summary>
          <pre className="sys-pre">{p.output}</pre>
        </details>
      )}
    </>
  );
}
