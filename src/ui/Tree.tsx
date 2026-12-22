// Generic virtualized tree with multi-selection, keyboard navigation and optional checkboxes.
import { isMod, isContextClick } from "../system/keys";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./Icon";

export interface TreeNode<T = unknown> {
  id: string;
  label: React.ReactNode;
  icon?: string | React.ReactNode;
  className?: string; // applied to label (e.g. "st-modified")
  hint?: React.ReactNode; // dim text after label
  right?: React.ReactNode; // right-aligned content
  children?: TreeNode<T>[];
  data?: T;
  bold?: boolean;
}

interface Flat<T> {
  node: TreeNode<T>;
  depth: number;
  parent: string | null;
}

export interface TreeProps<T> {
  nodes: TreeNode<T>[];
  selection?: string[];
  onSelectionChange?: (ids: string[], nodes: TreeNode<T>[]) => void;
  onOpen?: (node: TreeNode<T>) => void;
  onContextMenu?: (e: React.MouseEvent, nodes: TreeNode<T>[]) => void;
  onKeyDown?: (e: React.KeyboardEvent, nodes: TreeNode<T>[]) => void;
  /** called when a node is expanded (for lazy loading) */
  onExpand?: (node: TreeNode<T>) => void;
  /** ids of checked leaves; enables checkboxes when provided */
  checked?: Set<string>;
  onCheckedChange?: (checked: Set<string>) => void;
  defaultCollapsed?: (node: TreeNode<T>) => boolean;
  rowHeight?: number;
  emptyText?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  indent?: number;
  autoFocus?: boolean;
  /** stable key for persisting collapsed state across re-renders with new node objects */
  stateKey?: string;
}

const collapsedStore = new Map<string, Set<string>>();

export function leafIds<T>(n: TreeNode<T>): string[] {
  if (!n.children) return [n.id];
  return n.children.flatMap(leafIds);
}

export function Tree<T>(props: TreeProps<T>) {
  const { nodes, rowHeight = 24, indent = 18 } = props;
  // `toggled` holds ids whose state differs from the default (defaultCollapsed or expanded).
  const [toggled, setToggled] = useState<Set<string>>(() => (props.stateKey && collapsedStore.get(props.stateKey)) || new Set());
  useEffect(() => {
    if (props.stateKey) collapsedStore.set(props.stateKey, toggled);
  }, [toggled, props.stateKey]);
  const isCollapsed = (n: TreeNode<T>) => (props.defaultCollapsed?.(n) ?? false) !== toggled.has(n.id);

  const [innerSel, setInnerSel] = useState<string[]>([]);
  const selection = props.selection ?? innerSel;
  const anchor = useRef<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ top: 0, height: 400 });

  const flat = useMemo(() => {
    const out: Flat<T>[] = [];
    const walk = (ns: TreeNode<T>[], depth: number, parent: string | null) => {
      for (const n of ns) {
        out.push({ node: n, depth, parent });
        if (n.children && !isCollapsed(n)) walk(n.children, depth + 1, n.id);
      }
    };
    walk(nodes, 0, null);
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, toggled]);

  const byId = useMemo(() => {
    const m = new Map<string, TreeNode<T>>();
    const walk = (ns: TreeNode<T>[]) =>
      ns.forEach((n) => {
        m.set(n.id, n);
        if (n.children) walk(n.children);
      });
    walk(nodes);
    return m;
  }, [nodes]);

  const selNodes = (ids: string[]) => ids.map((i) => byId.get(i)).filter(Boolean) as TreeNode<T>[];

  const setSel = (ids: string[]) => {
    if (!props.selection) setInnerSel(ids);
    props.onSelectionChange?.(ids, selNodes(ids));
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScroll((s) => ({ ...s, height: el.clientHeight })));
    ro.observe(el);
    if (props.autoFocus) el.focus();
    return () => ro.disconnect();
  }, [props.autoFocus]);

  const ensureVisible = (idx: number) => {
    const el = ref.current;
    if (!el) return;
    const top = idx * rowHeight;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + rowHeight - el.clientHeight;
  };

  const toggle = (id: string) => {
    const node = byId.get(id);
    const expanding = node ? isCollapsed(node) : false;
    setToggled((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
    if (expanding && node) props.onExpand?.(node);
  };

  const onRowClick = (e: React.MouseEvent, idx: number) => {
    if (isContextClick(e)) return;
    const id = flat[idx].node.id;
    if (isMod(e)) {
      setSel(selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id]);
      anchor.current = id;
    } else if (e.shiftKey && anchor.current) {
      const a = flat.findIndex((f) => f.node.id === anchor.current);
      const [s, t] = a < idx ? [a, idx] : [idx, a];
      setSel(flat.slice(s, t + 1).map((f) => f.node.id));
    } else {
      setSel([id]);
      anchor.current = id;
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    props.onKeyDown?.(e, selNodes(selection));
    if (e.defaultPrevented) return;
    const cur = flat.findIndex((f) => f.node.id === selection[selection.length - 1]);
    const go = (i: number) => {
      i = Math.max(0, Math.min(flat.length - 1, i));
      if (!flat[i]) return;
      if (e.shiftKey && anchor.current) {
        const a = flat.findIndex((f) => f.node.id === anchor.current);
        const [s, t] = a < i ? [a, i] : [i, a];
        setSel(flat.slice(s, t + 1).map((f) => f.node.id));
      } else {
        setSel([flat[i].node.id]);
        anchor.current = flat[i].node.id;
      }
      ensureVisible(i);
    };
    const pageRows = Math.max(1, Math.floor((ref.current?.clientHeight ?? 300) / rowHeight) - 1);
    switch (e.key) {
      case "ArrowDown":
        go(cur + 1);
        break;
      case "ArrowUp":
        go(cur < 0 ? 0 : cur - 1);
        break;
      case "PageDown":
        go(cur + pageRows);
        break;
      case "PageUp":
        go(cur - pageRows);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(flat.length - 1);
        break;
      case "ArrowRight": {
        const f = flat[cur];
        if (f?.node.children) {
          if (isCollapsed(f.node)) toggle(f.node.id);
          else go(cur + 1);
        }
        break;
      }
      case "ArrowLeft": {
        const f = flat[cur];
        if (f?.node.children && !isCollapsed(f.node)) toggle(f.node.id);
        else if (f?.parent) go(flat.findIndex((x) => x.node.id === f.parent));
        break;
      }
      case "Enter": {
        const f = flat[cur];
        if (f) {
          if (f.node.children && !props.onOpen) toggle(f.node.id);
          else props.onOpen?.(f.node);
        }
        break;
      }
      case " ":
        if (props.checked && cur >= 0) toggleCheck(flat[cur].node);
        break;
      case "a":
        if (isMod(e)) {
          setSel(flat.map((f) => f.node.id));
          break;
        }
        return;
      default:
        return;
    }
    e.preventDefault();
  };

  const checkState = (n: TreeNode<T>): "on" | "off" | "mixed" => {
    const leaves = leafIds(n);
    const c = leaves.filter((l) => props.checked!.has(l)).length;
    return c === 0 ? "off" : c === leaves.length ? "on" : "mixed";
  };
  const toggleCheck = (n: TreeNode<T>) => {
    const targets = selection.includes(n.id) ? selNodes(selection) : [n];
    const on = checkState(n) !== "on";
    const next = new Set(props.checked);
    for (const t of targets) for (const l of leafIds(t)) on ? next.add(l) : next.delete(l);
    props.onCheckedChange?.(next);
  };

  const first = Math.max(0, Math.floor(scroll.top / rowHeight) - 10);
  const last = Math.min(flat.length, Math.ceil((scroll.top + scroll.height) / rowHeight) + 10);

  return (
    <div
      ref={ref}
      className={"list " + (props.className || "")}
      style={props.style}
      tabIndex={0}
      onKeyDown={onKey}
      onScroll={(e) => setScroll({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
      onContextMenu={(e) => {
        if (e.target === e.currentTarget) props.onContextMenu?.(e, []);
      }}
    >
      {flat.length === 0 && props.emptyText && <div className="empty-text">{props.emptyText}</div>}
      <div style={{ height: flat.length * rowHeight, position: "relative" }}>
        {flat.slice(first, last).map((f, i) => {
          const idx = first + i;
          const n = f.node;
          const sel = selection.includes(n.id);
          const cs = props.checked ? checkState(n) : null;
          return (
            <div
              key={n.id}
              className={"trow" + (sel ? " sel" : "")}
              style={{ position: "absolute", top: idx * rowHeight, left: 0, right: 0, height: rowHeight, paddingLeft: f.depth * indent + 4 }}
              onMouseDown={(e) => {
                if (e.button === 0) onRowClick(e, idx);
                else if (e.button === 2 && !sel) {
                  setSel([n.id]);
                  anchor.current = n.id;
                }
              }}
              onDoubleClick={() => {
                if (n.children && !props.onOpen) toggle(n.id);
                else if (props.onOpen) props.onOpen(n);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const ids = sel ? selection : [n.id];
                props.onContextMenu?.(e, selNodes(ids));
              }}
            >
              <span
                className="arrow"
                onMouseDown={(e) => {
                  if (n.children) {
                    e.stopPropagation();
                    toggle(n.id);
                  }
                }}
              >
                {n.children ? (isCollapsed(n) ? "▶" : "▼") : ""}
              </span>
              {cs && (
                <input
                  type="checkbox"
                  checked={cs === "on"}
                  ref={(el) => {
                    if (el) el.indeterminate = cs === "mixed";
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  onChange={() => toggleCheck(n)}
                />
              )}
              {n.icon && <span className="icon">{typeof n.icon === "string" ? <Icon name={n.icon} /> : n.icon}</span>}
              <span className={"label " + (n.className || "")} style={n.bold ? { fontWeight: 600 } : undefined}>
                {n.label}
              </span>
              {n.hint != null && <span className="hint">{n.hint}</span>}
              {n.right != null && <span style={{ marginLeft: "auto", paddingLeft: 8, flex: "none" }}>{n.right}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
