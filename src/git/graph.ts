// Commit graph lane layout for the Log, similar to the JetBrains log graph.
// Each row gets a node column and line segments in row-local coordinates:
// y = 0 (top), 0.5 (node), 1 (bottom); x in lane units.
import type { Commit } from "./types";

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: number;
}

export interface GraphRow {
  col: number;
  color: number;
  segments: Segment[];
  width: number; // number of lanes used in this row
}

interface Lane {
  hash: string;
  color: number;
}

export function layoutGraph(commits: Commit[]): GraphRow[] {
  const rows: GraphRow[] = [];
  let lanes: (Lane | null)[] = [];
  let colorSeq = 0;
  const newColor = () => colorSeq++;

  for (const c of commits) {
    const segments: Segment[] = [];
    let col = lanes.findIndex((l) => l?.hash === c.hash);
    const isTip = col === -1;
    if (isTip) {
      col = lanes.indexOf(null);
      if (col === -1) col = lanes.length;
      lanes[col] = { hash: c.hash, color: newColor() };
    }
    const color = lanes[col]!.color;

    // Top half: lanes converge into this commit, others pass through.
    lanes.forEach((l, j) => {
      if (!l) return;
      if (l.hash === c.hash) {
        if (j !== col || !isTip) segments.push({ x1: j, y1: 0, x2: col, y2: 0.5, color: l.color });
      } else segments.push({ x1: j, y1: 0, x2: j, y2: 0.5, color: l.color });
    });

    // Compute next lanes.
    const next: (Lane | null)[] = lanes.map((l) => (l && l.hash === c.hash ? null : l));
    const fromNode = new Set<number>(); // lanes in `next` whose bottom half starts at the node
    const joinExisting: { idx: number; color: number }[] = [];
    if (c.parents.length) {
      const p0 = c.parents[0];
      next[col] = { hash: p0, color };
      fromNode.add(col);
      for (const p of c.parents.slice(1)) {
        const ex = next.findIndex((l) => l?.hash === p);
        if (ex !== -1) {
          joinExisting.push({ idx: ex, color: next[ex]!.color });
          continue;
        }
        let idx = next.indexOf(null);
        if (idx === -1) idx = next.length;
        next[idx] = { hash: p, color: newColor() };
        fromNode.add(idx);
      }
    }

    // Compact: remove empty lanes (lanes shift left diagonally in the bottom half).
    const newIndex: number[] = [];
    const compacted: Lane[] = [];
    next.forEach((l, j) => {
      if (l) {
        newIndex[j] = compacted.length;
        compacted.push(l);
      }
    });

    next.forEach((l, j) => {
      if (!l) return;
      const sx = fromNode.has(j) ? col : j;
      segments.push({ x1: sx, y1: 0.5, x2: newIndex[j], y2: 1, color: l.color });
    });
    for (const j of joinExisting) {
      segments.push({ x1: col, y1: 0.5, x2: newIndex[j.idx], y2: 1, color: j.color });
    }

    rows.push({ col, color, segments, width: Math.max(lanes.length, compacted.length, col + 1) });
    lanes = compacted;
  }
  return rows;
}

// JetBrains-like branch colors (New UI dark).
export const GRAPH_COLORS = ["#4C9DE8", "#E39A4C", "#5FB865", "#C27BD6", "#D65C5C", "#4CC0B5", "#D4C34B", "#8C8FE8", "#E07BA6", "#9AB34C"];
export const graphColor = (i: number) => GRAPH_COLORS[i % GRAPH_COLORS.length];
