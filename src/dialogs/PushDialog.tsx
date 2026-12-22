// JetBrains "Push Commits" dialog: branches on the left, outgoing commits and their files on the right.
import { useEffect, useMemo, useState } from "react";
import { DialogFooter } from "../ui/DialogFooter";
import { option } from "../ui/a11y";
import { useSimpleListNav } from "../ui/listNav";
import { showDialog, showMenu } from "../ui/overlays";
import { getState, repo } from "../store";
import { splitRemoteRef } from "../git/refs";
import type { Commit, FileChange } from "../git/types";
import { Tree } from "../ui/Tree";
import { buildChangesNodes } from "../ui/ChangesTree";
import { Icon } from "../ui/Icon";
import { formatDate, shortHash } from "../util/format";
import { Check } from "./common";

export interface PushEntry {
  /** what is pushed: branch name or a commit hash (push up to here) */
  source: string;
  branch: string;
  remote: string;
  target: string;
  isNew: boolean;
  count: number;
  setUpstream: boolean;
}
export interface PushPlan {
  entries: PushEntry[];
  tags: boolean;
  force: boolean;
}

interface Row {
  branch: string;
  source: string;
  text: string; // "remote/target"
  hasUpstream: boolean;
  checked: boolean; // only checked branches are pushed
}

/** "remote/branch"; a name without a remote goes to the first one. */
function splitTarget(text: string, remotes: string[]): { remote: string; target: string } {
  const { remote, branch } = splitRemoteRef(text.trim(), remotes);
  return { remote: remote || (remotes[0] ?? "origin"), target: branch };
}

export function showPushDialog(opts: { upTo?: string; branch?: string }): Promise<PushPlan | undefined> {
  return showDialog<PushPlan>("Push Commits", (close) => <Body opts={opts} close={close} />, { width: 940, height: 580 });
}

function Body({ opts, close }: { opts: { upTo?: string; branch?: string }; close: (v?: PushPlan) => void }) {
  const st = getState();
  const remoteNames = st.remotes.map((r) => r.name);
  const rows0 = useMemo<Row[]>(() => {
    const cur = st.status?.branch ?? null;
    const names: string[] = [];
    if (opts.branch) names.push(opts.branch);
    else {
      if (cur) names.push(cur);
      for (const b of st.branches) if (b.type === "local" && !b.current && b.upstream && b.ahead > 0) names.push(b.name);
    }
    return names.map((n) => {
      const b = st.branches.find((x) => x.type === "local" && x.name === n);
      const up = b?.upstream ?? null;
      const defaultRemote = remoteNames.includes("origin") ? "origin" : remoteNames[0] ?? "origin";
      return {
        branch: n,
        source: opts.upTo && n === cur ? opts.upTo : n,
        text: up ? up : `${defaultRemote}/${n}`,
        hasUpstream: !!up,
        checked: n === (opts.branch ?? cur),
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [rows, setRows] = useState<Row[]>(rows0);
  const [sel, setSel] = useState(0);
  const [tags, setTags] = useState(false);
  const [commits, setCommits] = useState<Record<string, Commit[] | null>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [commitSel, setCommitSel] = useState<string | null>(null);
  const [files, setFiles] = useState<FileChange[]>([]);

  const parsed = rows.map((r) => ({ ...r, ...splitTarget(r.text, remoteNames) }));
  const sig = parsed.map((p) => `${p.source}|${p.remote}|${p.target}`).join("\n");

  useEffect(() => {
    let dead = false;
    const t = window.setTimeout(async () => {
      for (const p of parsed) {
        if (!p.target) continue;
        let error = "";
        const list = await repo()
          .outgoing(p.source, p.remote, p.target)
          .catch((e) => {
            error = String(e?.message || e);
            return [] as Commit[];
          });
        if (dead) return;
        setErrors((x) => ({ ...x, [p.branch]: error }));
        setCommits((c) => ({ ...c, [p.branch]: list }));
      }
    }, 150);
    return () => {
      dead = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const cur = parsed[sel];
  const curCommits = cur ? commits[cur.branch] ?? null : null;
  useEffect(() => {
    setCommitSel(curCommits?.[0]?.hash ?? null);
  }, [cur?.branch, curCommits]);
  useEffect(() => {
    let dead = false;
    setFiles([]);
    if (commitSel)
      repo()
        .commitChanges(commitSel)
        .then((f) => {
          if (!dead) setFiles(f);
        })
        .catch(() => {});
    return () => {
      dead = true;
    };
  }, [commitSel]);

  const nav = useSimpleListNav((curCommits ?? []).map((c) => c.hash), commitSel ? [commitSel] : [], ([h]) => setCommitSel(h), true);

  const isNewRemote = (p: { remote: string; target: string }) => !st.branches.some((b) => b.type === "remote" && b.name === `${p.remote}/${p.target}`);
  const entries: PushEntry[] = parsed
    .filter((p) => p.checked && p.target && (commits[p.branch]?.length ?? 0) > 0)
    .map((p) => ({
      source: p.source,
      branch: p.branch,
      remote: p.remote,
      target: p.target,
      isNew: isNewRemote(p),
      count: commits[p.branch]!.length,
      setUpstream: !p.hasUpstream,
    }));
  const canPush = entries.length > 0 && remoteNames.length > 0;

  const submit = (force: boolean) => close({ entries, tags, force });
  const nodes = useMemo(() => buildChangesNodes(files.map((f) => ({ path: f.path, orig: f.orig, kind: f.kind }))), [files]);

  return (
    <>
      <div className="dbody" style={{ flexDirection: "row", gap: 0, padding: 0, minHeight: 0 }}>
        <div className="col" style={{ width: 300, flex: "none", borderRight: "1px solid var(--border-2)", minHeight: 0 }}>
          <div className="list" style={{ flex: 1 }}>
            {rows.map((r, i) => {
              const p = parsed[i];
              const n = commits[r.branch]?.length;
              return (
                <div key={r.branch} className={"trow" + (i === sel ? " sel" : "")} style={{ height: 30, paddingLeft: 8, gap: 6 }} onMouseDown={() => setSel(i)}>
                  <input
                    type="checkbox"
                    title="Push this branch"
                    checked={r.checked}
                    onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, checked: e.target.checked } : x)))}
                  />
                  <Icon name="branch" />
                  <b style={{ fontWeight: 500 }}>{r.branch}</b>
                  <span className="dim">→</span>
                  <input
                    className="input"
                    aria-label={`Remote branch for ${r.branch}`}
                    style={{ height: 22, flex: 1, minWidth: 0 }}
                    value={r.text}
                    onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                    onFocus={() => setSel(i)}
                  />
                  {p.target && isNewRemote(p) && (
                    <span className="badge" style={{ background: "var(--accent)", color: "#fff" }}>
                      New
                    </span>
                  )}
                  {n != null && <span className="badge">{n}</span>}
                </div>
              );
            })}
            {rows.length === 0 && <div className="empty-text">Nothing to push</div>}
          </div>
        </div>
        <div className="col grow" style={{ minHeight: 0 }}>
          <div className="dim" style={{ padding: "4px 10px" }}>
            {cur ? `${curCommits?.length ?? "…"} commit${curCommits?.length === 1 ? "" : "s"} to push: ${cur.branch} → ${cur.remote}:${cur.target}` : ""}
          </div>
          <div className="list" style={{ flex: 1, borderTop: "1px solid var(--border-2)" }} tabIndex={0} role="listbox" aria-label="Commits to push" onKeyDown={nav.key}>
            {(curCommits ?? []).map((c, i) => (
              <div key={c.hash} className={"trow" + (commitSel === c.hash ? " sel" : "")} style={{ height: 24, paddingLeft: 10, gap: 8 }} {...option(commitSel === c.hash)} onMouseDown={(e) => nav.mouseDown(e, i)}>
                <span className="mono dim">{shortHash(c.hash)}</span>
                <span className="label" style={{ flex: 1 }}>
                  {c.subject}
                </span>
                <span className="dim">{c.author}</span>
                <span className="dim" style={{ paddingRight: 8 }}>
                  {formatDate(c.time, true)}
                </span>
              </div>
            ))}
            {curCommits && curCommits.length === 0 && <div className="empty-text">{(cur && errors[cur.branch]) || "No commits to push"}</div>}
          </div>
          <div className="col" style={{ flex: 1, borderTop: "1px solid var(--border-2)", minHeight: 0 }}>
            <Tree nodes={nodes} emptyText={commitSel ? "" : "Select a commit to see changed files"} />
          </div>
        </div>
      </div>
      <DialogFooter
        onCancel={() => close(undefined)}
        left={
          <Check checked={tags} onChange={setTags}>
            Push tags
          </Check>
        }
      >
        <span className="btn-group">
          <button className="btn primary" disabled={!canPush} onClick={() => submit(false)}>
            Push
          </button>
          <button
            className="btn primary drop"
            disabled={!canPush}
            title="More push options"
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              showMenu(r.left, r.top - 64, [
                { text: "Push", action: () => submit(false) },
                { text: "Force Push", action: () => submit(true) },
              ]);
            }}
          >
            ▾
          </button>
        </span>
      </DialogFooter>
    </>
  );
}
