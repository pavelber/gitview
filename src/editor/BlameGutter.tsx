// "Annotate with Git Blame" gutter shown to the left of the editor, like JetBrains.
import { stored } from "../util/stored";
import React, { useEffect, useMemo, useState } from "react";
import { monaco } from "./monaco";
import { repo, useApp } from "../store";
import type { BlameResult } from "../git/types";
import { backend } from "../backend";
import { diffLines, splitLines } from "../util/diff";
import { showContextMenu, notify, type MenuItem } from "../ui/overlays";
import { emit, openDiff, selectInLog } from "../workbench";
import { buildMenu } from "../actions/registry";
import { formatDate } from "../util/format";

const UNCOMMITTED = "0000000000000000000000000000000000000000";

interface Opts {
  author: boolean;
  date: boolean;
  hash: boolean;
}

export function BlameGutter({ editor, path, rev, onClose }: { editor: monaco.editor.IStandaloneCodeEditor; path: string; rev?: string; onClose: () => void }) {
  const [blame, setBlame] = useState<BlameResult | null>(null);
  const [baseLines, setBaseLines] = useState<string[]>([]);
  const [modelVersion, setModelVersion] = useState(0);
  const [, setScrollTick] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const [opts, setOpts] = useState<Opts>(() => stored("blame.opts", { author: true, date: true, hash: false }));
  const refsVersion = useApp((s) => s.refsVersion);

  useEffect(() => {
    localStorage.setItem("blame.opts", JSON.stringify(opts));
  }, [opts]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const b = await repo().blame(path, rev);
        const text = rev ? (await repo().fileAt(rev, path)).content : (await backend.readTextFile(repo().abs(path))).content;
        if (cancelled) return;
        setBlame(b);
        setBaseLines(splitLines(text));
      } catch (e: any) {
        notify({ type: "error", title: "Annotate failed", message: e.message });
        onClose();
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, rev, refsVersion]);

  useEffect(() => {
    const subs = [
      editor.onDidScrollChange(() => setScrollTick((t) => t + 1)),
      editor.onDidLayoutChange(() => setScrollTick((t) => t + 1)),
      editor.getModel()!.onDidChangeContent(() => setModelVersion((v) => v + 1)),
    ];
    return () => subs.forEach((s) => s.dispose());
  }, [editor]);

  // Map current model lines -> blame entries (handles unsaved edits).
  const lineMap = useMemo(() => {
    if (!blame) return [];
    const cur = editor.getModel()!.getLinesContent();
    const byLine: (string | null)[] = [];
    blame.lines.forEach((l) => (byLine[l.line - 1] = l.hash));
    const map: (string | null)[] = new Array(cur.length).fill(null);
    const hunks = diffLines(baseLines, cur);
    let a = 0,
      b = 0;
    for (const h of [...hunks, { aStart: baseLines.length, aLen: 0, bStart: cur.length, bLen: 0 }]) {
      while (a < h.aStart && b < h.bStart) map[b++] = byLine[a++] ?? null;
      a = h.aStart + h.aLen;
      b = h.bStart + h.bLen;
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blame, baseLines, modelVersion, editor]);

  // Color by age: newer commits get a stronger tint (JetBrains "annotation" gradient).
  const shade = useMemo(() => {
    const m = new Map<string, number>();
    if (!blame) return m;
    const sorted = Object.values(blame.commits)
      .filter((c) => c.hash !== UNCOMMITTED)
      .sort((x, y) => (y.time ?? 0) - (x.time ?? 0));
    sorted.forEach((c, i) => m.set(c.hash, Math.max(0, 1 - i / Math.max(8, sorted.length))));
    return m;
  }, [blame]);

  if (!blame) return <div style={{ width: 160, background: "var(--bg)" }} className="dim" />;

  const lineHeight = editor.getOption(monaco.editor.EditorOption.lineHeight);
  const scrollTop = editor.getScrollTop();
  const ranges = editor.getVisibleRanges();
  const rows: React.ReactNode[] = [];
  let prevHash: string | null = null;
  for (const r of ranges) {
    for (let ln = Math.max(1, r.startLineNumber - 1); ln <= r.endLineNumber + 1; ln++) {
      if (ln > lineMap.length) break;
      const hash = lineMap[ln - 1];
      const top = editor.getTopForLineNumber(ln) - scrollTop;
      const c = hash ? blame.commits[hash] : null;
      const same = hash === prevHash && ln !== r.startLineNumber;
      prevHash = hash;
      const s = hash ? shade.get(hash) ?? 0 : 0;
      const uncommitted = !hash || hash === UNCOMMITTED;
      const text = uncommitted ? "" : [opts.date && formatDate(c?.time ?? 0, true), opts.author && shortName(c?.author || ""), opts.hash && hash!.slice(0, 8)].filter(Boolean).join(" ");
      rows.push(
        <div
          key={ln}
          className="blame-row"
          style={{
            top,
            height: lineHeight,
            lineHeight: lineHeight + "px",
            background: uncommitted ? "transparent" : `rgba(80,110,160,${0.06 + s * 0.22})`,
            color: hover && hover === hash ? "var(--link)" : same ? "transparent" : undefined,
            fontWeight: hover && hover === hash ? 600 : undefined,
          }}
          title={c && !uncommitted ? `${hash!.slice(0, 10)}  ${c.author}  ${new Date((c.time ?? 0) * 1000).toLocaleString()}\n\n${c.summary ?? ""}` : undefined}
          onMouseEnter={() => setHover(hash)}
          onMouseLeave={() => setHover(null)}
          onClick={() => !uncommitted && hash && selectInLog(hash)}
          onContextMenu={(e) => showContextMenu(e, menu(hash, c))}
        >
          {text}
        </div>,
      );
    }
  }

  function menu(hash: string | null, c: any): MenuItem[] {
    const real = hash && hash !== UNCOMMITTED;
    return [
      {
        text: "Show Diff",
        disabled: !real,
        action: () =>
          openDiff([
            {
              title: c.filename || path,
              left: { rev: c.previous ? c.previous : "<empty>", path: c.prevPath || c.filename || path, label: c.previous?.slice(0, 8) },
              right: { rev: hash!, path: c.filename || path, label: hash!.slice(0, 8) },
            },
          ]),
      },
      { text: "Select in Git Log", disabled: !real, action: () => selectInLog(hash!) },
      { text: "Copy Revision Number", disabled: !real, action: () => navigator.clipboard.writeText(hash!) },
      "-",
      { text: "Annotate Revision", disabled: !real, action: () => emit("editor:annotate-revision", { path: c.filename || path, rev: hash }) },
      { text: "Annotate Previous Revision", disabled: !real || !c?.previous, action: () => emit("editor:annotate-revision", { path: c.prevPath || path, rev: c.previous }) },
      "-",
      {
        text: "View",
        children: [
          { text: "Author", checked: opts.author, action: () => setOpts({ ...opts, author: !opts.author }) },
          { text: "Date", checked: opts.date, action: () => setOpts({ ...opts, date: !opts.date }) },
          { text: "Commit", checked: opts.hash, action: () => setOpts({ ...opts, hash: !opts.hash }) },
        ],
      },
      ...buildMenu("blame.gutter", { path, hash, commit: c }),
      "-",
      { text: "Close Annotations", action: onClose },
    ];
  }

  const width = 8 + (opts.date ? 70 : 0) + (opts.author ? 110 : 0) + (opts.hash ? 70 : 0);
  return (
    <div className="blame-gutter" style={{ width }}>
      {rows}
    </div>
  );
}

function shortName(name: string) {
  return name.length > 16 ? name.slice(0, 15) + "…" : name;
}
