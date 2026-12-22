// "Compare with <branch>" view and "Show Diff with Working Tree" (JetBrains Git branch comparison).
import { isKey, withKeys } from "../system/keys";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { repo } from "../store";
import { WORKING } from "../git/repo";
import type { Commit, FileChange } from "../git/types";
import { openCustomTab, openDiff, selectInLog } from "../workbench";
import { actions } from "../actions/gitActions";
import { Split } from "../ui/Split";
import { Icon } from "../ui/Icon";
import { Tree, type TreeNode } from "../ui/Tree";
import { buildChangesNodes, collectItems } from "../ui/ChangesTree";
import { showContextMenu } from "../ui/overlays";
import { CommitList } from "../ui/CommitList";
import { changeToRequest, commitChangeChain } from "../history/FileHistoryTab";
import { shortHash, plural } from "../util/format";

// ------------------------------------------------------------------ Compare with branch

export function showCompareBranches(branch: string, current: string): void {
  openCustomTab(`compare:${current}:${branch}`, `${current} vs ${branch}`, () => <CompareBranches key={`${current}:${branch}`} branch={branch} current={current} />, "branch");
}

function CompareBranches({ branch, current }: { branch: string; current: string }) {
  const [tab, setTab] = useState<"commits" | "files">("commits");
  const [incoming, setIncoming] = useState<Commit[] | null>(null); // in branch, not in current
  const [outgoing, setOutgoing] = useState<Commit[] | null>(null); // in current, not in branch
  const [files, setFiles] = useState<FileChange[] | null>(null);
  const [error, setError] = useState("");
  const [sel, setSel] = useState<{ side: "in" | "out"; hashes: string[] } | null>(null);
  const [commitFiles, setCommitFiles] = useState<FileChange[]>([]);

  const load = useCallback(async () => {
    setError("");
    try {
      const [a, b, f] = await Promise.all([repo().commitsBetween(current, branch), repo().commitsBetween(branch, current), repo().diffFiles(current, branch)]);
      setIncoming(a);
      setOutgoing(b);
      setFiles(f);
    } catch (e: any) {
      setError(String(e?.message || e));
      setIncoming([]);
      setOutgoing([]);
      setFiles([]);
    }
  }, [branch, current]);
  useEffect(() => {
    load();
  }, [load]);

  const selCommit = useMemo(() => {
    if (!sel || !sel.hashes.length) return null;
    const list = sel.side === "in" ? incoming : outgoing;
    return list?.find((c) => c.hash === sel.hashes[sel.hashes.length - 1]) ?? null;
  }, [sel, incoming, outgoing]);

  useEffect(() => {
    setCommitFiles([]);
    if (!selCommit) return;
    let dead = false;
    repo().commitChanges(selCommit.hash).then((c) => !dead && setCommitFiles(c)).catch(() => {});
    return () => {
      dead = true;
    };
  }, [selCommit?.hash]);

  const commitMenu = (e: React.MouseEvent, hashes: string[]) =>
    showContextMenu(e, [
      { text: "Copy Revision Number", icon: "copy", action: () => navigator.clipboard?.writeText(hashes.join("\n")).catch(() => {}) },
      { text: "Cherry-Pick", icon: "cherryPick", action: () => actions.cherryPick(hashes) },
      { text: "Show in VCS Log", icon: "toolwindows/vcs", disabled: hashes.length !== 1, action: () => selectInLog(hashes[0]) },
    ]);

  const commitList = (title: string, list: Commit[] | null, side: "in" | "out") => (
    <div className="col" style={{ height: "100%" }}>
      <div className="cmp-title">{title} {list && <span className="badge">{list.length}</span>}</div>
      <div className="grow" style={{ minHeight: 0, display: "flex" }}>
        <CommitList
          rows={list ?? []}
          selected={sel?.side === side ? sel.hashes : []}
          onSelect={(h) => setSel({ side, hashes: h })}
          onContext={commitMenu}
          onOpen={(c) => selectInLog(c.hash)}
          emptyText={list === null ? "Loading..." : "No commits"}
          hideHash
        />
      </div>
    </div>
  );

  const commitFileNodes = useMemo(() => buildChangesNodes(commitFiles, "c:", true), [commitFiles]);
  const diffNodes = useMemo(() => buildChangesNodes(files ?? [], "f:", true), [files]);

  return (
    <div className="col grow" style={{ height: "100%" }}>
      <div className="toolbar" style={{ borderBottom: "1px solid var(--border-2)" }}>
        <button className="tbtn" title="Refresh" onClick={load}><Icon name="refresh" /></button>
        <span className="tsep" />
        <button className={"cmp-tab" + (tab === "commits" ? " active" : "")} aria-pressed={tab === "commits"} onClick={() => setTab("commits")}>Commits</button>
        <button className={"cmp-tab" + (tab === "files" ? " active" : "")} aria-pressed={tab === "files"} onClick={() => setTab("files")}>
          Files {files && <span className="badge">{files.length}</span>}
        </button>
        <span className="grow" />
        <span className="dim" style={{ paddingRight: 10 }}>{error || `${current} ↔ ${branch}`}</span>
      </div>
      {tab === "commits" ? (
        <Split dir="h" initial={640} min={250} persistKey="compare.h">
          <Split dir="v" initial={260} min={60} persistKey="compare.v">
            {commitList(`Commits in ${branch} not in ${current}`, incoming, "in")}
            {commitList(`Commits in ${current} not in ${branch}`, outgoing, "out")}
          </Split>
          <div className="col" style={{ height: "100%" }}>
            <div className="cmp-title">{selCommit ? `${shortHash(selCommit.hash)} ${selCommit.subject}` : "Changed files"}</div>
            <Tree
              nodes={commitFileNodes}
              stateKey={"compare-cf"}
              emptyText={selCommit ? "No files" : "Select a commit to see its changes"}
              onOpen={(n) => {
                const ch = n.data as FileChange | undefined;
                if (!ch || !selCommit) return;
                const chain = commitChangeChain(selCommit, commitFiles);
                openDiff(chain, Math.max(0, commitFiles.findIndex((x) => x.path === ch.path)));
              }}
            />
          </div>
        </Split>
      ) : (
        <div className="col grow">
          <div className="cmp-title">{plural(files?.length ?? 0, "file")} differ between {current} and {branch}</div>
          <Tree
            nodes={diffNodes}
            stateKey="compare-files"
            emptyText={files === null ? "Loading..." : "No differences"}
            onOpen={(n) => {
              const ch = n.data as FileChange | undefined;
              if (!ch || !files) return;
              const chain = files.map((f) => changeToRequest(f, current, branch));
              openDiff(chain, Math.max(0, files.findIndex((x) => x.path === ch.path)));
            }}
            onContextMenu={(e, nodes) => {
              const items = collectItems(nodes);
              if (!items.length) return;
              showContextMenu(e, [
                { text: "Get from Branch", icon: "general/download", action: () => actions.getFromRevision(items.map((i) => i.path), branch) },
              ]);
            }}
          />
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Show Diff with Working Tree

export function showDiffWithWorkingTree(ref: string): void {
  openCustomTab(`wtdiff:${ref}`, `${ref} vs Working Tree`, () => <WorkingTreeDiff key={ref} refName={ref} />, "diff");
}

function WorkingTreeDiff({ refName }: { refName: string }) {
  const [files, setFiles] = useState<FileChange[] | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [group, setGroup] = useState(true);

  const load = useCallback(async () => {
    setError("");
    try {
      setFiles(await repo().diffFiles(refName, WORKING));
    } catch (e: any) {
      setError(String(e?.message || e));
      setFiles([]);
    }
  }, [refName]);
  useEffect(() => {
    load();
  }, [load]);

  const nodes: TreeNode<FileChange>[] = useMemo(() => buildChangesNodes(files ?? [], "", group), [files, group]);
  const chain = useMemo(() => (files ?? []).map((f) => changeToRequest(f, refName, WORKING)), [files, refName]);
  const openAt = (path: string) => openDiff(chain, Math.max(0, (files ?? []).findIndex((f) => f.path === path)));
  const selectedItems = (nodes_: TreeNode<FileChange>[]) => collectItems(nodes_);

  return (
    <div className="col grow" style={{ height: "100%" }}>
      <div className="toolbar" style={{ borderBottom: "1px solid var(--border-2)" }}>
        <button className="tbtn" title="Refresh" onClick={load}><Icon name="refresh" /></button>
        <button
          className="tbtn"
          title={withKeys("Show Diff (Ctrl+D)")}
          disabled={!selected.length}
          onClick={() => {
            const f = (files ?? []).find((x) => selected.includes(x.path));
            if (f) openAt(f.path);
          }}
        >
          <Icon name="diff" />
        </button>
        <button
          className="tbtn"
          title="Get from Branch"
          disabled={!selected.length}
          onClick={() => actions.getFromRevision(selected.filter((p) => (files ?? []).some((f) => f.path === p && f.kind !== "added")), refName)}
        >
          <Icon name="general/download" />
        </button>
        <button className={"tbtn" + (group ? " on" : "")} title="Group By Directory" onClick={() => setGroup(!group)}><Icon name="folder" /></button>
        <span className="grow" />
        <span className="legend"><i style={{ background: "var(--st-deleted)" }} />Only in {refName}</span>
        <span className="legend"><i style={{ background: "var(--st-added)" }} />Only in working tree</span>
        <span className="legend"><i style={{ background: "var(--st-modified)" }} />Differs</span>
      </div>
      <div className="cmp-title">{error || `Changes between ${refName} and Working Tree: ${plural(files?.length ?? 0, "file")}`}</div>
      <Tree
        nodes={nodes}
        stateKey={"wtdiff:" + refName}
        emptyText={files === null ? "Loading..." : "No differences"}
        onSelectionChange={(_ids, ns) => setSelected(selectedItems(ns).map((i) => i.path))}
        onOpen={(n) => {
          const ch = n.data;
          if (ch) openAt(ch.path);
        }}
        onKeyDown={(e) => {
          if (isKey(e, "Ctrl+D")) {
            const f = (files ?? []).find((x) => selected.includes(x.path));
            if (f) openAt(f.path);
            e.preventDefault();
          }
        }}
        onContextMenu={(e, ns) => {
          const items = collectItems(ns);
          if (!items.length) return;
          showContextMenu(e, [
            { text: "Show Diff", icon: "diff", shortcut: "Ctrl+D", action: () => openAt(items[0].path) },
            { text: "Get from Branch", icon: "general/download", disabled: items.every((i) => i.kind === "added"), action: () => actions.getFromRevision(items.filter((i) => i.kind !== "added").map((i) => i.path), refName) },
          ]);
        }}
      />
    </div>
  );
}
