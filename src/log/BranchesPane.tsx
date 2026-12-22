// Branches pane (left tree of the Log): HEAD, Local, Remote, Tags with favorites and incoming/outgoing arrows.
import { isKey, withKeys } from "../system/keys";
import React, { useEffect, useMemo, useState } from "react";
import { Tree, type TreeNode } from "../ui/Tree";
import { Icon } from "../ui/Icon";
import { confirmDialog, inputDialog, showContextMenu, showMenu, type MenuItem } from "../ui/overlays";
import { actions } from "../actions/gitActions";
import { currentBranch, getState, repo, runTask, useApp } from "../store";
import type { Branch } from "../git/types";
import { loadFavorites, saveFavorites, type LogSettings } from "./common";
import { deleteRefs, refMenu } from "./refMenu";

interface NodeData {
  kind: "head" | "branch" | "group" | "remote";
  branch?: Branch;
  remote?: string;
}

const isDefaultFav = (b: Branch) => (b.type === "local" && /^(main|master)$/.test(b.name)) || (b.type === "remote" && /\/(main|master)$/.test(b.name));

interface Props {
  settings: LogSettings;
  update: (p: Partial<LogSettings>) => void;
  onFilter: (branches: string[]) => void;
  onNavigate: (b: Branch) => void;
  onHide: () => void;
}

export function BranchesPane({ settings, update, onFilter, onNavigate, onHide }: Props) {
  const branches = useApp((s) => s.branches);
  const remotes = useApp((s) => s.remotes);
  const status = useApp((s) => s.status);
  const user = useApp((s) => s.user);
  const [favs, setFavs] = useState<string[] | null>(loadFavorites);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [mode, setMode] = useState<{ n: number; collapse: boolean | null }>({ n: 0, collapse: null });
  const [myOnly, setMyOnly] = useState(false);
  const [myRefs, setMyRefs] = useState<Set<string> | null>(null);

  const isFav = (b: Branch) => (favs ? favs.includes(b.fullName) : isDefaultFav(b));
  const setFav = (bs: Branch[], on: boolean) => {
    const cur = new Set(favs ?? branches.filter(isDefaultFav).map((b) => b.fullName));
    for (const b of bs) on ? cur.add(b.fullName) : cur.delete(b.fullName);
    const arr = [...cur];
    saveFavorites(arr);
    setFavs(arr);
  };

  useEffect(() => {
    if (!myOnly) return;
    let dead = false;
    repo()
      .q(["for-each-ref", "--format=%(refname)%1f%(authoremail)", "refs/heads", "refs/remotes"], { allowFail: true })
      .then((r) => {
        if (dead) return;
        const set = new Set<string>();
        const em = user.email.toLowerCase();
        for (const l of r.stdout.split("\n")) {
          const [ref, mail] = l.split("\x1f");
          if (ref && mail && mail.replace(/[<>]/g, "").toLowerCase() === em) set.add(ref);
        }
        setMyRefs(set);
      });
    return () => {
      dead = true;
    };
  }, [myOnly, branches, user.email]);

  const cur = branches.find((b) => b.type === "local" && b.current);

  const nodes = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (b: Branch) => (!q || b.name.toLowerCase().includes(q)) && (!myOnly || b.type === "tag" || !myRefs || myRefs.has(b.fullName));
    const sortFn = (a: Branch, b: Branch) => Number(isFav(b)) - Number(isFav(a)) || a.name.localeCompare(b.name);

    const leaf = (b: Branch, display: string, idp: string): TreeNode<NodeData> => {
      const fav = isFav(b);
      const right =
        b.type === "local" && (b.ahead || b.behind) ? (
          <span className="br-arrows">
            {b.behind > 0 && <span className="in">{"↓"}{b.behind}</span>}
            {b.ahead > 0 && <span className="out">{"↑"}{b.ahead}</span>}
          </span>
        ) : undefined;
      return {
        id: idp + b.fullName,
        label: display,
        icon: fav ? <Icon name="starFilled" /> : <Icon name={b.type === "tag" ? "tag" : "branch"} />,
        bold: b.current,
        right,
        data: { kind: "branch", branch: b },
      };
    };

    const group = (list: Branch[], idp: string, strip: (b: Branch) => string): TreeNode<NodeData>[] => {
      const items = list.filter(match).sort(sortFn);
      if (!settings.groupByDir) return items.map((b) => leaf(b, strip(b), idp));
      const root: TreeNode<NodeData>[] = [];
      const dirs = new Map<string, TreeNode<NodeData>>();
      for (const b of items) {
        const parts = strip(b).split("/");
        let siblings = root;
        let path = "";
        for (let i = 0; i < parts.length - 1; i++) {
          path += (path ? "/" : "") + parts[i];
          let d = dirs.get(idp + path);
          if (!d) {
            d = { id: idp + "dir:" + path, label: parts[i], icon: "folder", children: [], data: { kind: "group" } };
            dirs.set(idp + path, d);
            siblings.push(d);
          }
          siblings = d.children!;
        }
        siblings.push(leaf(b, parts[parts.length - 1], idp));
      }
      // directories after favorites/branches like JetBrains: keep directories first
      const order = (ns: TreeNode<NodeData>[]) => {
        ns.sort((a, b) => Number(!!b.children) - Number(!!a.children));
        ns.forEach((n) => n.children && order(n.children));
      };
      order(root);
      return root;
    };

    const out: TreeNode<NodeData>[] = [];
    out.push({
      id: "HEAD",
      label: status?.branch ? `HEAD (Current Branch)` : "HEAD (Detached)",
      icon: "branch",
      hint: status?.branch ?? status?.oid?.slice(0, 8),
      data: { kind: "head", branch: cur },
    });
    const locals = branches.filter((b) => b.type === "local");
    const localNodes = group(locals, "L:", (b) => b.name);
    out.push({ id: "local", label: "Local", icon: "folder", children: localNodes, data: { kind: "group" } });

    const remoteNames = [...new Set([...remotes.map((r) => r.name), ...branches.filter((b) => b.type === "remote").map((b) => b.remote!)])];
    const remoteNodes: TreeNode<NodeData>[] = remoteNames.map((rn) => ({
      id: "R:" + rn,
      label: rn,
      icon: "folder",
      data: { kind: "remote", remote: rn },
      children: group(
        branches.filter((b) => b.type === "remote" && b.remote === rn),
        "R:" + rn + ":",
        (b) => b.name.slice(rn.length + 1),
      ),
    }));
    out.push({ id: "remote", label: "Remote", icon: "folder", children: remoteNodes, data: { kind: "group" } });
    if (settings.showTags) {
      out.push({ id: "tags", label: "Tags", icon: "folder", children: group(branches.filter((b) => b.type === "tag"), "T:", (b) => b.name), data: { kind: "group" } });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branches, remotes, status, query, settings.groupByDir, settings.showTags, favs, myOnly, myRefs]);

  const dataOf = (ns: TreeNode<NodeData>[]) => ns.map((n) => n.data!);
  const selBranches = (ns: TreeNode<NodeData>[]) => dataOf(ns).filter((d) => d.kind === "branch").map((d) => d.branch!);
  const selected = useMemo(() => {
    const out: TreeNode<NodeData>[] = [];
    const walk = (ns: TreeNode<NodeData>[]) =>
      ns.forEach((n) => {
        if (sel.includes(n.id)) out.push(n);
        if (n.children) walk(n.children);
      });
    walk(nodes);
    return out;
  }, [nodes, sel]);
  const sBranches = selBranches(selected);

  const onSelection = (ids: string[], ns: TreeNode<NodeData>[]) => {
    setSel(ids);
    const bs = selBranches(ns);
    const head = ns.find((n) => n.data?.kind === "head");
    if (settings.clickAction === "navigate") {
      if (bs.length === 1 && ns.length === 1) onNavigate(bs[0]);
      return;
    }
    if (head && ns.length === 1) onFilter(["HEAD"]);
    else if (bs.length && bs.length === ns.length) onFilter(bs.map((b) => b.name));
  };

  const menuFor = (ns: TreeNode<NodeData>[]): MenuItem[] => {
    const ds = dataOf(ns);
    const curName = currentBranch() ?? "HEAD";
    const head = ds.find((d) => d.kind === "head");
    const bs = ds.filter((d) => d.kind === "branch").map((d) => d.branch!);
    const remoteNodes = ds.filter((d) => d.kind === "remote");
    const items: MenuItem[] = [];

    if (ds.length === 1 && ds[0].kind === "head") {
      if (cur) return refMenu(cur);
      return [{ text: "New Branch from HEAD...", action: () => actions.newBranchDialog("HEAD") }];
    }
    if (ds.length === 1 && bs.length === 1) return refMenu(bs[0]);
    if (head && bs.length === 1 && ds.length === 2) {
      return [
        { text: "Compare Branches", action: () => actions.compareWithCurrent(bs[0]) },
        { text: "Show Files Diff", action: () => actions.showDiffWithWorkingTree(bs[0].name) },
      ];
    }
    const locals = bs.filter((b) => b.type === "local");
    if (bs.length > 1 && locals.length === bs.length) {
      items.push({ text: "Compare Branches", disabled: bs.length !== 2, action: () => actions.compareWithCurrent(bs[0]) });
      items.push({ text: "Show Files Diff", disabled: bs.length !== 2, action: () => actions.showDiffWithWorkingTree(bs[0].name) });
      items.push({ text: "Update Selected", action: () => actions.updateBranches(locals) });
      items.push({ text: "Delete Branches", disabled: locals.some((b) => b.current), action: () => deleteRefs(locals) });
      return items;
    }
    if (bs.length > 1) {
      items.push({ text: "Delete Branches", disabled: bs.some((b) => b.current), action: () => deleteRefs(bs) });
      return items;
    }
    if (remoteNodes.length && remoteNodes.length === ds.length) {
      if (remoteNodes.length === 1) {
        const rn = remoteNodes[0].remote!;
        items.push({ text: "Edit Remote", action: () => editRemote(rn) });
        items.push({ text: "Remove Remote", action: () => removeRemotes([rn]) });
      } else items.push({ text: "Remove Remotes", action: () => removeRemotes(remoteNodes.map((d) => d.remote!)) });
      return items;
    }
    void curName;
    return items;
  };

  const doDelete = () => {
    const bs = sBranches.filter((b) => !b.current);
    if (bs.length) deleteRefs(bs);
  };

  const onKey = (e: React.KeyboardEvent, ns: TreeNode<NodeData>[]) => {
    const bs = selBranches(ns);
    if (isKey(e, "Delete") && bs.length) {
      doDelete();
      e.preventDefault();
    } else if (e.key === "F2" && bs.length === 1 && bs[0].type === "local") {
      actions.renameBranch(bs[0]);
      e.preventDefault();
    } else if (e.key === "F1" && e.altKey && bs.length === 1) {
      onNavigate(bs[0]);
      e.preventDefault();
    } else if (isKey(e, "Ctrl+Alt+N")) {
      actions.newBranchDialog(bs[0]?.name);
      e.preventDefault();
    }
  };

  const gear = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    showMenu(r.left, r.bottom, [
      { header: "On Single Click" },
      { text: "Update Branch Filter", checked: settings.clickAction === "filter", action: () => update({ clickAction: "filter" }) },
      { text: "Navigate Log to Branch Head", checked: settings.clickAction === "navigate", action: () => update({ clickAction: "navigate" }) },
      "-",
      { text: "Group by Directory", icon: "groupByDirectory", checked: settings.groupByDir, action: () => update({ groupByDir: !settings.groupByDir }) },
      { text: "Show Tags", checked: settings.showTags, action: () => update({ showTags: !settings.showTags }) },
    ]);
  };

  const favState = sBranches.length > 0 && sBranches.every(isFav);
  const onlyLocals = sBranches.length > 0 && sBranches.every((b) => b.type === "local");
  const deletable = sBranches.length > 0 && sBranches.every((b) => !b.current);
  const single = sBranches.length === 1 ? sBranches[0] : null;

  return (
    <div className="log-branches">
      <div className="toolbar vertical">
        <button className="tbtn" title="Hide Git Branches" onClick={onHide}>
          <Icon name="general/chevronLeft" />
        </button>
        <div className="tsep" />
        <button className="tbtn" title={withKeys("New Branch (Ctrl+Alt+N)")} onClick={() => actions.newBranchDialog(single?.name)}>
          <Icon name="add" />
        </button>
        <button className="tbtn" title="Update Selected" disabled={!onlyLocals} onClick={() => actions.updateBranches(sBranches)}>
          <Icon name="update" />
        </button>
        <button className="tbtn" title={sBranches.length > 1 ? "Delete Branches" : "Delete Branch"} disabled={!deletable} onClick={doDelete}>
          <Icon name="general/remove" />
        </button>
        <button className="tbtn" title="Compare with Current" disabled={!single || single.current} onClick={() => single && actions.compareWithCurrent(single)}>
          <Icon name="diff" />
        </button>
        <button className={"tbtn" + (myOnly ? " on" : "")} title="Show My Branches" onClick={() => setMyOnly(!myOnly)}>
          <Icon name="search" />
        </button>
        <button className="tbtn" title="Fetch All Remotes" onClick={() => actions.fetch()}>
          <Icon name="fetch" />
        </button>
        <button className="tbtn" title={favState ? "Unmark as Favorite" : "Mark as Favorite"} disabled={!sBranches.length} onClick={() => setFav(sBranches, !favState)}>
          <Icon name={favState ? "starFilled" : "star"} />
        </button>
        <button className="tbtn" title={withKeys("Navigate Log to Selected Branch Head (Alt+F1)")} disabled={!single} onClick={() => single && onNavigate(single)}>
          <Icon name="locate" />
        </button>
        <div className="tsep" />
        <button className="tbtn" title="Branches Pane Settings" onClick={gear}>
          <Icon name="settings" />
        </button>
        <button className="tbtn" title="Expand All" onClick={() => setMode((m) => ({ n: m.n + 1, collapse: false }))}>
          <Icon name="expandAll" />
        </button>
        <button className="tbtn" title="Collapse All" onClick={() => setMode((m) => ({ n: m.n + 1, collapse: true }))}>
          <Icon name="collapseAll" />
        </button>
      </div>
      <div className="log-branches-main">
        <div className="log-branches-search">
          <input className="input" placeholder="Search branches" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <Tree<NodeData>
          key={mode.n}
          nodes={nodes}
          selection={sel}
          onSelectionChange={onSelection}
          onOpen={(n) => {
            const b = n.data?.branch;
            if (n.data?.kind === "branch" && b && !b.current) actions.checkout(b);
          }}
          onKeyDown={onKey}
          onContextMenu={(e, ns) => {
            const items = menuFor(ns);
            if (items.length) showContextMenu(e, items);
            else e.preventDefault();
          }}
          defaultCollapsed={(n) => (mode.collapse != null ? (n.children ? mode.collapse : false) : !query && n.id === "tags")}
          rowHeight={24}
          emptyText="No branches"
        />
      </div>
    </div>
  );
}

async function removeRemotes(names: string[]) {
  if (!(await confirmDialog("Remove Remote", `Remove remote${names.length > 1 ? "s" : ""} ${names.map((n) => `'${n}'`).join(", ")}?`, "Remove"))) return;
  await runTask("Removing remote", async () => {
    for (const n of names) await repo().run(["remote", "remove", n]);
  });
}

async function editRemote(name: string) {
  const r = getState().remotes.find((x) => x.name === name);
  const url = await inputDialog("Edit Remote", `URL of remote '${name}':`, r?.fetchUrl ?? "");
  if (!url) return;
  await runTask("Updating remote", async () => {
    await repo().run(["remote", "set-url", name, url.trim()]);
  });
}
