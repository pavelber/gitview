// What all lists of the app share: virtual rows, and selection by mouse and keyboard.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isContextClick, isKey, isMod } from "../system/keys";

/** Which rows of a scrolling list with equal row heights have to be rendered. */
export function useVirtualRows(count: number, rowHeight: number, overscan = 8) {
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ first: 0, last: 60, scrollbar: 0 });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const first = Math.max(0, Math.floor(el.scrollTop / rowHeight) - overscan);
    const last = Math.min(count, Math.ceil((el.scrollTop + el.clientHeight) / rowHeight) + overscan);
    const scrollbar = el.offsetWidth - el.clientWidth;
    setView((v) => (v.first === first && v.last === last && v.scrollbar === scrollbar ? v : { first, last, scrollbar }));
  }, [count, rowHeight, overscan]);
  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    const ro = new ResizeObserver(measure);
    ro.observe(ref.current!);
    return () => ro.disconnect();
  }, [measure]);

  const reveal = useCallback(
    (i: number, center = false) => {
      const el = ref.current;
      if (!el) return;
      const top = i * rowHeight;
      if (center) el.scrollTop = Math.max(0, top - el.clientHeight / 2 + rowHeight / 2);
      else if (top < el.scrollTop) el.scrollTop = top;
      else if (top + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + rowHeight - el.clientHeight;
    },
    [rowHeight],
  );
  const page = () => Math.max(1, Math.floor((ref.current?.clientHeight ?? 300) / rowHeight) - 1);
  return { ref, ...view, onScroll: measure, reveal, page };
}

interface ListNav {
  count: number;
  id: (i: number) => string;
  indexOf: (id: string) => number;
  selected: readonly string[];
  onSelect: (ids: string[], cursor: string) => void;
  /** the row the keyboard moves from; the last selected one by default */
  cursor?: () => string | null;
  /** only one row can be selected */
  single?: boolean;
  reveal?: (i: number) => void;
  page?: () => number;
}

/** Click, Ctrl/⌘+click, Shift+click, right click; arrows, Page Up/Down, Home, End, with Shift, Ctrl/⌘+A. */
export function useListNav(l: ListNav) {
  const anchor = useRef<string | null>(null);
  const range = (a: number, b: number) => Array.from({ length: Math.abs(a - b) + 1 }, (_, k) => l.id(Math.min(a, b) + k));
  const current = () => {
    const c = l.cursor ? l.cursor() : l.selected[l.selected.length - 1];
    return c == null ? -1 : l.indexOf(c);
  };

  const go = (to: number, extend = false) => {
    const i = Math.max(0, Math.min(l.count - 1, to));
    if (!l.count) return;
    const id = l.id(i);
    const a = extend && !l.single && anchor.current != null ? l.indexOf(anchor.current) : -1;
    if (a >= 0) l.onSelect(range(a, i), id);
    else {
      l.onSelect([id], id);
      anchor.current = id;
    }
    l.reveal?.(i);
  };

  const mouseDown = (e: React.MouseEvent, i: number) => {
    const id = l.id(i);
    if (e.button === 2 || isContextClick(e)) {
      // a context menu is for the selection, or for the row under the mouse
      if (l.selected.includes(id)) return;
    } else if (e.button !== 0) return;
    else if (!l.single && isMod(e)) {
      l.onSelect(l.selected.includes(id) ? l.selected.filter((x) => x !== id) : [...l.selected, id], id);
      anchor.current = id;
      return;
    } else if (e.shiftKey) return go(i, true);
    l.onSelect([id], id);
    anchor.current = id;
  };

  /** Returns true when the key was used. */
  const key = (e: React.KeyboardEvent): boolean => {
    const cur = current();
    const page = l.page?.() ?? 10;
    if (!l.single && isKey(e, "Ctrl+A")) {
      if (l.count) l.onSelect(range(0, l.count - 1), l.id(0));
    } else if (e.altKey) return false;
    else if (e.key === "ArrowDown") go(cur + 1, e.shiftKey);
    else if (e.key === "ArrowUp") go(cur < 0 ? 0 : cur - 1, e.shiftKey);
    else if (e.key === "PageDown") go(cur + page, e.shiftKey);
    else if (e.key === "PageUp") go(cur - page, e.shiftKey);
    else if (e.key === "Home") go(0, e.shiftKey);
    else if (e.key === "End") go(l.count - 1, e.shiftKey);
    else return false;
    e.preventDefault();
    return true;
  };
  return { current, go, mouseDown, key };
}

/** The same for short lists that are rendered whole. */
export function useSimpleListNav(ids: readonly string[], selected: readonly string[], onSelect: (ids: string[]) => void, single = false) {
  return useListNav({ count: ids.length, id: (i) => ids[i], indexOf: (id) => ids.indexOf(id), selected, onSelect, single });
}
