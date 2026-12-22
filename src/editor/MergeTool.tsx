// JetBrains-style three-way merge tool: Left (ours, read-only) | Result (editable) | Right (theirs, read-only).
// Conflict regions are computed with our own diff3 (so line ranges are known in all three files) and tracked
// in the result editor with Monaco decorations, so manual edits keep the ranges valid.
import { withKeys } from "../system/keys";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { monaco, languageFor, EDITOR_OPTIONS } from "./monaco";
import { repo, refreshAll, getState, useApp } from "../store";
import { backend } from "../backend";
import { closeTab, requestCloseTab, setCloseGuard } from "../workbench";
import { splitBom } from "./saving";
import { diffLines, splitLines, type Hunk } from "../util/diff";
import { showMenu, messageDialog, notify } from "../ui/overlays";
import { Icon } from "../ui/Icon";
import { notifyIfAllResolved } from "../dialogs/ConflictsDialog";

// ------------------------------------------------------------------ diff3

interface Region {
  bStart: number;
  bLen: number;
  oStart: number;
  oLen: number;
  tStart: number;
  tLen: number;
  kind: "conflict" | "left" | "right" | "same";
}

function diff3(base: string[], ours: string[], theirs: string[]): Region[] {
  const ho = diffLines(base, ours);
  const ht = diffLines(base, theirs);
  const regions: Region[] = [];
  let i = 0,
    j = 0,
    dO = 0,
    dT = 0;
  while (i < ho.length || j < ht.length) {
    const start = Math.min(i < ho.length ? ho[i].aStart : Infinity, j < ht.length ? ht[j].aStart : Infinity);
    let end = start;
    const oIn: Hunk[] = [],
      tIn: Hunk[] = [];
    for (;;) {
      let progressed = false;
      if (i < ho.length && ho[i].aStart <= end) {
        oIn.push(ho[i]);
        end = Math.max(end, ho[i].aStart + ho[i].aLen);
        i++;
        progressed = true;
      }
      if (j < ht.length && ht[j].aStart <= end) {
        tIn.push(ht[j]);
        end = Math.max(end, ht[j].aStart + ht[j].aLen);
        j++;
        progressed = true;
      }
      if (!progressed) break;
    }
    const bLen = end - start;
    const oDelta = oIn.reduce((n, h) => n + h.bLen - h.aLen, 0);
    const tDelta = tIn.reduce((n, h) => n + h.bLen - h.aLen, 0);
    const oStart = start + dO,
      oLen = bLen + oDelta,
      tStart = start + dT,
      tLen = bLen + tDelta;
    dO += oDelta;
    dT += tDelta;
    let kind: Region["kind"];
    if (oIn.length && tIn.length) {
      const a = ours.slice(oStart, oStart + oLen),
        b = theirs.slice(tStart, tStart + tLen);
      kind = a.length === b.length && a.every((l, k) => l === b[k]) ? "same" : "conflict";
    } else kind = oIn.length ? "left" : "right";
    regions.push({ bStart: start, bLen, oStart, oLen, tStart, tLen, kind });
  }
  return regions;
}

// ------------------------------------------------------------------ model

type BState = "base" | "left" | "right" | "both" | "edited";
interface Block {
  r: Region;
  baseL: string[];
  oursL: string[];
  theirsL: string[];
  id: string;
  state: BState;
  /** Sides the user turned down. */
  rejected: { left: boolean; right: boolean };
}

/** The base text stays on purpose: every side that changed it was turned down. */
const keepsBase = (b: Block) => b.state === "base" && (b.r.kind === "right" || b.rejected.left) && (b.r.kind === "left" || b.rejected.right);

interface MergeData {
  bom: string;
  baseText: string;
  oursText: string;
  theirsText: string;
  base: string[];
  ours: string[];
  theirs: string[];
  regions: Region[];
  eol: string;
  finalNewline: boolean;
  oursExists: boolean;
  theirsExists: boolean;
  binary: boolean;
  labels: { left: string; right: string };
}

const linesToText = (ls: string[]) => ls.map((l) => l + "\n").join("");
const norm = (s: string) => s.replace(/\r\n/g, "\n");

async function readRef(name: string): Promise<string | null> {
  const f = await backend.readTextFile(`${repo().gitDir}/${name}`);
  return f.exists ? f.content.trim() : null;
}

/** Labels like JetBrains: during a rebase "Changes from <upstream>" / "Your changes". */
export async function mergeLabels(): Promise<{ left: string; right: string }> {
  const st = getState().status;
  const op = st?.operation;
  const r = repo();
  try {
    if (op === "rebase") {
      const onto = (await readRef("rebase-merge/onto")) ?? (await readRef("rebase-apply/onto"));
      let up = onto ? onto.slice(0, 8) : "upstream";
      if (onto) {
        const n = await r.nameRev(onto);
        if (n) up = n.replace(/~\d+$/, "");
      }
      return { left: `Changes from ${up}`, right: "Your changes" };
    }
    const cur = st?.branch ?? "HEAD";
    if (op === "merge") {
      const msg = (await readRef("MERGE_MSG")) ?? "";
      const m = /Merge (?:remote-tracking )?(?:branch|tag|commit) '([^']+)'/.exec(msg);
      return { left: `Changes from ${cur}`, right: `Changes from ${m ? m[1] : "merged branch"}` };
    }
    if (op === "cherry-pick" || op === "revert") {
      const h = await readRef(op === "revert" ? "REVERT_HEAD" : "CHERRY_PICK_HEAD");
      return { left: `Changes from ${cur}`, right: `Changes from commit ${h ? h.slice(0, 8) : ""}`.trim() };
    }
    return { left: `Changes from ${cur}`, right: "Changes from theirs" };
  } catch {
    return { left: "Changes from ours", right: "Changes from theirs" };
  }
}

async function loadData(path: string): Promise<MergeData> {
  const [v, labels] = await Promise.all([repo().conflictVersions(path), mergeLabels()]);
  const base = v.base ?? { content: "", binary: false, exists: false };
  // git's output is decoded as UTF-8: U+FFFD marks bytes that would be lost by writing the text back
  const binary = [base, v.ours, v.theirs].some((x) => x.binary || x.content.includes("\uFFFD"));
  const baseText = splitBom(base.content)[1];
  const [bom, oursText] = splitBom(v.ours.content);
  const theirsText = splitBom(v.theirs.content)[1];
  const b = splitLines(baseText),
    o = splitLines(oursText),
    t = splitLines(theirsText);
  const eol = [oursText, theirsText, baseText].some((s) => s.includes("\r\n")) ? "\r\n" : "\n";
  const finalNewline = [oursText, theirsText, baseText].find((s) => s.length > 0)?.endsWith("\n") ?? true;
  return {
    bom,
    baseText,
    oursText,
    theirsText,
    base: b,
    ours: o,
    theirs: t,
    regions: binary ? [] : diff3(b, o, t),
    eol,
    finalNewline,
    oursExists: v.ours.exists,
    theirsExists: v.theirs.exists,
    binary,
    labels,
  };
}

// ------------------------------------------------------------------ component

export function MergeTool({ path }: { path: string }) {
  const [data, setData] = useState<MergeData | null>(null);
  const [error, setError] = useState("");
  // The tab stays open while other tabs are used, so follow what happens to the conflict meanwhile.
  const head = useApp((s) => s.status?.oid);
  const gone = useApp((s) => !!s.status && !s.status.files.some((f) => f.path === path && f.kind === "conflict"));
  useEffect(() => {
    if (gone) closeTab("merge:" + path);
  }, [gone, path]);
  useEffect(() => {
    let dead = false;
    setData(null);
    loadData(path)
      .then((d) => !dead && setData(d))
      .catch((e) => !dead && setError(String(e?.message || e)));
    return () => {
      dead = true;
    };
  }, [path, head]);
  if (error) return <div className="welcome">{error}</div>;
  if (!data) return <div className="welcome">Loading conflict...</div>;
  if (data.binary) return <BinaryConflict path={path} data={data} />;
  return <MergeEditor path={path} data={data} />;
}

function BinaryConflict({ path, data }: { path: string; data: MergeData }) {
  const take = async (side: "ours" | "theirs") => {
    await repo().acceptSide([path], side);
    await refreshAll();
    closeTab("merge:" + path);
    notifyIfAllResolved();
  };
  return (
    <div className="welcome">
      <div className="col" style={{ gap: 10, alignItems: "center" }}>
        <div>Conflict in a binary or non-UTF-8 file: {path}</div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn" onClick={() => take("ours")}>Accept Left ({data.labels.left})</button>
          <button className="btn" onClick={() => take("theirs")}>Accept Right ({data.labels.right})</button>
        </div>
      </div>
    </div>
  );
}

const TRACK = { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges };
const LH = 20;
let seq = 0;

type Pane = "left" | "center" | "right";

function sideType(bLen: number, sLen: number) {
  return bLen === 0 ? "ins" : sLen === 0 ? "del" : "mod";
}

function MergeEditor({ path, data }: { path: string; data: MergeData }) {
  const hostL = useRef<HTMLDivElement>(null);
  const hostC = useRef<HTMLDivElement>(null);
  const hostR = useRef<HTMLDivElement>(null);
  const ed = useRef<Record<Pane, monaco.editor.IStandaloneCodeEditor | null>>({ left: null, center: null, right: null });
  const blocks = useRef<Block[]>([]);
  const decos = useRef<Record<Pane, monaco.editor.IEditorDecorationsCollection | null>>({ left: null, center: null, right: null });
  const [, setVer] = useState(0);
  const bump = useCallback(() => setVer((v) => v + 1), []);
  const lastSet = useRef<Record<Pane, number>>({ left: -999, center: -999, right: -999 });
  const [busy, setBusy] = useState(false);

  const model = () => ed.current.center!.getModel()!;

  // ---- block helpers
  const blockRange = (b: Block) => model().getDecorationRange(b.id)!;
  const setRange = (b: Block, startLine: number, len: number) => {
    b.id = model().deltaDecorations([b.id], [{ range: new monaco.Range(startLine, 1, startLine + len, 1), options: TRACK }])[0];
  };

  const recompute = useCallback(() => {
    const m = ed.current.center?.getModel();
    if (!m) return;
    for (const b of blocks.current) {
      const r = m.getDecorationRange(b.id);
      if (!r) continue;
      const txt = norm(m.getValueInRange(r));
      const key = linesToText;
      let st: BState;
      if (txt === key(b.baseL)) st = "base";
      else if (txt === key(b.oursL)) st = "left";
      else if (txt === key(b.theirsL)) st = "right";
      else if (txt === key([...b.oursL, ...b.theirsL]) || txt === key([...b.theirsL, ...b.oursL])) st = "both";
      else st = "edited";
      if (st !== "base" && st !== "right") b.rejected.left = false;
      if (st !== "base" && st !== "left") b.rejected.right = false;
      b.state = st;
    }
  }, []);

  const unresolved = () => blocks.current.filter((b) => b.r.kind === "conflict" && b.state === "base" && !keepsBase(b));

  const refreshVisuals = useCallback(() => {
    const m = ed.current.center?.getModel();
    if (!m) return;
    const side = (pane: "left" | "right") => {
      const out: monaco.editor.IModelDeltaDecoration[] = [];
      const lm = ed.current[pane]?.getModel();
      if (!lm) return out;
      for (const b of blocks.current) {
        if (b.r.kind === "same" || b.r.kind === (pane === "left" ? "right" : "left")) continue;
        const start = pane === "left" ? b.r.oStart : b.r.tStart;
        const len = pane === "left" ? b.r.oLen : b.r.tLen;
        const cls = b.r.kind === "conflict" ? "mt-conflict" : "mt-" + sideType(b.r.bLen, len);
        if (len > 0) out.push({ range: new monaco.Range(start + 1, 1, start + len, 1), options: { isWholeLine: true, className: cls } });
        else {
          const ln = Math.min(start + 1, lm.getLineCount());
          out.push({ range: new monaco.Range(ln, 1, ln, 1), options: { isWholeLine: true, className: start + 1 > lm.getLineCount() ? "mt-empty-bottom" : "mt-empty-top" } });
        }
      }
      return out;
    };
    decos.current.left?.set(side("left") ?? []);
    decos.current.right?.set(side("right") ?? []);
    const c: monaco.editor.IModelDeltaDecoration[] = [];
    for (const b of blocks.current) {
      if (b.r.kind === "same") continue;
      const r = m.getDecorationRange(b.id);
      if (!r) continue;
      const len = r.endLineNumber - r.startLineNumber;
      const unres = b.state === "base" && !keepsBase(b);
      const cls = b.r.kind === "conflict" ? (unres ? "mt-conflict" : "mt-resolved") : unres ? "mt-" + sideType(b.r.bLen, b.r.kind === "left" ? b.r.oLen : b.r.tLen) : "mt-resolved";
      if (len > 0) c.push({ range: new monaco.Range(r.startLineNumber, 1, r.endLineNumber - 1, 1), options: { isWholeLine: true, className: cls } });
      else {
        const ln = Math.min(r.startLineNumber, m.getLineCount());
        c.push({ range: new monaco.Range(ln, 1, ln, 1), options: { isWholeLine: true, className: r.startLineNumber > m.getLineCount() ? "mt-empty-bottom" : "mt-empty-top" } });
      }
    }
    decos.current.center?.set(c);
  }, []);

  const replaceBlock = (b: Block, lines: string[]) => {
    const e = ed.current.center!;
    const r = blockRange(b);
    e.pushUndoStop();
    e.executeEdits("merge", [{ range: new monaco.Range(r.startLineNumber, 1, r.endLineNumber, 1), text: linesToText(lines).replace(/\n/g, data.eol) }]);
    e.pushUndoStop();
    setRange(b, r.startLineNumber, lines.length);
    recompute();
    refreshVisuals();
    bump();
  };
  const acceptLeft = (b: Block) => replaceBlock(b, b.oursL);
  const acceptRight = (b: Block) => replaceBlock(b, b.theirsL);
  const acceptBoth = (b: Block, leftFirst: boolean) => replaceBlock(b, leftFirst ? [...b.oursL, ...b.theirsL] : [...b.theirsL, ...b.oursL]);
  const takeBase = (b: Block) => {
    replaceBlock(b, b.baseL);
    b.rejected = { left: true, right: true };
    refreshVisuals();
    bump();
  };
  /** Turn down the change of one side; what was taken from the other side or typed by hand stays. */
  const reject = (b: Block, side: "left" | "right") => {
    if (b.state === side) replaceBlock(b, b.baseL);
    else if (b.state === "both") replaceBlock(b, side === "left" ? b.theirsL : b.oursL);
    b.rejected[side] = true;
    refreshVisuals();
    bump();
  };

  const applyNonConflicting = (which: "left" | "right" | "all") => {
    for (const b of blocks.current) {
      if (b.state !== "base" || keepsBase(b)) continue;
      if (b.r.kind === "left" && which !== "right") replaceBlock(b, b.oursL);
      else if (b.r.kind === "right" && which !== "left") replaceBlock(b, b.theirsL);
    }
  };
  const resolveSimple = () => {
    const strip = (ls: string[]) => ls.map((l) => l.replace(/\s+/g, "")).join("\n");
    for (const b of blocks.current) if (b.r.kind === "conflict" && b.state === "base" && !keepsBase(b) && strip(b.oursL) === strip(b.theirsL)) replaceBlock(b, b.oursL);
  };

  const setWhole = (side: "left" | "right") => {
    const m = model();
    const lines = side === "left" ? data.ours : data.theirs;
    m.setValue(linesToText(lines).replace(/\n/g, data.eol));
    for (const b of blocks.current) {
      const start = side === "left" ? b.r.oStart : b.r.tStart;
      const len = side === "left" ? b.r.oLen : b.r.tLen;
      setRange(b, start + 1, len);
      b.rejected = { left: false, right: false };
    }
    recompute();
    refreshVisuals();
    bump();
  };

  // ---- navigation
  const navigate = (dir: 1 | -1) => {
    const e = ed.current.center!;
    let list = unresolved();
    if (!list.length) list = blocks.current.filter((b) => b.r.kind !== "same");
    if (!list.length) return;
    const cur = e.getPosition()?.lineNumber ?? 1;
    const lines = list.map((b) => ({ b, line: blockRange(b).startLineNumber }));
    let t = dir > 0 ? lines.find((x) => x.line > cur) : [...lines].reverse().find((x) => x.line < cur);
    if (!t) t = dir > 0 ? lines[0] : lines[lines.length - 1];
    e.setPosition({ lineNumber: Math.min(t.line, model().getLineCount()), column: 1 });
    e.revealLineInCenter(t.line);
    e.focus();
  };

  // ---- scroll sync
  const anchors = (pane: Pane): [number, number][] => {
    const bl = data.base.length;
    const a: [number, number][] = [[0, 0]];
    if (pane === "center") {
      const m = model();
      for (const b of blocks.current) {
        const r = m.getDecorationRange(b.id);
        if (r) a.push([b.r.bStart, r.startLineNumber - 1], [b.r.bStart + b.r.bLen, r.endLineNumber - 1]);
      }
      a.push([bl, m.getLineCount() - 1]);
    } else {
      for (const r of data.regions) {
        const s = pane === "left" ? r.oStart : r.tStart;
        const l = pane === "left" ? r.oLen : r.tLen;
        a.push([r.bStart, s], [r.bStart + r.bLen, s + l]);
      }
      a.push([bl, pane === "left" ? data.ours.length : data.theirs.length]);
    }
    return a;
  };
  const interp = (a: [number, number][], from: 0 | 1, v: number): number => {
    const to = from === 0 ? 1 : 0;
    let k = -1;
    for (let i = 0; i < a.length; i++) if (a[i][from] <= v) k = i;
    if (k < 0) return v - a[0][from] + a[0][to];
    if (k === a.length - 1) return a[k][to] + (v - a[k][from]);
    const d = a[k + 1][from] - a[k][from];
    if (d <= 0) return a[k][to];
    return a[k][to] + ((v - a[k][from]) * (a[k + 1][to] - a[k][to])) / d;
  };
  const syncFrom = (src: Pane, scrollTop: number) => {
    if (Math.abs(scrollTop - lastSet.current[src]) < 1) {
      lastSet.current[src] = -999;
      return;
    }
    const sa = anchors(src);
    // anchors are [base, line]; map line -> base -> line
    const b = interp(sa, 1, scrollTop / LH);
    (["left", "center", "right"] as Pane[]).forEach((p) => {
      if (p === src || !ed.current[p]) return;
      const top = Math.max(0, interp(anchors(p), 0, b) * LH);
      lastSet.current[p] = top;
      ed.current[p]!.setScrollTop(top);
    });
  };

  // ---- setup
  useEffect(() => {
    const id = ++seq;
    const lang = languageFor(path);
    const opts: monaco.editor.IStandaloneEditorConstructionOptions = { ...EDITOR_OPTIONS, folding: false, overviewRulerLanes: 0, scrollBeyondLastLine: false, lineNumbersMinChars: 3 };
    const mk = (host: HTMLElement, text: string, name: string, readOnly: boolean) => {
      const m = monaco.editor.createModel(text, lang, monaco.Uri.parse(`merge-${name}://${id}/${path}`));
      if (data.eol === "\r\n") m.setEOL(monaco.editor.EndOfLineSequence.CRLF);
      return { e: monaco.editor.create(host, { ...opts, model: m, readOnly, domReadOnly: readOnly }), m };
    };
    const L = mk(hostL.current!, data.oursText, "left", true);
    const R = mk(hostR.current!, data.theirsText, "right", true);

    // initial result: base with non-conflicting changes applied; conflicts keep base text
    const result: string[] = [];
    let pos = 0;
    const pending: { start: number; len: number; r: Region }[] = [];
    for (const r of data.regions) {
      result.push(...data.base.slice(pos, r.bStart));
      const start = result.length;
      const lines = r.kind === "conflict" ? data.base.slice(r.bStart, r.bStart + r.bLen) : r.kind === "right" ? data.theirs.slice(r.tStart, r.tStart + r.tLen) : data.ours.slice(r.oStart, r.oStart + r.oLen);
      result.push(...lines);
      pending.push({ start, len: lines.length, r });
      pos = r.bStart + r.bLen;
    }
    result.push(...data.base.slice(pos));
    const C = mk(hostC.current!, linesToText(result).replace(/\n/g, data.eol), "result", false);
    ed.current = { left: L.e, center: C.e, right: R.e };
    decos.current = { left: L.e.createDecorationsCollection(), center: C.e.createDecorationsCollection(), right: R.e.createDecorationsCollection() };
    blocks.current = pending.map((p) => ({
      r: p.r,
      baseL: data.base.slice(p.r.bStart, p.r.bStart + p.r.bLen),
      oursL: data.ours.slice(p.r.oStart, p.r.oStart + p.r.oLen),
      theirsL: data.theirs.slice(p.r.tStart, p.r.tStart + p.r.tLen),
      id: C.m.deltaDecorations([], [{ range: new monaco.Range(p.start + 1, 1, p.start + 1 + p.len, 1), options: TRACK }])[0],
      state: "base",
      rejected: { left: false, right: false },
    }));
    recompute();
    refreshVisuals();
    bump();

    const subs: monaco.IDisposable[] = [];
    subs.push(C.m.onDidChangeContent(() => {
      setCloseGuard("merge:" + path, async () => (await messageDialog("Cancel Merge", `Discard the merge result of ${path}?`, [
        { key: "discard", text: "Discard", primary: true },
        { key: "back", text: "Back to Merge" },
      ], { icon: "warning" })) === "discard");
      recompute();
      refreshVisuals();
      bump();
    }));
    (["left", "center", "right"] as Pane[]).forEach((p) => {
      subs.push(ed.current[p]!.onDidScrollChange((ev) => {
        if (ev.scrollTopChanged) syncFrom(p, ev.scrollTop);
        bump();
      }));
      subs.push(ed.current[p]!.onDidLayoutChange(() => bump()));
    });
    // right-click menu on the result: resolve the change under the cursor
    subs.push(C.e.onContextMenu((ev) => {
      const line = ev.target.position?.lineNumber ?? C.e.getPosition()?.lineNumber ?? 1;
      const b = blocks.current.find((x) => {
        if (x.r.kind === "same") return false;
        const r = C.m.getDecorationRange(x.id)!;
        return line >= r.startLineNumber && (line < r.endLineNumber || (r.endLineNumber === r.startLineNumber && line === r.startLineNumber));
      });
      const items: Parameters<typeof showMenu>[2] = b
        ? [
            { text: "Accept Left", action: () => acceptLeft(b) },
            { text: "Accept Right", action: () => acceptRight(b) },
            { text: "Accept Both (Left, then Right)", hidden: b.r.kind !== "conflict", action: () => acceptBoth(b, true) },
            { text: "Accept Both (Right, then Left)", hidden: b.r.kind !== "conflict", action: () => acceptBoth(b, false) },
            { text: "Ignore (use base)", action: () => takeBase(b) },
            "-",
          ]
        : [];
      items.push({ text: "Copy", shortcut: "Ctrl+C", action: () => void C.e.trigger("menu", "editor.action.clipboardCopyAction", null) });
      showMenu(ev.event.posx, ev.event.posy, items);
    }));
    for (const p of ["left", "right"] as const) {
      const e = p === "left" ? L.e : R.e;
      subs.push(e.onContextMenu((ev) => {
        const line = ev.target.position?.lineNumber ?? 1;
        const b = blocks.current.find((x) => {
          if (x.r.kind === "same") return false;
          const s = p === "left" ? x.r.oStart : x.r.tStart;
          const l = p === "left" ? x.r.oLen : x.r.tLen;
          return line - 1 >= s && line - 1 < s + Math.max(l, 1);
        });
        showMenu(ev.event.posx, ev.event.posy, [
          ...(b ? ([{ text: p === "left" ? "Accept Left" : "Accept Right", action: () => (p === "left" ? acceptLeft(b) : acceptRight(b)) }, "-"] as Parameters<typeof showMenu>[2]) : []),
          { text: "Copy", shortcut: "Ctrl+C", action: () => void e.trigger("menu", "editor.action.clipboardCopyAction", null) },
        ]);
      }));
    }
    // first conflict
    setTimeout(() => {
      const first = blocks.current.find((b) => b.r.kind === "conflict") ?? blocks.current.find((b) => b.r.kind !== "same");
      if (first) {
        const r = C.m.getDecorationRange(first.id);
        if (r) {
          C.e.revealLineInCenter(r.startLineNumber);
          syncFrom("center", C.e.getScrollTop());
        }
      }
    }, 50);

    return () => {
      setCloseGuard("merge:" + path, null);
      subs.forEach((s) => s.dispose());
      [L, C, R].forEach((x) => {
        x.e.dispose();
        x.m.dispose();
      });
      ed.current = { left: null, center: null, right: null };
      blocks.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, data]);

  // ---- bottom buttons
  const finish = async (text: string | null, side?: "ours" | "theirs") => {
    setBusy(true);
    try {
      if (side) await repo().acceptSide([path], side);
      else await repo().markResolved(path, text!);
      await refreshAll();
      closeTab("merge:" + path);
      notifyIfAllResolved();
    } catch (e: any) {
      notify({ type: "error", title: "Merge failed", message: String(e?.message || e) });
      setBusy(false);
    }
  };
  const acceptWhole = async (side: "left" | "right") => {
    const exists = side === "left" ? data.oursExists : data.theirsExists;
    if (!exists) return finish(null, side === "left" ? "ours" : "theirs");
    setWhole(side);
  };
  const apply = async () => {
    const left = unresolved().length;
    if (left > 0) {
      const a = await messageDialog("Unprocessed Changes", `There ${left === 1 ? "is" : "are"} ${left} unresolved conflict${left === 1 ? "" : "s"}. Do you want to save the current result anyway?`, [
        { key: "save", text: "Save Current Result", primary: true },
        { key: "back", text: "Back to Resolving" },
      ], { icon: "warning" });
      if (a !== "save") return;
    }
    let text = model().getValue();
    if (!data.finalNewline && text.endsWith(data.eol)) text = text.slice(0, -data.eol.length);
    await finish(data.bom + text);
  };

  // ---- render
  const remaining = unresolved().length;
  const conflictsTotal = blocks.current.filter((b) => b.r.kind === "conflict").length;
  const pos = (pane: "left" | "right", start: number) => {
    const e = ed.current[pane];
    if (!e) return -100;
    const lm = e.getModel()!;
    return e.getTopForLineNumber(Math.min(start + 1, lm.getLineCount())) - e.getScrollTop();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "F7") navigate(e.shiftKey ? -1 : 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const gutter = (pane: "left" | "right") => (
    <div className="mt-gutter">
      {blocks.current
        .filter((b) => b.r.kind !== "same" && b.r.kind !== (pane === "left" ? "right" : "left"))
        .map((b, i) => {
          const y = pos(pane, pane === "left" ? b.r.oStart : b.r.tStart);
          const applied = b.state === (pane === "left" ? "left" : "right") || b.state === "both";
          return (
            <div key={i} className="mt-btns" style={{ top: y, flexDirection: pane === "left" ? "row" : "row-reverse" }}>
              <button className="mt-btn" title={pane === "left" ? "Accept Left" : "Accept Right"} disabled={applied} onClick={() => (pane === "left" ? acceptLeft(b) : acceptRight(b))}>
                {pane === "left" ? "»" : "«"}
              </button>
              <button className="mt-btn" title={pane === "left" ? "Ignore Left" : "Ignore Right"} disabled={b.rejected[pane]} onClick={() => reject(b, pane)}>{"✕"}</button>
            </div>
          );
        })}
    </div>
  );

  return (
    <div className="col grow merge-tool" style={{ height: "100%" }} onKeyDownCapture={onKey}>
      <div className="toolbar" style={{ borderBottom: "1px solid var(--border-2)", height: 34 }}>
        <button className="tbtn" title={withKeys("Previous Conflict (Shift+F7)")} onClick={() => navigate(-1)}><Icon name="previousOccurence" /></button>
        <button className="tbtn" title={withKeys("Next Conflict (F7)")} onClick={() => navigate(1)}><Icon name="nextOccurence" /></button>
        <span className="tsep" />
        <span className="dim" style={{ padding: "0 4px" }}>Apply non-conflicting changes:</span>
        <button className="tbtn" title="Apply Non-Conflicting Changes from the Left Side" onClick={() => applyNonConflicting("left")}>Left</button>
        <button className="tbtn" title="Apply All Non-Conflicting Changes" onClick={() => applyNonConflicting("all")}>All</button>
        <button className="tbtn" title="Apply Non-Conflicting Changes from the Right Side" onClick={() => applyNonConflicting("right")}>Right</button>
        <span className="tsep" />
        <button className="tbtn" title="Resolve Simple Conflicts" onClick={resolveSimple}>Resolve Simple Conflicts</button>
        <span className="grow" />
        <span className={remaining ? "" : "dim"} style={{ paddingRight: 10, color: remaining ? "var(--st-conflict)" : undefined }}>
          {remaining ? `${remaining} conflict${remaining === 1 ? "" : "s"} remaining` : conflictsTotal ? "All conflicts resolved" : "No conflicts"}
        </span>
      </div>
      <div className="mt-headers">
        <div className="mt-h" title={data.labels.left}>{data.labels.left}{!data.oursExists && " (deleted)"}</div>
        <div className="mt-gut-sp" />
        <div className="mt-h mt-h-c">Result</div>
        <div className="mt-gut-sp" />
        <div className="mt-h" title={data.labels.right}>{data.labels.right}{!data.theirsExists && " (deleted)"}</div>
      </div>
      <div className="mt-panes grow">
        <div className="mt-pane"><div ref={hostL} className="mt-host" /></div>
        {gutter("left")}
        <div className="mt-pane mt-center"><div ref={hostC} className="mt-host" /></div>
        {gutter("right")}
        <div className="mt-pane"><div ref={hostR} className="mt-host" /></div>
      </div>
      <div className="dfooter mt-footer">
        <span className="dim ellipsis left" style={{ marginRight: "auto" }}>{path}</span>
        <button className="btn" disabled={busy} onClick={() => acceptWhole("left")}>Accept Left</button>
        <button className="btn" disabled={busy} onClick={() => acceptWhole("right")}>Accept Right</button>
        <button className="btn primary" disabled={busy} onClick={apply}>Apply</button>
        <button className="btn" disabled={busy} onClick={() => void requestCloseTab("merge:" + path)}>Cancel</button>
      </div>
    </div>
  );
}
