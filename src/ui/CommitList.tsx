// A plain table of commits (Subject | Author | Date | Hash) for file history and branch comparison.
// The Log has its own table (log/CommitTable.tsx) with the graph, highlighting and paging.
import React from "react";
import type { Commit } from "../git/types";
import { formatLogDate, shortHash } from "../util/format";
import { option } from "./a11y";
import { useListNav, useVirtualRows } from "./listNav";

const ROW_H = 22;

interface Props {
  rows: Commit[];
  selected: string[];
  onSelect: (hashes: string[]) => void;
  onOpen?: (c: Commit) => void;
  onContext?: (e: React.MouseEvent, hashes: string[]) => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  emptyText?: string;
  hideHash?: boolean;
}

export function CommitList({ rows, selected, onSelect, onOpen, onContext, onKeyDown, emptyText, hideHash }: Props) {
  const v = useVirtualRows(rows.length, ROW_H);
  const nav = useListNav({
    count: rows.length,
    id: (i) => rows[i].hash,
    indexOf: (h) => rows.findIndex((r) => r.hash === h),
    selected,
    onSelect,
    reveal: v.reveal,
    page: v.page,
  });
  const key = (e: React.KeyboardEvent) => {
    onKeyDown?.(e);
    if (e.defaultPrevented || nav.key(e)) return;
    const cur = nav.current();
    if (e.key !== "Enter" || cur < 0) return;
    onOpen?.(rows[cur]);
    e.preventDefault();
  };
  return (
    <div className="ctable col" style={{ height: "100%" }}>
      <div className="ctable-head" style={{ paddingRight: v.scrollbar }} aria-hidden>
        <span className="c-subject">Subject</span>
        <span className="c-author">Author</span>
        <span className="c-date">Date</span>
        {!hideHash && <span className="c-hash">Hash</span>}
      </div>
      <div ref={v.ref} className="list" tabIndex={0} role="listbox" aria-label="Commits" aria-multiselectable onKeyDown={key} onScroll={v.onScroll}>
        {rows.length === 0 && emptyText && <div className="empty-text">{emptyText}</div>}
        <div role="presentation" style={{ height: rows.length * ROW_H, position: "relative" }}>
          {rows.slice(v.first, v.last).map((c, k) => {
            const i = v.first + k;
            const sel = selected.includes(c.hash);
            return (
              <div
                key={c.hash}
                {...option(sel)}
                aria-posinset={i + 1}
                aria-setsize={rows.length}
                className={"trow ctrow" + (sel ? " sel" : "")}
                style={{ position: "absolute", top: i * ROW_H, left: 0, right: 0, height: ROW_H }}
                onMouseDown={(e) => nav.mouseDown(e, i)}
                onDoubleClick={() => onOpen?.(c)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onContext?.(e, sel ? selected : [c.hash]);
                }}
              >
                <span className="c-subject ellipsis" title={c.subject}>
                  {c.refs.filter((r) => r.type !== "head").map((r) => (
                    <span key={r.type + r.name} className={"refchip ref-" + r.type}>{r.name}</span>
                  ))}
                  {c.subject}
                </span>
                <span className="c-author ellipsis">{c.author}</span>
                <span className="c-date ellipsis">{formatLogDate(c.time)}</span>
                {!hideHash && <span className="c-hash ellipsis">{shortHash(c.hash)}</span>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
