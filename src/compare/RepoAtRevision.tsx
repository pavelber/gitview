// "Show Repository at Revision": read-only file tree of a commit.
import React, { useEffect, useMemo, useState } from "react";
import { repo } from "../store";
import { WORKING } from "../git/repo";
import { openCustomTab, openDiff, openFileRevision } from "../workbench";
import { actions } from "../actions/gitActions";
import { Tree, type TreeNode } from "../ui/Tree";
import { fileIcon } from "../ui/fileIcons";
import { showContextMenu } from "../ui/overlays";
import { shortHash } from "../util/format";

export function showRepositoryAtRevision(hash: string): void {
  openCustomTab(`repo-at:${hash}`, `${repo().name} @ ${shortHash(hash)}`, () => <RepoAtRevision key={hash} hash={hash} />, "folder");
}

function buildTree(paths: string[]): TreeNode<string>[] {
  interface D {
    dirs: Map<string, D>;
    files: string[];
  }
  const root: D = { dirs: new Map(), files: [] };
  for (const p of paths) {
    const parts = p.split("/");
    let d = root;
    for (let i = 0; i < parts.length - 1; i++) {
      let n = d.dirs.get(parts[i]);
      if (!n) d.dirs.set(parts[i], (n = { dirs: new Map(), files: [] }));
      d = n;
    }
    d.files.push(p);
  }
  const conv = (d: D, prefix: string): TreeNode<string>[] => {
    const out: TreeNode<string>[] = [];
    for (const [name, sub] of [...d.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
      let s = sub,
        label = name,
        path = prefix + name;
      while (s.files.length === 0 && s.dirs.size === 1) {
        const [n2, s2] = [...s.dirs][0];
        label += "/" + n2;
        path += "/" + n2;
        s = s2;
      }
      out.push({ id: "dir:" + path, label, icon: "folder", children: conv(s, path + "/") });
    }
    for (const f of d.files.sort((a, b) => a.localeCompare(b))) out.push({ id: f, label: f.split("/").pop()!, icon: fileIcon(f), data: f });
    return out;
  };
  return conv(root, "");
}

function RepoAtRevision({ hash }: { hash: string }) {
  const [paths, setPaths] = useState<string[] | null>(null);
  const [subject, setSubject] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let dead = false;
    repo().lsTree(hash).then((p) => !dead && setPaths(p)).catch((e) => !dead && (setError(String(e?.message || e)), setPaths([])));
    repo().commitDetails(hash).then((d) => !dead && setSubject(d.subject)).catch(() => {});
    return () => {
      dead = true;
    };
  }, [hash]);
  const nodes = useMemo(() => buildTree(paths ?? []), [paths]);
  return (
    <div className="col grow" style={{ height: "100%" }}>
      <div className="cmp-title">
        Repository at revision <b>{shortHash(hash)}</b> {subject && <span className="dim">{subject}</span>} {paths && <span className="badge">{paths.length} files</span>}
      </div>
      <Tree
        nodes={nodes}
        stateKey={"repo-at:" + hash}
        defaultCollapsed={(n) => !!n.children}
        emptyText={paths === null ? "Loading..." : error || "Empty tree"}
        onOpen={(n) => n.data && openFileRevision(n.data, hash)}
        onContextMenu={(e, ns) => {
          const files = ns.map((n) => n.data).filter((x): x is string => !!x);
          if (!files.length) return;
          showContextMenu(e, [
            { text: "Open", action: () => openFileRevision(files[0], hash) },
            { text: "Compare with Local", icon: "diff", action: () => openDiff([{ title: files[0], left: { rev: hash, path: files[0], label: shortHash(hash) }, right: { rev: WORKING, path: files[0] } }], 0) },
            { text: "Get", icon: "general/download", action: () => actions.getFromRevision(files, hash) },
          ]);
        }}
      />
    </div>
  );
}
