// JetBrains-style diff viewer tab (Monaco diff editor).
// Toolbar: prev/next difference (Shift+F7/F7), prev/next file (Alt+Shift+Left/Right), viewer mode,
// whitespace mode, collapse unchanged, jump to source (F4).
import { stored } from "../util/stored";
import { isKey, withKeys } from "../system/keys";
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { monaco, languageFor, EDITOR_OPTIONS } from "./monaco";
import { repo } from "../store";
import { EMPTY, WORKING } from "../git/repo";
import { openFile, type DiffFocus, type DiffRequest } from "../workbench";
import { notify, showContextMenu, showMenu } from "../ui/overlays";
import { onFlush, saveText, splitBom } from "./saving";
import { Icon } from "../ui/Icon";
import { getAnnotations, subscribeAnnotations, annotationsVersion } from "../pr/annotations";
import { ThreadView } from "../pr/ThreadView";

type Ws = "none" | "trim";
interface Prefs {
  sideBySide: boolean;
  ws: Ws;
  collapse: boolean;
}
const loadPrefs = (): Prefs => stored<Prefs>("diff.prefs", { sideBySide: true, ws: "none", collapse: false });

let modelSeq = 0;

export function DiffViewer({ onIndex, chain, index, focus, hideToolbar }: { onIndex: (index: number) => void; chain: DiffRequest[]; index: number; focus?: DiffFocus | null; hideToolbar?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const edRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [info, setInfo] = useState<{ binary?: boolean; identical?: boolean; changes: number; error?: string }>({ changes: 0 });
  const req = chain[index];
  const reqRef = useRef(req);
  reqRef.current = req;
  const [modelSeqState, setModelSeqState] = useState(0);
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const annVersion = useSyncExternalStore(subscribeAnnotations, annotationsVersion);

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
    const menus = (["left", "right"] as const).map((side) => {
      const e = side === "left" ? ed.getOriginalEditor() : ed.getModifiedEditor();
      return e.onContextMenu((ev) => {
        const r = reqRef.current;
        const model = e.getModel();
        const line = ev.target.position?.lineNumber;
        if (!r.menu || !model || !line || r[side].rev === EMPTY) return;
        const s = e.getSelection();
        let [start, end] = [line, line];
        if (s && !s.isEmpty() && s.startLineNumber <= line && line <= s.endLineNumber) {
          start = s.startLineNumber;
          end = s.endColumn === 1 && s.endLineNumber > start ? s.endLineNumber - 1 : s.endLineNumber;
        }
        const text = model.getValueInRange(new monaco.Range(start, 1, end, model.getLineMaxColumn(end)));
        const selected = s && !s.isEmpty() ? model.getValueInRange(s) : "";
        showContextMenu(ev.event.browserEvent, [
          ...r.menu({ path: r[side].path, rev: r[side].rev, side, start, end, text }),
          "-",
          { text: "Copy", shortcut: "Ctrl+C", icon: "copy", disabled: !selected, action: () => navigator.clipboard.writeText(selected) },
        ]);
      });
    });
    return () => {
      sub.dispose();
      menus.forEach((x) => x.dispose());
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
    let flush = () => {};
    (async () => {
      setInfo({ changes: 0 });
      try {
        const load = req.load ?? ((sd: DiffRequest["left"]) => repo().fileAt(sd.rev, sd.path));
        const [l, r] = await Promise.all([load(req.left), load(req.right)]);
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
        setModelSeqState(id);
        const editable = req.right.rev === WORKING && r.exists && (r as { utf8?: boolean }).utf8 !== false;
        edRef.current.getModifiedEditor().updateOptions({ readOnly: !editable });
        if (editable) {
          // JetBrains lets you edit the local side of a diff; save shortly after typing stops.
          const path = req.right.path;
          const known = { diskText: r.content };
          const [bom] = splitBom(r.content);
          let t = 0;
          let edited = false;
          let loading = false;
          // Runs on a pause, before other actions (saveAll), and before the text model goes away.
          const save = () => {
            window.clearTimeout(t);
            if (!edited) return;
            edited = false;
            const text = bom + modified.getValue();
            saveText(path, () => text, known)
              .then((res) => {
                if (typeof res === "object" && !modified.isDisposed()) {
                  loading = true;
                  modified.setValue(splitBom(res.disk)[1]);
                  loading = false;
                } else if (res === "cancelled") edited = true;
              })
              .catch((e) => notify({ type: "error", title: "Cannot save " + path, message: String(e?.message || e) }));
          };
          saveSubs.push(
            modified.onDidChangeContent(() => {
              if (loading) return;
              edited = true;
              window.clearTimeout(t);
              t = window.setTimeout(save, 400);
            }),
            modified.onWillDispose(save),
            { dispose: onFlush(save) },
          );
          flush = save;
        }
        // jump to first change once computed
        const once = edRef.current.onDidUpdateDiff(() => {
          once.dispose();
          if (focusRef.current) return; // a walkthrough decides where to look
          const ch = edRef.current?.getLineChanges();
          if (ch?.length) edRef.current!.revealLineInCenter(Math.max(1, ch[0].modifiedStartLineNumber));
        });
      } catch (e: any) {
        setInfo({ changes: 0, error: String(e?.message || e) });
      }
    })();
    return () => {
      cancelled = true;
      flush();
      saveSubs.forEach((s) => s.dispose());
    };
  }, [req.left.rev, req.left.path, req.right.rev, req.right.path]);

  // Annotation threads (PR review comments, AI notes) as view zones below their lines.
  useEffect(() => {
    const ed = edRef.current;
    if (!ed || !req.annotations || !modelSeqState) return;
    const list = getAnnotations(req.annotations, req.right.path || req.left.path).filter((a) => !a.outdated);
    if (!list.length) return;
    const cleanups: (() => void)[] = [];
    for (const side of ["left", "right"] as const) {
      const e = side === "left" ? ed.getOriginalEditor() : ed.getModifiedEditor();
      const lineCount = e.getModel()?.getLineCount() ?? 0;
      const items = list.filter((a) => a.side === side && a.line <= lineCount);
      if (!items.length) continue;
      // explained ranges get a thin accent band in the gutter, tying the prose to its code
      const bands = e.createDecorationsCollection(
        items
          .filter((a) => a.kind === "explanation")
          .map((a) => ({ range: new monaco.Range(a.startLine ?? a.line, 1, a.line, 1), options: { isWholeLine: true, linesDecorationsClassName: "ai-range-gutter" } })),
      );
      cleanups.push(() => bands.clear());
      const zones: { id: string; root: Root; ro: ResizeObserver }[] = [];
      const inners: HTMLElement[] = [];
      // threads wrap within the visible width of their editor pane
      const fit = () => {
        const li = e.getLayoutInfo();
        const w = Math.max(240, Math.min(760, li.width - li.contentLeft - li.verticalScrollbarWidth - 8));
        inners.forEach((el) => (el.style.width = w + "px"));
      };
      const layoutSub = e.onDidLayoutChange(fit);
      e.changeViewZones((acc) => {
        for (const a of items) {
          const dom = document.createElement("div");
          dom.className = "diff-zone";
          const inner = document.createElement("div");
          inner.className = "diff-zone-inner";
          dom.appendChild(inner);
          inners.push(inner);
          const root = createRoot(inner);
          root.render(<ThreadView a={a} />);
          const above = a.kind === "explanation";
          const zone: monaco.editor.IViewZone = { afterLineNumber: above ? Math.max(0, (a.startLine ?? a.line) - 1) : a.line, heightInPx: 80, domNode: dom };
          const id = acc.addZone(zone);
          // size the zone to its content once rendered (and whenever it changes)
          const ro = new ResizeObserver(() => {
            const ih = inner.offsetHeight;
            const h = ih ? ih + 8 : 0;
            if (Math.abs((zone.heightInPx ?? 0) - h) > 1) {
              zone.heightInPx = h;
              e.changeViewZones((a2) => a2.layoutZone(id));
            }
          });
          ro.observe(inner);
          zones.push({ id, root, ro });
        }
      });
      fit();
      cleanups.push(() => {
        layoutSub.dispose();
        e.changeViewZones((acc) => zones.forEach((z) => acc.removeZone(z.id)));
        zones.forEach((z) => {
          z.ro.disconnect();
          setTimeout(() => z.root.unmount());
        });
      });
    }
    return () => cleanups.forEach((c) => c());
  }, [modelSeqState, req.annotations, req.left.path, req.right.path, annVersion]);

  // Highlight and reveal a line range (used by guided walkthroughs).
  useEffect(() => {
    const ed = edRef.current;
    if (!ed || !focus || !modelSeqState) return;
    const e = focus.side === "left" ? ed.getOriginalEditor() : ed.getModifiedEditor();
    const coll = e.createDecorationsCollection([
      { range: new monaco.Range(focus.start, 1, focus.end, 1), options: { isWholeLine: true, className: "ai-focus-line", linesDecorationsClassName: "ai-focus-gutter" } },
    ]);
    const reveal = () => e.revealLinesInCenter(focus.start, focus.end);
    const t = window.setTimeout(reveal, 60);
    const sub = ed.onDidUpdateDiff(reveal); // diff alignment shifts lines once computed
    return () => {
      window.clearTimeout(t);
      sub.dispose();
      coll.clear();
    };
  }, [modelSeqState, focus?.side, focus?.start, focus?.end, focus?.seq]);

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
    if (ni >= 0 && ni < chain.length) onIndex(ni);
  };
  const jumpToSource = () => {
    const line = edRef.current?.getModifiedEditor().getPosition()?.lineNumber;
    openFile(req.right.path || req.left.path, line);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "F7") goDiff(e.shiftKey ? -1 : 1);
    else if (isKey(e, "Alt+Shift+Left")) goFile(-1);
    else if (isKey(e, "Alt+Shift+Right")) goFile(1);
    else if (isKey(e, "F4") && !req.load) jumpToSource();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const wsLabel = { none: "Do not ignore", trim: "Trim whitespaces" }[prefs.ws];
  return (
    <div className="col grow" style={{ height: "100%" }} onKeyDownCapture={onKey}>
      <div className="toolbar" style={{ borderBottom: "1px solid var(--border-2)", height: 34, display: hideToolbar ? "none" : undefined }}>
        <button className="tbtn" title={withKeys("Previous Difference (Shift+F7)")} onClick={() => goDiff(-1)}><Icon name="previousOccurence" /><span style={{ display: "none" }}>↑</span></button>
        <button className="tbtn" title={withKeys("Next Difference (F7)")} onClick={() => goDiff(1)}><Icon name="nextOccurence" /></button>
        <span className="tsep" />
        <button className="tbtn" title={withKeys("Compare Previous File (Alt+Shift+Left)")} disabled={index === 0} onClick={() => goFile(-1)}><Icon name="back" /></button>
        <button className="tbtn" title={withKeys("Compare Next File (Alt+Shift+Right)")} disabled={index >= chain.length - 1} onClick={() => goFile(1)}><Icon name="forward" /></button>
        {chain.length > 1 && <span className="dim" style={{ padding: "0 4px" }}>{index + 1}/{chain.length}</span>}
        <button className="tbtn" title={withKeys("Jump to Source (F4)")} disabled={!!req.load} onClick={jumpToSource}><Icon name="editSource" /></button>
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
        <span className="dim" style={{ paddingRight: 10, fontSize: "var(--fs-md)" }}>
          {info.error ? info.error : info.binary ? "Binary files" : info.identical ? "Contents are identical" : `${info.changes} difference${info.changes === 1 ? "" : "s"}`}
        </span>
      </div>
      <div className="row" style={{ height: 26, fontSize: "var(--fs-md)", color: "var(--text-2)", borderBottom: "1px solid var(--border-2)", flex: "none" }}>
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
