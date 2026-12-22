// JetBrains "Branches" popup (VCS widget / Ctrl+Shift+`): search field, top actions,
// Recent / Local / Remote / Tags sections, and a per-branch submenu.
import { keyLabel } from "../system/keys";
import { option } from "../ui/a11y";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { showPopup, showMenu, type MenuItem } from "../ui/overlays";
import { Icon } from "../ui/Icon";
import { getState, repo, useApp } from "../store";
import type { Branch } from "../git/types";
import { actions } from "../actions/gitActions";
import { refMenu } from "../log/refMenu";
import type { Rect } from "../dialogs/common";

const POPUP_W = 400;

export function openBranchesPopup(anchor: Rect, fromStatusBar = false) {
  const h = Math.min(560, window.innerHeight - 90);
  const x = Math.min(anchor.left, window.innerWidth - POPUP_W - 8);
  const y = fromStatusBar ? Math.max(4, anchor.top - h - 6) : anchor.bottom + 2;
  showPopup({ x, y }, (close) => <BranchesPopup close={close} height={h} />);
}

type Row =
  | { k: "action"; text: string; icon?: string; shortcut?: string; run: () => void }
  | { k: "sep" }
  | { k: "header"; text: string }
  | { k: "remote"; text: string }
  | { k: "branch"; b: Branch; label: string; indent: number; section: string };

const selectable = (r: Row | undefined) => !!r && (r.k === "action" || r.k === "branch");

function favKey() {
  return "gv.favBranches:" + (getState().repo?.root ?? "");
}
function loadFavs(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(favKey()) || "[]") as string[]);
  } catch {
    return new Set();
  }
}

function wrapMenu(items: MenuItem[], close: () => void): MenuItem[] {
  return items.map((it) => {
    if (typeof it !== "object" || !("text" in it)) return it;
    return {
      ...it,
      children: it.children ? wrapMenu(it.children, close) : undefined,
      action: it.action
        ? async () => {
            close();
            await it.action!();
          }
        : undefined,
    };
  });
}

function BranchesPopup({ close, height }: { close: () => void; height: number }) {
  const branches = useApp((s) => s.branches);
  const status = useApp((s) => s.status);
  const [query, setQuery] = useState("");
  const [hl, setHl] = useState(-1);
  const [recent, setRecent] = useState<string[]>([]);
  const [favs, setFavs] = useState<Set<string>>(loadFavs);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef(0);

  useEffect(() => {
    let dead = false;
    repo()
      .headMoves()
      .then((moves) => {
        const seen: string[] = [];
        for (const l of moves) {
          const m = /^checkout: moving from (.+) to (.+)$/.exec(l);
          if (!m) continue;
          for (const n of [m[2], m[1]]) if (!seen.includes(n)) seen.push(n);
        }
        if (!dead) setRecent(seen);
      })
      .catch(() => {});
    return () => {
      dead = true;
    };
  }, []);

  // keep typing going to the search field even after a submenu stole the focus
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (document.querySelector(".menu")) return;
      if (document.activeElement !== inputRef.current) inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const toggleFav = (b: Branch) => {
    const n = new Set(favs);
    if (n.has(b.fullName)) n.delete(b.fullName);
    else n.add(b.fullName);
    setFavs(n);
    try {
      localStorage.setItem(favKey(), JSON.stringify([...n]));
    } catch {
      /* ignore */
    }
  };

  const rows = useMemo<Row[]>(() => {
    const q = query.trim().toLowerCase();
    const match = (s: string) => !q || s.toLowerCase().includes(q);
    const out: Row[] = [];
    const op = status?.operation ?? null;
    const act = (text: string, run: () => void, icon?: string, shortcut?: string): Row => ({ k: "action", text, run, icon, shortcut });
    const top: Row[] = [
      act("Update Project", () => actions.updateProject(), "update", "Ctrl+T"),
      act("Commit...", () => actions.commitDialog(), "commit", "Ctrl+K"),
      act("Push...", () => actions.pushDialog(), "push", "Ctrl+Shift+K"),
    ];
    const second: Row[] = [];
    if (op === "rebase") second.push(act("Abort Rebase", () => actions.abortOperation()), act("Continue Rebase", () => actions.continueOperation()), act("Skip Commit", () => actions.skipRebase()));
    if (op === "merge") second.push(act("Abort Merge", () => actions.abortOperation()));
    if (op === "cherry-pick") second.push(act("Abort Cherry-Pick", () => actions.abortOperation()), act("Continue Cherry-Pick", () => actions.continueOperation()));
    if (op === "revert") second.push(act("Abort Revert", () => actions.abortOperation()));
    second.push(act("New Branch...", () => actions.newBranchDialog(), "add", "Ctrl+Alt+N"), act("Checkout Tag or Revision...", () => actions.checkoutTagOrRevisionDialog()));
    const top2 = top.filter((r) => r.k === "action" && match(r.text));
    const sec2 = second.filter((r) => r.k === "action" && match(r.text));
    out.push(...top2);
    if (top2.length && sec2.length) out.push({ k: "sep" });
    out.push(...sec2);

    const cap = q ? 1000 : 300;
    const locals = branches.filter((b) => b.type === "local" && match(b.name));
    const byName = new Map(branches.filter((b) => b.type === "local").map((b) => [b.name, b]));
    const recents = recent
      .map((n) => byName.get(n))
      .filter((b): b is Branch => !!b && !b.current && match(b.name))
      .slice(0, 5);
    const section = (title: string) => {
      if (out.length && out[out.length - 1].k !== "sep") out.push({ k: "sep" });
      out.push({ k: "header", text: title });
    };
    if (recents.length) {
      section("Recent");
      for (const b of recents) out.push({ k: "branch", b, label: b.name, indent: 0, section: "recent" });
    }
    if (locals.length) {
      section("Local");
      const sorted = [...locals].sort((a, b) => Number(favs.has(b.fullName)) - Number(favs.has(a.fullName)) || Number(b.current) - Number(a.current) || a.name.localeCompare(b.name));
      for (const b of sorted.slice(0, cap)) out.push({ k: "branch", b, label: b.name, indent: 0, section: "local" });
    }
    const remotes = branches.filter((b) => b.type === "remote" && match(b.name));
    if (remotes.length) {
      section("Remote");
      const groups = new Map<string, Branch[]>();
      for (const b of remotes) groups.set(b.remote ?? "", [...(groups.get(b.remote ?? "") ?? []), b]);
      for (const [rem, list] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
        out.push({ k: "remote", text: rem });
        const sorted = [...list].sort((a, b) => Number(favs.has(b.fullName)) - Number(favs.has(a.fullName)) || a.name.localeCompare(b.name));
        for (const b of sorted.slice(0, cap)) out.push({ k: "branch", b, label: b.name.slice(rem.length + 1), indent: 1, section: "remote" });
      }
    }
    const tags = branches.filter((b) => b.type === "tag" && match(b.name)).sort((a, b) => b.time - a.time);
    if (tags.length) {
      section("Tags");
      for (const b of tags.slice(0, cap)) out.push({ k: "branch", b, label: b.name, indent: 0, section: "tag" });
    }
    return out;
  }, [query, branches, status?.operation, recent, favs]);

  const firstSel = rows.findIndex(selectable);
  const cur = selectable(rows[hl]) ? hl : firstSel;

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${cur}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cur]);

  const step = (d: number) => {
    let i = cur;
    for (let n = 0; n < rows.length; n++) {
      i = i + d;
      if (i < 0 || i >= rows.length) return;
      if (selectable(rows[i])) {
        setHl(i);
        return;
      }
    }
  };

  const openSub = (b: Branch, rowEl: Element | null | undefined) => {
    window.clearTimeout(hoverTimer.current);
    const r = rowEl?.getBoundingClientRect();
    if (!r) return;
    const items = wrapMenu([{ header: b.name }, ...refMenu(b)], close);
    showMenu(r.right - 4, r.top - 6, items, { minWidth: 260 });
  };
  const rowEl = (i: number) => listRef.current?.querySelector(`[data-i="${i}"]`);

  const activate = (i: number) => {
    const r = rows[i];
    if (!r) return;
    if (r.k === "action") {
      close();
      r.run();
    } else if (r.k === "branch") openSub(r.b, rowEl(i));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") step(1);
    else if (e.key === "ArrowUp") step(-1);
    else if (e.key === "Enter") activate(cur);
    else if (e.key === "ArrowRight") {
      const r = rows[cur];
      if (r?.k === "branch" && (inputRef.current?.selectionStart ?? 0) >= query.length) activate(cur);
      else return;
    } else if (e.key === " " && !query) {
      const r = rows[cur];
      if (r?.k === "branch") toggleFav(r.b);
      else return;
    } else if (e.key === "PageDown") step(8);
    else if (e.key === "PageUp") step(-8);
    else return;
    e.preventDefault();
  };

  const fetchAll = () => {
    actions.fetch();
  };

  return (
    <div className="bpop" style={{ width: POPUP_W, height }} onKeyDown={onKeyDown}>
      <div className="bsearch">
        <Icon name="search" />
        <input ref={inputRef} autoFocus role="combobox" aria-expanded aria-controls="branches-list" aria-activedescendant={cur >= 0 ? `branches-${cur}` : undefined} className="bsearch-input" placeholder="Search" value={query} onChange={(e) => { setQuery(e.target.value); setHl(-1); }} />
        <button className="tbtn" title="Fetch" onClick={fetchAll}>
          <Icon name="fetch" />
        </button>
      </div>
      <div className="blist" ref={listRef} role="listbox" aria-label="Branches and actions" id="branches-list">
        {rows.map((r, i) => {
          if (r.k === "sep") return <div key={i} className="bsep" />;
          if (r.k === "header") return <div key={i} className="bhead">{r.text}</div>;
          if (r.k === "remote")
            return (
              <div key={i} className="bremote">
                <Icon name="folder" /> {r.text}
              </div>
            );
          if (r.k === "action")
            return (
              <div key={i} data-i={i} id={`branches-${i}`} {...option(cur === i)} className={"brow" + (cur === i ? " hl" : "")} onMouseMove={() => cur !== i && setHl(i)} onClick={() => activate(i)}>
                <span className="bicon">{r.icon && <Icon name={r.icon} />}</span>
                <span className="grow ellipsis">{r.text}</span>
                {r.shortcut && <span className="dim">{keyLabel(r.shortcut)}</span>}
              </div>
            );
          const b = r.b;
          const fav = favs.has(b.fullName);
          return (
            <div
              key={i}
              data-i={i}
              id={`branches-${i}`}
              {...option(cur === i)}
              className={"brow" + (cur === i ? " hl" : "") + (b.current ? " current" : "")}
              style={{ paddingLeft: 10 + r.indent * 18 }}
              onMouseEnter={(e) => {
                setHl(i);
                window.clearTimeout(hoverTimer.current);
                const el = e.currentTarget;
                hoverTimer.current = window.setTimeout(() => openSub(b, el), 450);
              }}
              onMouseLeave={() => window.clearTimeout(hoverTimer.current)}
              onClick={() => activate(i)}
            >
              <span className="bicon">
                <Icon name={b.type === "tag" ? "tag" : "branch"} />
              </span>
              <span className="grow ellipsis" style={b.current ? { fontWeight: 600 } : undefined}>
                {r.label}
              </span>
              {b.type === "local" && b.behind > 0 && <span style={{ color: "var(--link)" }} title={`${b.behind} incoming`}>↓{b.behind}</span>}
              {b.type === "local" && b.ahead > 0 && <span style={{ color: "var(--success)" }} title={`${b.ahead} outgoing`}>↑{b.ahead}</span>}
              <span
                className={"bstar" + (fav ? " on" : "")}
                title={fav ? "Unmark As Favorite" : "Mark As Favorite"}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFav(b);
                }}
              >
                <Icon name={fav ? "starFilled" : "star"} />
              </span>
              <span className="msub">▶</span>
            </div>
          );
        })}
        {rows.length === 0 && <div className="empty-text">Nothing found</div>}
      </div>
    </div>
  );
}
