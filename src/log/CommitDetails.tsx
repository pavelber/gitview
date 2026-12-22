// Commit details pane: message, hash, author/committer, containing branches, parents.
import { useEffect, useState } from "react";
import { repo } from "../store";
import type { Commit, CommitDetails as Details } from "../git/types";
import { formatDate } from "../util/format";
import { copyText } from "./common";

interface Props {
  commits: Commit[];
  onGoto: (hash: string) => void;
}

export function CommitDetails({ commits, onGoto }: Props) {
  const one = commits.length === 1 ? commits[0] : null;
  const [d, setD] = useState<Details | null>(null);
  const [branches, setBranches] = useState<string[] | null>(null);
  const [all, setAll] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setD(null);
    setBranches(null);
    setAll(false);
    if (!one) return;
    let dead = false;
    repo()
      .commitDetails(one.hash)
      .then((x) => !dead && setD(x))
      .catch(() => {});
    const t = window.setTimeout(() => {
      repo()
        .branchesContaining(one.hash)
        .then((b) => !dead && setBranches(b))
        .catch(() => !dead && setBranches([]));
    }, 150);
    return () => {
      dead = true;
      window.clearTimeout(t);
    };
  }, [one?.hash]);

  if (!commits.length) return <div className="empty-text">Select commit to view details</div>;
  if (!one) return <div className="empty-text">{commits.length} commits selected</div>;

  const c = d ?? { ...one, committerEmail: "", body: one.subject };
  const sameCommitter = c.committer === c.author && c.ctime === c.time;
  const shownBranches = branches ? (all ? branches : branches.slice(0, 6)) : [];

  return (
    <div className="log-details selectable">
      <div className="log-msg">{c.body}</div>
      <div className="log-meta">
        <button
          className="link mono"
          title="Click to copy the full hash"
          onClick={() => {
            copyText(c.hash);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          }}
        >
          {c.hash.slice(0, 8)}
        </button>
        {copied && <span className="log-dim"> (copied)</span>}
        <span> {c.author}</span>
        {c.email && <span className="log-dim"> &lt;{c.email}&gt;</span>}
        <span className="log-dim"> on {formatDate(c.time)}</span>
      </div>
      {!sameCommitter && d && (
        <div className="log-meta log-dim">
          Committed by {c.committer}
          {d.committerEmail ? ` <${d.committerEmail}>` : ""} on {formatDate(c.ctime)}
        </div>
      )}
      {c.parents.length > 0 && (
        <div className="log-meta">
          <span className="log-dim">{c.parents.length > 1 ? "Parents: " : "Parent: "}</span>
          {c.parents.map((p, i) => (
            <span key={p}>
              {i > 0 && ", "}
              <button className="link mono" onClick={() => onGoto(p)}>
                {p.slice(0, 8)}
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="log-meta log-dim">
        {branches == null ? (
          "Loading branches..."
        ) : branches.length === 0 ? (
          "Not in any branch"
        ) : (
          <>
            In {branches.length} branch{branches.length === 1 ? "" : "es"}: {shownBranches.join(", ")}
            {!all && branches.length > 6 && (
              <>
                {", "}
                <button className="link" onClick={() => setAll(true)}>
                  Show All
                </button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
