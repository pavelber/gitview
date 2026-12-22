// Virtualized commit table with graph, ref labels and optional columns.
import { isMod } from "../system/keys";
import React, { memo, useImperativeHandle, useLayoutEffect } from "react";
import type { Commit, Ref } from "../git/types";
import { splitRemoteRef } from "../git/refs";
import { remoteNames } from "../store";
import { graphColor, type GraphRow } from "../git/graph";
import { formatLogDate, shortHash } from "../util/format";
import { Icon } from "../ui/Icon";
import { option } from "../ui/a11y";
import { useListNav, useVirtualRows } from "../ui/listNav";
import { showContextMenu } from "../ui/overlays";
import { LANE_W, ROW_H, isMerge, type LogSettings } from "./common";
import { branchForRef, refMenu } from "./refMenu";

export interface TableApi {
  scrollToIndex: (i: number, center?: boolean) => void;
  focus: () => void;
}

interface Props {
  commits: Commit[];
  hashIndex: Map<string, number>;
  graph: GraphRow[] | null;
  graphWidth: number;
  selection: string[];
  onSelect: (hashes: string[], cursor: string) => void;
  settings: LogSettings;
  user: { name: string; email: string };
  headSet: Set<string> | null;
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  loadMore: () => unknown;
  onContext: (e: React.MouseEvent, hashes: string[]) => void;
  onGoParent: () => void;
  onGoChild: () => void;
  apiRef: React.MutableRefObject<TableApi | null>;
  cursorRef: React.MutableRefObject<string | null>;
  flat: boolean;
}

const COL_AUTHOR = 150;
const COL_DATE = 165;
const COL_HASH = 72;

export function CommitTable(p: Props) {
  const { commits, graph, settings } = p;
  const v = useVirtualRows(commits.length, ROW_H, 4);
  const { reveal, ref: scroller } = v;
  useImperativeHandle(p.apiRef, () => ({ scrollToIndex: reveal, focus: () => scroller.current?.focus() }), [reveal, scroller]);
  const nearEnd = v.last > commits.length - 150;
  useLayoutEffect(() => {
    if (nearEnd) p.loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nearEnd, v.last, commits.length, p.loadMore]);

  const selSet = new Set(p.selection);
  const nav = useListNav({
    count: commits.length,
    id: (i) => commits[i].hash,
    indexOf: (h) => p.hashIndex.get(h) ?? -1,
    selected: p.selection,
    onSelect: p.onSelect,
    cursor: () => p.cursorRef.current,
    reveal,
    page: v.page,
  });

  const onKey = (e: React.KeyboardEvent) => {
    if (nav.key(e) || e.altKey || e.shiftKey || isMod(e)) return;
    if (e.key === "ArrowLeft") p.onGoChild();
    else if (e.key === "ArrowRight") p.onGoParent();
    else return;
    e.preventDefault();
  };

  const name = p.user.name.toLowerCase();
  const email = p.user.email.toLowerCase();
  const isMine = (c: Commit) => (!!email && c.email.toLowerCase() === email) || (!email && !!name && c.author.toLowerCase() === name);
  const tsOf = (c: Commit) => (settings.commitTimestamp ? c.ctime : c.time);

  const gw = p.graph ? p.graphWidth : 0;

  return (
    <div className="log-table">
      <div className="log-thead" style={{ paddingRight: v.scrollbar }} aria-hidden>
        <div className="log-cell grow">Subject</div>
        {settings.colAuthor && <div className="log-cell author" style={{ width: COL_AUTHOR }}>Author</div>}
        {settings.colDate && <div className="log-cell" style={{ width: COL_DATE }}>Date</div>}
        {settings.colHash && <div className="log-cell" style={{ width: COL_HASH }}>Hash</div>}
      </div>
      <div ref={scroller} className="log-scroll" tabIndex={0} role="listbox" aria-label="Commits" aria-multiselectable onKeyDown={onKey} onScroll={v.onScroll}>
        {commits.length === 0 && (
          <div className="empty-text">{p.error ? p.error : p.loading ? "Loading commits..." : p.flat ? "No commits match the filters" : "No commits"}</div>
        )}
        <div role="presentation" style={{ height: commits.length * ROW_H + (p.hasMore ? ROW_H : 0), position: "relative" }}>
          {commits.slice(v.first, v.last).map((c, i) => {
            const idx = v.first + i;
            const dim = (settings.hlCurrent && p.headSet != null && !p.headSet.has(c.hash)) || (settings.hlMerge && isMerge(c));
            return (
              <Row
                key={c.hash}
                c={c}
                top={idx * ROW_H}
                idx={idx}
                selected={selSet.has(c.hash)}
                graphRow={graph ? graph[idx] : null}
                gw={gw}
                dim={dim}
                bold={settings.hlMy && isMine(c)}
                settings={settings}
                ts={tsOf(c)}
                onDown={nav.mouseDown}
                onContext={p.onContext}
                selection={p.selection}
              />
            );
          })}
          {p.hasMore && (
            <div className="log-more" style={{ top: commits.length * ROW_H }}>
              Loading more commits...
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface RowProps {
  c: Commit;
  top: number;
  idx: number;
  selected: boolean;
  graphRow: GraphRow | null;
  gw: number;
  dim: boolean;
  bold: boolean;
  settings: LogSettings;
  ts: number;
  onDown: (e: React.MouseEvent, idx: number) => void;
  onContext: (e: React.MouseEvent, hashes: string[]) => void;
  selection: string[];
}

const Row = memo(function Row({ c, top, idx, selected, graphRow, gw, dim, bold, settings, ts, onDown, onContext, selection }: RowProps) {
  const refs = <RefLabels refs={c.refs} compact={settings.compactRefs} showTags={settings.showTagNames} />;
  return (
    <div
      {...option(selected)}
      aria-posinset={idx + 1}
      className={"log-row" + (selected ? " sel" : "") + (dim ? " dim" : "") + (bold ? " bold" : "")}
      style={{ top }}
      onMouseDown={(e) => onDown(e, idx)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContext(e, selected ? selection : [c.hash]);
      }}
    >
      <div className="log-cell grow subject">
        {graphRow && <GraphCell row={graphRow} w={gw} />}
        {!graphRow && <span style={{ width: 6, flex: "none" }} />}
        {settings.refsLeft && refs}
        <span className="log-subject">{c.subject}</span>
        {!settings.refsLeft && refs}
      </div>
      {settings.colAuthor && (
        <div className="log-cell author" style={{ width: COL_AUTHOR }} title={`${c.author} <${c.email}>`}>
          {c.author}
        </div>
      )}
      {settings.colDate && (
        <div className="log-cell" style={{ width: COL_DATE }}>
          {formatLogDate(ts)}
        </div>
      )}
      {settings.colHash && (
        <div className="log-cell mono" style={{ width: 72 }}>
          {shortHash(c.hash)}
        </div>
      )}
    </div>
  );
});

function GraphCell({ row, w }: { row: GraphRow; w: number }) {
  const x = (l: number) => l * LANE_W + LANE_W / 2;
  return (
    <svg className="log-graph" width={w} height={ROW_H}>
      {row.segments.map((s, i) => (
        <line key={i} x1={x(s.x1)} y1={s.y1 * ROW_H} x2={x(s.x2)} y2={s.y2 * ROW_H} stroke={graphColor(s.color)} strokeWidth={1.6} />
      ))}
      <circle cx={x(row.col)} cy={ROW_H / 2} r={4} fill={graphColor(row.color)} stroke="var(--bg)" strokeWidth={1} />
    </svg>
  );
}

interface Label {
  text: string;
  cls: string;
  ref?: Ref;
  tagOnly?: boolean;
}

const ORDER: Record<string, number> = { head: 0, detached: 1, local: 2, remote: 3, tag: 4 };

function RefLabels({ refs, compact, showTags }: { refs: Ref[]; compact: boolean; showTags: boolean }) {
  if (!refs.length) return null;
  const sorted = [...refs].sort((a, b) => ORDER[a.type] - ORDER[b.type]);
  let labels: Label[] = sorted.map((r) => ({ text: r.type === "detached" ? "HEAD" : r.name, cls: r.type === "detached" ? "head" : r.type, ref: r }));
  if (compact) {
    // merge "origin/x" into the local "x" label
    const out: Label[] = [];
    for (const l of labels) {
      if (l.ref?.type === "remote") {
        const base = splitRemoteRef(l.ref.name, remoteNames()).branch;
        const m = out.find((o) => (o.ref?.type === "local" || o.ref?.type === "head") && o.ref.name === base);
        if (m) {
          m.text = `${l.ref.name} & ${m.text}`;
          continue;
        }
      }
      out.push({ ...l });
    }
    labels = out;
  }
  return (
    <span className="log-refs">
      {labels.map((l, i) => {
        const tagIconOnly = l.cls === "tag" && !showTags;
        return (
          <span
            key={i}
            className={"ref-label " + l.cls}
            title={tagIconOnly ? l.text : undefined}
            onContextMenu={(e) => {
              if (!l.ref) return;
              const b = branchForRef(l.ref.type, l.ref.name);
              if (!b) return;
              const items = refMenu(b);
              if (items.length) showContextMenu(e, items);
            }}
          >
            {l.cls === "tag" && <Icon name="tag" size={12} />}
            {!tagIconOnly && l.text}
          </span>
        );
      })}
    </span>
  );
}
