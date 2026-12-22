// Text editor tab: Monaco + JetBrains-style VCS gutter change markers + "Annotate with Git Blame".
import { withKeys, MAC_UI } from "../system/keys";
import { useEffect, useRef, useState } from "react";
import { monaco, languageFor, EDITOR_OPTIONS } from "./monaco";
import { backend } from "../backend";
import { getState, repo, useApp } from "../store";
import { diffLines, hunkType, type Hunk } from "../util/diff";
import { emit, on, openDiff, setDirty, wbState, type EditorTab } from "../workbench";
import { flushWrites, saveText, splitBom } from "./saving";
import { WORKING } from "../git/repo";
import { showContextMenu, showPopup, notify, type MenuItem } from "../ui/overlays";
import { buildMenu } from "../actions/registry";
import { BlameGutter } from "./BlameGutter";

interface ModelEntry {
  model: monaco.editor.ITextModel;
  savedVersion: number;
  viewState: monaco.editor.ICodeEditorViewState | null;
  headText: string | null;
  diskText: string; // as on disk, with the byte order mark
  bom: string;
  utf8: boolean; // false: shown read-only, saving would damage it
}
const models = new Map<string, ModelEntry>();

/** Lines as the editor counts them: with an empty one after the last line break, without the BOM. */
const headLines = (s: string) => (s ? splitBom(s)[1].split(/\r\n|\r|\n/) : []);

const isDirty = (e: ModelEntry) => !e.model.isDisposed() && e.model.getAlternativeVersionId() !== e.savedVersion;

/** Show another version of the file (it changed on disk) as the saved one. */
function replaceContent(path: string, e: ModelEntry, disk: string) {
  if (e.model.isDisposed()) return;
  const [bom, text] = splitBom(disk);
  e.bom = bom;
  e.diskText = disk;
  e.model.pushEditOperations([], [{ range: e.model.getFullModelRange(), text }], () => null);
  e.savedVersion = e.model.getAlternativeVersionId();
  setDirty(path, false);
}

// A closed tab gives its text model back (after saving), so reopening shows the current content.
on("tabs:closed", (tabs: EditorTab[]) => {
  for (const t of tabs) {
    if (t.kind !== "file") continue;
    const key = t.readOnlyRev ? `${t.readOnlyRev}:${t.path}` : t.path;
    setTimeout(async () => {
      const e = models.get(key);
      if (!e) return;
      if (!t.readOnlyRev && isDirty(e)) await saveEntry(t.path, e).catch(() => {});
      if (isDirty(e) || models.get(key) !== e || wbState().tabs.some((x) => x.id === t.id)) return;
      models.delete(key);
      e.model.dispose();
    });
  }
});

/** Save all dirty editors (JetBrains saves before any VCS operation). */
export async function saveAll() {
  for (const [path, e] of [...models]) if (e.utf8 && isDirty(e)) await saveEntry(path, e);
  await flushWrites();
}

async function saveEntry(path: string, e: ModelEntry) {
  let version = 0;
  const r = await saveText(
    path,
    () => {
      if (!isDirty(e)) return null;
      version = e.model.getAlternativeVersionId();
      return e.bom + e.model.getValue();
    },
    e,
  );
  if (r === "nothing" || r === "cancelled") return;
  if (r !== "saved") return replaceContent(path, e, r.disk);
  e.savedVersion = version;
  setDirty(path, isDirty(e));
  emit("file:saved", { path });
}

export function FileEditor({ path, line, readOnlyRev }: { path: string; line?: number; readOnlyRev?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const edRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const hunksRef = useRef<Hunk[]>([]);
  const decoRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [binary, setBinary] = useState(false);
  const [notUtf8, setNotUtf8] = useState(false);
  const [blame, setBlame] = useState<{ rev?: string } | null>(null);
  const [editor, setEditor] = useState<monaco.editor.IStandaloneCodeEditor | null>(null);
  const statusVersion = useApp((s) => s.statusVersion);
  const refsVersion = useApp((s) => s.refsVersion);
  const key = readOnlyRev ? `${readOnlyRev}:${path}` : path;

  // create editor + model
  useEffect(() => {
    let disposed = false;
    let ed: monaco.editor.IStandaloneCodeEditor | null = null;
    const subs: monaco.IDisposable[] = [];
    (async () => {
      let entry = models.get(key);
      if (!entry) {
        const f = readOnlyRev ? { ...(await repo().fileAt(readOnlyRev, path)), utf8: true } : await backend.readTextFile(repo().abs(path));
        if (disposed) return;
        if (f.binary) {
          setBinary(true);
          return;
        }
        if (!f.exists && !readOnlyRev) {
          setError("File does not exist: " + path);
          return;
        }
        const uri = monaco.Uri.from({ scheme: readOnlyRev ? "gitrev" : "file", path: "/" + path, query: readOnlyRev || "" });
        const model = monaco.editor.getModel(uri) || monaco.editor.createModel(f.content, languageFor(path), uri);
        entry = { model, savedVersion: model.getAlternativeVersionId(), viewState: null, headText: null, diskText: f.content, bom: splitBom(f.content)[0], utf8: f.utf8 };
        models.set(key, entry);
      }
      if (disposed || !host.current) return;
      const e = entry;
      const readOnly = !!readOnlyRev || !e.utf8;
      setNotUtf8(!e.utf8);
      ed = monaco.editor.create(host.current, { ...EDITOR_OPTIONS, model: e.model, readOnly });
      edRef.current = ed;
      setEditor(ed);
      decoRef.current = ed.createDecorationsCollection();
      if (e.viewState) ed.restoreViewState(e.viewState);
      if (line) revealLine(ed, line);
      ed.focus();

      if (!readOnly) {
        subs.push(
          e.model.onDidChangeContent(() => {
            setDirty(path, e.model.getAlternativeVersionId() !== e.savedVersion);
            scheduleMarkers();
          }),
        );
        ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => save());
        subs.push(ed.addAction({ id: "gv.replace", label: "Replace", keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyR], run: (e) => e.trigger("key", "editor.action.startFindReplaceAction", null) }));
        subs.push(ed.onDidBlurEditorText(() => save()));
      }
      if (MAC_UI) subs.push(ed.addAction({ id: "gv.gotoLine", label: "Go to Line", keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyL], run: (e) => e.trigger("key", "editor.action.gotoLine", null) }));
      subs.push(
        ed.onMouseDown((ev) => {
          if (ev.target.type === monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS && ev.target.position) {
            const h = hunkAt(ev.target.position.lineNumber);
            if (h) showChangePopup(h, ev.event.browserEvent);
          }
        }),
      );
      subs.push(
        ed.onContextMenu((ev) => {
          const be = ev.event.browserEvent;
          const t = ev.target.type;
          const inGutter = t === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS || t === monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS || t === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN;
          const ctx = { path, line: ev.target.position?.lineNumber ?? 1, editor: ed, readOnlyRev, toggleBlame: () => setBlame((b) => (b ? null : {})), blameOn: false };
          const items: MenuItem[] = inGutter ? gutterMenu(ctx) : editorMenu(ed!, ctx);
          showContextMenu(be, items);
        }),
      );
      await loadHead();
      updateMarkers();
    })().catch((err) => setError(String(err?.message || err)));

    const offReveal = on("editor:reveal", (p: { path: string; line: number }) => {
      if (p.path === path && edRef.current) revealLine(edRef.current, p.line);
    });
    const offBlame = on("editor:annotate", (p: { path: string; rev?: string }) => {
      if (p.path === path && (p.rev ?? null) === (readOnlyRev ?? null)) setBlame({ rev: p.rev });
    });

    return () => {
      disposed = true;
      offReveal();
      offBlame();
      subs.forEach((s) => s.dispose());
      const e = models.get(key);
      if (ed && e) {
        e.viewState = ed.saveViewState();
        if (!readOnlyRev && e.utf8 && isDirty(e)) saveEntry(path, e).catch((err) => notify({ type: "error", title: "Cannot save " + path, message: String(err?.message || err) }));
      }
      ed?.dispose();
      edRef.current = null;
      setEditor(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // reload from disk after external changes (checkout, rollback, ...) if not dirty
  useEffect(() => {
    if (readOnlyRev) return;
    const e = models.get(key);
    if (!e) return;
    (async () => {
      const f = await backend.readTextFile(repo().abs(path));
      if (!f.exists || f.binary || e.model.isDisposed()) return;
      if (!isDirty(e) && f.content !== e.diskText) {
        e.utf8 = f.utf8;
        edRef.current?.updateOptions({ readOnly: !f.utf8 });
        setNotUtf8(!f.utf8);
        replaceContent(path, e, f.content);
      }
      await loadHead();
      updateMarkers();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusVersion, refsVersion]);

  async function loadHead() {
    if (readOnlyRev) return;
    const e = models.get(key);
    if (!e) return;
    const status = getState().status;
    const st = status?.files.find((f) => f.path === path);
    if (st?.kind === "unversioned") {
      e.headText = null;
      return;
    }
    const h = await repo().fileAt("HEAD", st?.orig || path);
    e.headText = h.exists && !h.binary ? h.content : st?.kind === "added" ? "" : null;
  }

  let markerTimer = 0;
  function scheduleMarkers() {
    window.clearTimeout(markerTimer);
    markerTimer = window.setTimeout(updateMarkers, 200);
  }

  function updateMarkers() {
    const e = models.get(key);
    const ed = edRef.current;
    if (!e || !ed || !decoRef.current || e.model.isDisposed()) return;
    if (e.headText == null) {
      // unversioned: JetBrains shows no markers
      hunksRef.current = [];
      decoRef.current.set([]);
      return;
    }
    const hunks = diffLines(headLines(e.headText), e.model.getLinesContent());
    hunksRef.current = hunks;
    const decos: monaco.editor.IModelDeltaDecoration[] = hunks.map((h) => {
      const t = hunkType(h);
      const start = t === "deleted" ? Math.max(1, h.bStart) : h.bStart + 1;
      const end = t === "deleted" ? start : h.bStart + h.bLen;
      return {
        range: new monaco.Range(start, 1, end, 1),
        options: {
          linesDecorationsClassName: `vcs-marker vcs-${t}` + (t === "deleted" && h.bStart === 0 ? " vcs-deleted-top" : ""),
          overviewRuler: { color: t === "added" ? "#4f8a55" : t === "modified" ? "#4a6e96" : "#7d8089", position: monaco.editor.OverviewRulerLane.Left },
        },
      };
    });
    decoRef.current.set(decos);
  }

  function hunkAt(line: number): Hunk | undefined {
    return hunksRef.current.find((h) => {
      const t = hunkType(h);
      if (t === "deleted") return line === Math.max(1, h.bStart);
      return line >= h.bStart + 1 && line <= h.bStart + h.bLen;
    });
  }

  async function save() {
    const e = models.get(key);
    if (!e || readOnlyRev || !e.utf8 || !isDirty(e)) return;
    try {
      await saveEntry(path, e);
    } catch (err: any) {
      notify({ type: "error", title: "Cannot save " + path, message: String(err?.message || err) });
    }
  }

  function rollbackHunk(h: Hunk) {
    const e = models.get(key);
    if (!e || e.headText == null) return;
    const old = headLines(e.headText).slice(h.aStart, h.aStart + h.aLen);
    const m = e.model;
    const eol = m.getEOL();
    let range: monaco.Range;
    let text: string;
    if (h.bLen === 0) {
      // re-insert deleted lines before line bStart+1
      if (h.bStart >= m.getLineCount()) {
        const last = m.getLineCount();
        range = new monaco.Range(last, m.getLineMaxColumn(last), last, m.getLineMaxColumn(last));
        text = eol + old.join(eol);
      } else {
        range = new monaco.Range(h.bStart + 1, 1, h.bStart + 1, 1);
        text = old.join(eol) + eol;
      }
    } else if (h.aLen === 0) {
      const endLine = h.bStart + h.bLen;
      range = endLine < m.getLineCount() ? new monaco.Range(h.bStart + 1, 1, endLine + 1, 1) : new monaco.Range(Math.max(1, h.bStart), h.bStart === 0 ? 1 : m.getLineMaxColumn(h.bStart), endLine, m.getLineMaxColumn(endLine));
      text = "";
    } else {
      const endLine = h.bStart + h.bLen;
      range = new monaco.Range(h.bStart + 1, 1, endLine, m.getLineMaxColumn(endLine));
      text = old.join(eol);
    }
    edRef.current?.executeEdits("rollback", [{ range, text, forceMoveMarkers: true }]);
  }

  function showChangePopup(h: Hunk, ev: MouseEvent) {
    const e = models.get(key);
    if (!e) return;
    const old = e.headText != null ? headLines(e.headText).slice(h.aStart, h.aStart + h.aLen) : [];
    const idx = hunksRef.current.indexOf(h);
    const close = showPopup({ x: ev.clientX + 8, y: ev.clientY + 8 }, (closeFn) => (
      <div className="col" style={{ minWidth: 360, maxWidth: 800 }}>
        <div className="toolbar" style={{ borderBottom: "1px solid var(--border-2)" }}>
          <button className="tbtn" title="Previous Change" disabled={idx <= 0} onClick={() => { closeFn(); goHunk(idx - 1, ev); }}>↑</button>
          <button className="tbtn" title="Next Change" disabled={idx >= hunksRef.current.length - 1} onClick={() => { closeFn(); goHunk(idx + 1, ev); }}>↓</button>
          <button className="tbtn" title={withKeys("Rollback (Ctrl+Alt+Z)")} onClick={() => { closeFn(); rollbackHunk(h); }}>↶ Rollback</button>
          <button className="tbtn" title="Show Diff" onClick={() => { closeFn(); openDiff([{ title: path, left: { rev: "HEAD", path, label: "HEAD" }, right: { rev: WORKING, path, label: "Your version" } }]); }}>⇄ Show Diff</button>
          <span className="grow" />
          <span className="dim" style={{ padding: "0 8px", fontSize: "var(--fs-md)" }}>{hunkType(h) === "added" ? "Added lines" : hunkType(h) === "deleted" ? "Deleted lines" : "Modified lines"}</span>
        </div>
        {old.length > 0 && (
          <pre className="mono selectable" style={{ margin: 0, padding: "6px 10px", background: "var(--diff-deleted)", maxHeight: 300, overflow: "auto" }}>{old.join("\n")}</pre>
        )}
      </div>
    ));
    void close;
  }

  function goHunk(i: number, ev: MouseEvent) {
    const h = hunksRef.current[i];
    const ed = edRef.current;
    if (!h || !ed) return;
    const line = Math.max(1, h.bStart + (h.bLen ? 1 : 0));
    revealLine(ed, line);
    showChangePopup(h, ev);
  }

  if (binary) return <div className="welcome">Binary file — cannot be shown in the editor.</div>;
  if (error) return <div className="welcome">{error}</div>;
  return (
    <div className="col grow" style={{ height: "100%", minWidth: 0 }}>
    {notUtf8 && <div className="editor-note">This file is not in UTF-8. It is shown read-only: saving it would damage the other characters.</div>}
    <div className="row grow" style={{ alignItems: "stretch", minHeight: 0 }}>
      {blame && editor && (
        <BlameGutter
          editor={editor}
          path={path}
          rev={blame.rev ?? readOnlyRev}
          onClose={() => setBlame(null)}
        />
      )}
      <div ref={host} className="grow" style={{ height: "100%" }} />
    </div>
    </div>
  );

  function gutterMenu(ctx: any): MenuItem[] {
    const items = buildMenu("editor.gutter", { ...ctx, blameOn: !!blame });
    return [
      { text: blame ? "Close Annotations" : "Annotate with Git Blame", action: () => setBlame(blame ? null : { rev: readOnlyRev }) },
      ...(items.length ? ["-" as const, ...items] : []),
    ];
  }
}

function editorMenu(ed: monaco.editor.IStandaloneCodeEditor, ctx: any): MenuItem[] {
  const run = (id: string) => () => {
    ed.focus();
    ed.trigger("menu", id, null);
  };
  const ro = !!ctx.readOnlyRev;
  return [
    { text: "Cut", shortcut: "Ctrl+X", disabled: ro, action: () => { ed.focus(); document.execCommand("cut"); } },
    { text: "Copy", shortcut: "Ctrl+C", action: () => { ed.focus(); document.execCommand("copy"); } },
    { text: "Paste", shortcut: "Ctrl+V", disabled: ro, action: async () => { const t = await navigator.clipboard.readText(); ed.focus(); ed.trigger("menu", "type", { text: t }); } },
    "-",
    { text: "Find...", shortcut: "Ctrl+F", action: run("actions.find") },
    { text: "Replace...", shortcut: "Ctrl+R", disabled: ro, action: run("editor.action.startFindReplaceAction") },
    { text: "Go to Line...", shortcut: "Ctrl+G", action: run("editor.action.gotoLine") },
    "-",
    ...buildMenu("editor.context", ctx),
  ];
}

function revealLine(ed: monaco.editor.IStandaloneCodeEditor, line: number) {
  ed.revealLineInCenter(line);
  ed.setPosition({ lineNumber: line, column: 1 });
}
