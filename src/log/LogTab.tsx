// Git tool window > Log tab: Branches pane | commit table with graph | changed files + details.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Split } from "../ui/Split";
import { inputDialog, notify, showContextMenu } from "../ui/overlays";
import { getState, refreshAll, repo, useApp } from "../store";
import { actions } from "../actions/gitActions";
import { layoutGraph } from "../git/graph";
import type { Branch, Commit } from "../git/types";
import { on } from "../workbench";
import { BranchesPane } from "./BranchesPane";
import { ChangedFiles } from "./ChangedFiles";
import { CommitDetails } from "./CommitDetails";
import { CommitTable, type TableApi } from "./CommitTable";
import { LogToolbar } from "./LogToolbar";
import { commitMenu } from "./commitMenu";
import { EMPTY_FILTER, LANE_W, copyText, isFlatFilter, toLogFilter, useLogSettings, type UiFilter } from "./common";
import { useCommitLog } from "./useCommitLog";

export function LogTab() {
  const hasRepo = useApp((s) => !!s.repo);
  const refsVersion = useApp((s) => s.refsVersion);
  const user = useApp((s) => s.user);
  const headOid = useApp((s) => s.status?.oid ?? null);
  const [settings, update] = useLogSettings();
  const [filter, setFilter] = useState<UiFilter>(EMPTY_FILTER);
  const [manual, setManual] = useState(0);
  const [selection, setSelection] = useState<string[]>([]);
  const [headSet, setHeadSet] = useState<Set<string> | null>(null);
  const [headPushed, setHeadPushed] = useState(false);
  const [goto, setGoto] = useState<{ hash: string; reset: boolean } | null>(null);
  const tableApi = useRef<TableApi | null>(null);
  const cursorRef = useRef<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const logFilter = useMemo(() => toLogFilter(filter), [filter]);
  const log = useCommitLog(logFilter, refsVersion + manual * 1_000_000, hasRepo);
  const { commits } = log;
  const filterKey = JSON.stringify(logFilter);

  const hashIndex = useMemo(() => {
    const m = new Map<string, number>();
    commits.forEach((c, i) => m.set(c.hash, i));
    return m;
  }, [commits]);

  const flat = isFlatFilter(filter);
  const graph = useMemo(() => (flat || !commits.length ? null : layoutGraph(commits)), [commits, flat]);
  const graphWidth = useMemo(() => {
    if (!graph) return 0;
    let w = 1;
    for (const r of graph) if (r.width > w) w = r.width;
    return Math.min(w, 20) * LANE_W + 6;
  }, [graph]);

  // HEAD ancestry (for dimming / enabling history-rewriting actions)
  useEffect(() => {
    if (!hasRepo) return;
    let dead = false;
    repo()
      .headSet()
      .then((s) => !dead && setHeadSet(s))
      .catch(() => {});
    return () => {
      dead = true;
    };
  }, [hasRepo, refsVersion]);
  useEffect(() => {
    if (!hasRepo || !headOid) {
      setHeadPushed(false);
      return;
    }
    let dead = false;
    repo()
      .isPushed(headOid)
      .then((p) => !dead && setHeadPushed(p))
      .catch(() => {});
    return () => {
      dead = true;
    };
  }, [hasRepo, headOid, refsVersion]);

  const selected: Commit[] = useMemo(() => {
    const out: Commit[] = [];
    for (const h of selection) {
      const i = hashIndex.get(h);
      if (i != null) out.push(commits[i]);
    }
    return out.sort((a, b) => hashIndex.get(a.hash)! - hashIndex.get(b.hash)!);
  }, [selection, hashIndex, commits]);

  const select = useCallback((hashes: string[], cursor: string) => {
    cursorRef.current = cursor;
    setSelection(hashes);
  }, []);

  // ---- navigation (goto commit; loads further pages, resets filters if needed)
  useEffect(() => {
    if (!goto || !hasRepo) return;
    const i = hashIndex.get(goto.hash);
    if (i != null) {
      select([goto.hash], goto.hash);
      requestAnimationFrame(() => tableApi.current?.scrollToIndex(i, true));
      setGoto(null);
      return;
    }
    if (log.loading || log.loadedKey !== filterKey) return;
    if (log.hasMore) {
      void log.loadMore();
      return;
    }
    if (!goto.reset && (isFlatFilter(filter) || filter.branches.length)) {
      setFilter(EMPTY_FILTER);
      setGoto({ hash: goto.hash, reset: true });
      return;
    }
    notify({ type: "warning", title: "Commit not found in the log", message: goto.hash.slice(0, 12) });
    setGoto(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goto, hashIndex, log.loading, log.hasMore, log.loadedKey, filterKey]);

  useEffect(() => on("log:select", ({ hash }: { hash: string }) => setGoto({ hash, reset: false })), []);

  const goParent = () => {
    const c = selected[0];
    if (c?.parents[0]) setGoto({ hash: c.parents[0], reset: false });
  };
  const goChild = () => {
    const cur = cursorRef.current;
    const i = cur != null ? hashIndex.get(cur) : undefined;
    if (i == null) return;
    for (let j = i - 1; j >= 0; j--) {
      if (commits[j].parents.includes(cur!)) {
        select([commits[j].hash], commits[j].hash);
        tableApi.current?.scrollToIndex(j);
        return;
      }
    }
  };

  const goToRef = async () => {
    const text = await inputDialog("Go To Hash/Branch/Tag", "Enter hash or branch/tag name:", "", { okText: "Go To" });
    if (!text) return;
    const hash = await repo().revParse(text.trim());
    if (!hash) {
      notify({ type: "warning", title: "Commit or reference not found", message: text });
      return;
    }
    setGoto({ hash, reset: false });
  };

  const refresh = () => {
    setManual((m) => m + 1);
    void refreshAll();
  };

  const cherry = () => {
    if (selected.length) void actions.cherryPick(selected.map((c) => c.hash).reverse());
  };

  const navigateToBranch = (b: Branch) => setGoto({ hash: b.hash, reset: false });

  const onContext = (e: React.MouseEvent, hashes: string[]) => {
    const cs = hashes.map((h) => commits[hashIndex.get(h) ?? -1]).filter(Boolean).sort((a, b) => hashIndex.get(a.hash)! - hashIndex.get(b.hash)!);
    if (!cs.length) return;
    showContextMenu(
      e,
      commitMenu({ commits: cs, headSet: headSet ?? new Set(), headHash: headOid, headPushed, goParent, goChild }),
    );
  };

  // ---- shortcuts on the whole tab
  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const inInput = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === "f5") {
      refresh();
    } else if (e.ctrlKey && k === "l") {
      searchRef.current?.focus();
      searchRef.current?.select();
    } else if ((e.ctrlKey && k === "f") || (e.altKey && e.key === "F3")) {
      if (inInput && t.closest(".log-branches")) return;
      void goToRef();
    } else if (inInput) {
      return;
    } else if (e.ctrlKey && e.altKey && e.shiftKey && k === "c" && selected.length) {
      copyText(selected.map((c) => c.hash).join("\n"));
    } else if (e.ctrlKey && !e.shiftKey && !e.altKey && k === "c" && selected.length && t.closest(".log-table")) {
      copyText(selected.map((c) => c.hash).join("\n"));
    } else if (e.ctrlKey && e.altKey && k === "n" && selected.length === 1 && t.closest(".log-table")) {
      void actions.newBranchDialog(selected[0].hash);
    } else if (e.key === "F2" && selected.length === 1 && t.closest(".log-table")) {
      if (headSet?.has(selected[0].hash)) void actions.editCommitMessage(selected[0].hash);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  if (!hasRepo) return <div className="empty-text">No repository open</div>;

  const center = (
    <div className="log-center">
      <LogToolbar
        filter={filter}
        setFilter={setFilter}
        settings={settings}
        update={update}
        onRefresh={refresh}
        cherryEnabled={selected.length > 0 && !selected.every((c) => headSet?.has(c.hash))}
        onCherry={cherry}
        onGoTo={goToRef}
        searchRef={searchRef}
      />
      <CommitTable
        commits={commits}
        hashIndex={hashIndex}
        graph={graph}
        graphWidth={graphWidth}
        selection={selection}
        onSelect={select}
        settings={settings}
        user={user}
        headSet={headSet}
        hasMore={log.hasMore}
        loading={log.loading}
        error={log.error}
        loadMore={log.loadMore}
        onContext={onContext}
        onGoParent={goParent}
        onGoChild={goChild}
        apiRef={tableApi}
        cursorRef={cursorRef}
        flat={flat}
      />
    </div>
  );

  const details = (
    <div className="log-right">
      <Split dir="v" initial={220} min={60} persistKey="log.right.v" second>
        <ChangedFiles commits={selected} settings={settings} update={update} paths={filter.paths} />
        {settings.showDetails ? <CommitDetails commits={selected} onGoto={(h) => setGoto({ hash: h, reset: false })} /> : null}
      </Split>
    </div>
  );

  const main = (
    <Split dir="h" initial={380} min={200} second persistKey="log.right.h">
      {center}
      {details}
    </Split>
  );

  return (
    <div className="log-root" onKeyDown={onKeyDown}>
      <Split dir="h" initial={220} min={120} persistKey="log.branches">
        {settings.showBranches ? (
          <BranchesPane
            settings={settings}
            update={update}
            onFilter={(bs) => setFilter((f) => ({ ...f, branches: bs }))}
            onNavigate={navigateToBranch}
            onHide={() => update({ showBranches: false })}
          />
        ) : null}
        {main}
      </Split>
    </div>
  );
}
