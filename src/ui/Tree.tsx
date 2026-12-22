// Generic virtualized tree with multi-selection, keyboard navigation and optional checkboxes.
import React, { useEffect, useId, useMemo, useState } from "react";
import { Icon } from "./Icon";
import { useListNav, useVirtualRows } from "./listNav";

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
  /** what the tree shows, for screen readers */
  label?: string;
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
  const treeId = useId();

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

  const v = useVirtualRows(flat.length, rowHeight, 10);
  const { ref } = v;
  useEffect(() => {
    if (props.autoFocus) ref.current?.focus();
  }, [props.autoFocus, ref]);
  const nav = useListNav({
    count: flat.length,
    id: (i) => flat[i].node.id,
    indexOf: (id) => flat.findIndex((f) => f.node.id === id),
    selected: selection,
    onSelect: setSel,
    reveal: v.reveal,
    page: v.page,
  });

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

  const onKey = (e: React.KeyboardEvent) => {
    props.onKeyDown?.(e, selNodes(selection));
    if (e.defaultPrevented) return;
    if (nav.key(e)) return;
    const cur = nav.current();
    switch (e.key) {
      case "ArrowRight": {
        const f = flat[cur];
        if (f?.node.children) {
          if (isCollapsed(f.node)) toggle(f.node.id);
          else nav.go(cur + 1);
        }
        break;
      }
      case "ArrowLeft": {
        const f = flat[cur];
        if (f?.node.children && !isCollapsed(f.node)) toggle(f.node.id);
        else if (f?.parent) nav.go(flat.findIndex((x) => x.node.id === f.parent));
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

  const current = nav.current();
  return (
    <div
      ref={ref}
      className={"list " + (props.className || "")}
      style={props.style}
      tabIndex={0}
      role="tree"
      aria-label={props.label}
      aria-multiselectable
      aria-activedescendant={current >= v.first && current < v.last ? `${treeId}${current}` : undefined}
      onKeyDown={onKey}
      onScroll={v.onScroll}
      onContextMenu={(e) => {
        if (e.target === e.currentTarget) props.onContextMenu?.(e, []);
      }}
    >
      {flat.length === 0 && props.emptyText && <div className="empty-text">{props.emptyText}</div>}
      <div role="presentation" style={{ height: flat.length * rowHeight, position: "relative" }}>
        {flat.slice(v.first, v.last).map((f, i) => {
          const idx = v.first + i;
          const n = f.node;
          const sel = selection.includes(n.id);
          const cs = props.checked ? checkState(n) : null;
          return (
            <div
              key={n.id}
              id={`${treeId}${idx}`}
              role="treeitem"
              aria-level={f.depth + 1}
              aria-selected={sel}
              aria-expanded={n.children ? !isCollapsed(n) : undefined}
              className={"trow" + (sel ? " sel" : "")}
              style={{ position: "absolute", top: idx * rowHeight, left: 0, right: 0, height: rowHeight, paddingLeft: f.depth * indent + 4 }}
              onMouseDown={(e) => nav.mouseDown(e, idx)}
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
                  tabIndex={-1}
                  aria-label={typeof n.label === "string" ? `Include ${n.label}` : "Include"}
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
