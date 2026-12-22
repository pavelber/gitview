// Virtualized commit table with graph, ref labels and optional columns.
import { isMod, isContextClick } from "../system/keys";
import React, { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Commit, Ref } from "../git/types";
import { graphColor, type GraphRow } from "../git/graph";
import { formatLogDate, shortHash } from "../util/format";
import { Icon } from "../ui/Icon";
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
  const scroller = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ first: 0, last: 60 });
  const [sbw, setSbw] = useState(0);
  const anchor = useRef<string | null>(null);

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const first = Math.max(0, Math.floor(el.scrollTop / ROW_H) - 4);
    const last = Math.min(commits.length, Math.ceil((el.scrollTop + el.clientHeight) / ROW_H) + 4);
    setRange((r) => (r.first === first && r.last === last ? r : { first, last }));
    setSbw(el.offsetWidth - el.clientWidth);
    if (last > commits.length - 150) p.loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commits.length, p.loadMore]);

  useLayoutEffect(() => {
    measure();
  }, [measure]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  const scrollToIndex = useCallback((i: number, center = false) => {
    const el = scroller.current;
    if (!el) return;
    const top = i * ROW_H;
    if (center) el.scrollTop = Math.max(0, top - el.clientHeight / 2 + ROW_H / 2);
    else if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_H - el.clientHeight;
  }, []);
  useImperativeHandle(p.apiRef, () => ({ scrollToIndex, focus: () => scroller.current?.focus() }), [scrollToIndex]);

  const selSet = new Set(p.selection);

  const selectRange = (a: number, b: number) => {
    const [s, t] = a < b ? [a, b] : [b, a];
    return commits.slice(s, t + 1).map((c) => c.hash);
  };

  const onRowDown = (e: React.MouseEvent, idx: number) => {
    const h = commits[idx].hash;
    if (e.button === 2 || isContextClick(e)) {
      if (!selSet.has(h)) {
        p.onSelect([h], h);
        anchor.current = h;
      }
      return;
    }
    if (e.button !== 0) return;
    if (isMod(e)) {
      p.onSelect(selSet.has(h) ? p.selection.filter((x) => x !== h) : [...p.selection, h], h);
      anchor.current = h;
    } else if (e.shiftKey && anchor.current && p.hashIndex.has(anchor.current)) {
      p.onSelect(selectRange(p.hashIndex.get(anchor.current)!, idx), h);
    } else {
      p.onSelect([h], h);
      anchor.current = h;
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.altKey) return;
    const cur = p.cursorRef.current != null ? (p.hashIndex.get(p.cursorRef.current) ?? -1) : -1;
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 300) / ROW_H) - 1);
    const go = (i: number) => {
      i = Math.max(0, Math.min(commits.length - 1, i));
      if (!commits[i]) return;
      const h = commits[i].hash;
      if (e.shiftKey && anchor.current && p.hashIndex.has(anchor.current)) p.onSelect(selectRange(p.hashIndex.get(anchor.current)!, i), h);
      else {
        p.onSelect([h], h);
        anchor.current = h;
      }
      scrollToIndex(i);
    };
    switch (e.key) {
      case "ArrowDown":
        go(cur + 1);
        break;
      case "ArrowUp":
        go(cur < 0 ? 0 : cur - 1);
        break;
      case "PageDown":
        go(cur + page);
        break;
      case "PageUp":
        go(cur - page);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(commits.length - 1);
        break;
      case "ArrowLeft":
        if (isMod(e) || e.shiftKey) return;
        p.onGoChild();
        break;
      case "ArrowRight":
        if (isMod(e) || e.shiftKey) return;
        p.onGoParent();
        break;
      case "a":
      case "A":
        if (!isMod(e)) return;
        p.onSelect(commits.map((c) => c.hash), commits[0]?.hash ?? "");
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const name = p.user.name.toLowerCase();
  const email = p.user.email.toLowerCase();
  const isMine = (c: Commit) => (!!email && c.email.toLowerCase() === email) || (!email && !!name && c.author.toLowerCase() === name);
  const tsOf = (c: Commit) => (settings.commitTimestamp ? c.ctime : c.time);

  const gw = p.graph ? p.graphWidth : 0;

  return (
    <div className="log-table">
      <div className="log-thead" style={{ paddingRight: sbw }}>
        <div className="log-cell grow">Subject</div>
        {settings.colAuthor && <div className="log-cell author" style={{ width: COL_AUTHOR }}>Author</div>}
        {settings.colDate && <div className="log-cell" style={{ width: COL_DATE }}>Date</div>}
        {settings.colHash && <div className="log-cell" style={{ width: COL_HASH }}>Hash</div>}
      </div>
      <div ref={scroller} className="log-scroll" tabIndex={0} onKeyDown={onKey} onScroll={measure}>
        {commits.length === 0 && (
          <div className="empty-text">{p.error ? p.error : p.loading ? "Loading commits..." : p.flat ? "No commits match the filters" : "No commits"}</div>
        )}
        <div style={{ height: commits.length * ROW_H + (p.hasMore ? ROW_H : 0), position: "relative" }}>
          {commits.slice(range.first, range.last).map((c, i) => {
            const idx = range.first + i;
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
                onDown={onRowDown}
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
        const base = l.ref.name.slice(l.ref.name.indexOf("/") + 1);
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
