// JetBrains-style diff viewer tab (Monaco diff editor).
// Toolbar: prev/next difference (Shift+F7/F7), prev/next file (Alt+Shift+Left/Right), viewer mode,
// whitespace mode, collapse unchanged, jump to source (F4).
import React, { useEffect, useRef, useState } from "react";
import { monaco, languageFor, EDITOR_OPTIONS } from "./monaco";
import { repo } from "../store";
import { WORKING } from "../git/repo";
import { backend } from "../backend";
import { openFile, updateDiffIndex, type DiffRequest } from "../workbench";
import { showMenu } from "../ui/overlays";
import { Icon } from "../ui/Icon";

type Ws = "none" | "trim";
interface Prefs {
  sideBySide: boolean;
  ws: Ws;
  collapse: boolean;
}
const loadPrefs = (): Prefs => ({ sideBySide: true, ws: "none", collapse: false, ...JSON.parse(localStorage.getItem("diff.prefs") || "{}") });

let modelSeq = 0;

export function DiffViewer({ tabId, chain, index }: { tabId: string; chain: DiffRequest[]; index: number }) {
  const host = useRef<HTMLDivElement>(null);
  const edRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [info, setInfo] = useState<{ binary?: boolean; identical?: boolean; changes: number; error?: string }>({ changes: 0 });
  const req = chain[index];

  useEffect(() => {
    localStorage.setItem("diff.prefs", JSON.stringify(prefs));
    edRef.current?.updateOptions({
      renderSideBySide: prefs.sideBySide,
      ignoreTrimWhitespace: prefs.ws === "trim",
      hideUnchangedRegions: { enabled: prefs.collapse, contextLineCount: 3, minimumLineCount: 5, revealLineCount: 20 },
    });
  }, [prefs]);

  useEffect(() => {
    const ed = monaco.editor.createDiffEditor(host.current!, {
      ...EDITOR_OPTIONS,
      renderSideBySide: prefs.sideBySide,
      ignoreTrimWhitespace: prefs.ws === "trim",
      hideUnchangedRegions: { enabled: prefs.collapse, contextLineCount: 3, minimumLineCount: 5, revealLineCount: 20 },
      renderOverviewRuler: true,
      enableSplitViewResizing: true,
      useInlineViewWhenSpaceIsLimited: false,
      renderMarginRevertIcon: false,
      diffAlgorithm: "advanced",
      originalEditable: false,
      readOnly: false,
      renderIndicators: false,
    });
    edRef.current = ed;
    const sub = ed.onDidUpdateDiff(() => setInfo((i) => ({ ...i, changes: ed.getLineChanges()?.length ?? 0, identical: (ed.getLineChanges()?.length ?? 0) === 0 })));
    return () => {
      sub.dispose();
      const m = ed.getModel();
      ed.dispose();
      m?.original.dispose();
      m?.modified.dispose();
      edRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // load contents
  useEffect(() => {
    let cancelled = false;
    const saveSubs: monaco.IDisposable[] = [];
    (async () => {
      setInfo({ changes: 0 });
      try {
        const [l, r] = await Promise.all([repo().fileAt(req.left.rev, req.left.path), repo().fileAt(req.right.rev, req.right.path)]);
        if (cancelled || !edRef.current) return;
        if (l.binary || r.binary) {
          setInfo({ binary: true, changes: 0 });
          edRef.current.setModel(null);
          return;
        }
        const lang = languageFor(req.right.path || req.left.path);
        const id = ++modelSeq;
        const original = monaco.editor.createModel(l.content, lang, monaco.Uri.parse(`diff-left://${id}/${req.left.path}`));
        const modified = monaco.editor.createModel(r.content, lang, monaco.Uri.parse(`diff-right://${id}/${req.right.path}`));
        const old = edRef.current.getModel();
        edRef.current.setModel({ original, modified });
        old?.original.dispose();
        old?.modified.dispose();
        const editable = req.right.rev === WORKING;
        edRef.current.getModifiedEditor().updateOptions({ readOnly: !editable });
        if (editable) {
          // JetBrains lets you edit the local side of a diff; save shortly after typing stops.
          let t = 0;
          saveSubs.push(
            modified.onDidChangeContent(() => {
              window.clearTimeout(t);
              t = window.setTimeout(() => backend.writeTextFile(repo().abs(req.right.path), modified.getValue()), 400);
            }),
          );
        }
        // jump to first change once computed
        const once = edRef.current.onDidUpdateDiff(() => {
          once.dispose();
          const ch = edRef.current?.getLineChanges();
          if (ch?.length) edRef.current!.revealLineInCenter(Math.max(1, ch[0].modifiedStartLineNumber));
        });
      } catch (e: any) {
        setInfo({ changes: 0, error: String(e?.message || e) });
      }
    })();
    return () => {
      cancelled = true;
      saveSubs.forEach((s) => s.dispose());
    };
  }, [req.left.rev, req.left.path, req.right.rev, req.right.path]);

  const goDiff = (dir: 1 | -1) => {
    const ed = edRef.current;
    if (!ed) return;
    const changes = ed.getLineChanges() || [];
    if (!changes.length) return;
    const me = ed.getModifiedEditor();
    const cur = me.getPosition()?.lineNumber ?? 0;
    const starts = changes.map((c) => Math.max(1, c.modifiedStartLineNumber));
    let target: number | undefined;
    if (dir > 0) target = starts.find((s) => s > cur);
    else target = [...starts].reverse().find((s) => s < cur);
    if (target === undefined) {
      // JetBrains: at the last change, F7 moves to the next file
      if (dir > 0 && index < chain.length - 1) return goFile(1);
      if (dir < 0 && index > 0) return goFile(-1);
      return;
    }
    me.setPosition({ lineNumber: target, column: 1 });
    me.revealLineInCenter(target);
    me.focus();
  };
  const goFile = (dir: 1 | -1) => {
    const ni = index + dir;
    if (ni >= 0 && ni < chain.length) updateDiffIndex(tabId, ni);
  };
  const jumpToSource = () => {
    const line = edRef.current?.getModifiedEditor().getPosition()?.lineNumber;
    openFile(req.right.path || req.left.path, line);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "F7") goDiff(e.shiftKey ? -1 : 1);
    else if (e.altKey && e.shiftKey && e.key === "ArrowLeft") goFile(-1);
    else if (e.altKey && e.shiftKey && e.key === "ArrowRight") goFile(1);
    else if (e.key === "F4") jumpToSource();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const wsLabel = { none: "Do not ignore", trim: "Trim whitespaces" }[prefs.ws];
  return (
    <div className="col grow" style={{ height: "100%" }} onKeyDownCapture={onKey}>
      <div className="toolbar" style={{ borderBottom: "1px solid var(--border-2)", height: 34 }}>
        <button className="tbtn" title="Previous Difference (Shift+F7)" onClick={() => goDiff(-1)}><Icon name="previousOccurence" /><span style={{ display: "none" }}>↑</span></button>
        <button className="tbtn" title="Next Difference (F7)" onClick={() => goDiff(1)}><Icon name="nextOccurence" /></button>
        <span className="tsep" />
        <button className="tbtn" title="Compare Previous File (Alt+Shift+Left)" disabled={index === 0} onClick={() => goFile(-1)}><Icon name="back" /></button>
        <button className="tbtn" title="Compare Next File (Alt+Shift+Right)" disabled={index >= chain.length - 1} onClick={() => goFile(1)}><Icon name="forward" /></button>
        {chain.length > 1 && <span className="dim" style={{ padding: "0 4px" }}>{index + 1}/{chain.length}</span>}
        <button className="tbtn" title="Jump to Source (F4)" onClick={jumpToSource}><Icon name="editSource" /></button>
        <span className="tsep" />
        <button
          className="tbtn"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            showMenu(r.left, r.bottom + 2, [
              { text: "Side-by-side viewer", checked: prefs.sideBySide, action: () => setPrefs({ ...prefs, sideBySide: true }) },
              { text: "Unified viewer", checked: !prefs.sideBySide, action: () => setPrefs({ ...prefs, sideBySide: false }) },
            ]);
          }}
        >
          {prefs.sideBySide ? "Side-by-side viewer" : "Unified viewer"} ▾
        </button>
        <button
          className="tbtn"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            showMenu(r.left, r.bottom + 2, [
              { text: "Do not ignore", checked: prefs.ws === "none", action: () => setPrefs({ ...prefs, ws: "none" }) },
              { text: "Trim whitespaces", checked: prefs.ws === "trim", action: () => setPrefs({ ...prefs, ws: "trim" }) },
            ]);
          }}
        >
          {wsLabel} ▾
        </button>
        <button className={"tbtn" + (prefs.collapse ? " on" : "")} title="Collapse Unchanged Fragments" onClick={() => setPrefs({ ...prefs, collapse: !prefs.collapse })}>
          <Icon name="collapseAll" />
        </button>
        <span className="grow" />
        <span className="dim" style={{ paddingRight: 10, fontSize: 12 }}>
          {info.error ? info.error : info.binary ? "Binary files" : info.identical ? "Contents are identical" : `${info.changes} difference${info.changes === 1 ? "" : "s"}`}
        </span>
      </div>
      <div className="row" style={{ height: 26, fontSize: 12, color: "var(--text-2)", borderBottom: "1px solid var(--border-2)", flex: "none" }}>
        <div className="ellipsis" style={{ flex: 1, padding: "0 10px" }} title={req.left.path}>
          {sideLabel(req.left)}
        </div>
        {prefs.sideBySide && (
          <div className="ellipsis" style={{ flex: 1, padding: "0 10px" }} title={req.right.path}>
            {sideLabel(req.right)}
          </div>
        )}
      </div>
      <div className="grow" style={{ position: "relative" }}>
        <div ref={host} style={{ position: "absolute", inset: 0, visibility: info.binary ? "hidden" : "visible" }} />
        {info.binary && <div className="welcome" style={{ position: "absolute", inset: 0 }}>Binary files differ</div>}
      </div>
    </div>
  );
}

function sideLabel(s: DiffRequest["left"]) {
  if (s.label) return `${s.label}  ${s.path}`;
  if (s.rev === WORKING) return `Your version  ${s.path}`;
  if (s.rev === "<empty>") return "(does not exist)";
  return `${s.rev.slice(0, 8)}  ${s.path}`;
}
