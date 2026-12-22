import type React from "react";
import { Icon } from "./Icon";

/** State of a tree that is rebuilt (key = n) to expand or collapse everything. */
export interface ExpandMode {
  n: number;
  collapse: boolean | null; // null = as it was
}
export function ExpandButtons({ setMode }: { setMode: React.Dispatch<React.SetStateAction<ExpandMode>> }) {
  return (
    <>
      <button className="tbtn" title="Expand All" onClick={() => setMode((m) => ({ n: m.n + 1, collapse: false }))}>
        <Icon name="expandAll" />
      </button>
      <button className="tbtn" title="Collapse All" onClick={() => setMode((m) => ({ n: m.n + 1, collapse: true }))}>
        <Icon name="collapseAll" />
      </button>
    </>
  );
}
