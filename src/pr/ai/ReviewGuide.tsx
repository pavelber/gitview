// The review guide tab of a pull request. Three ways through the same explanation:
//   Map    — the whole PR on one page (ChangeMap);
//   Route  — chapter by chapter in the order the agent proposes;
//   Files  — file by file in your own order, each file with its own short explanation.
// In Route and Files the diff shows the explanation notes above the code; the current one is highlighted.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { clickable } from "../../ui/a11y";
import type { PrData } from "../model";
import { diffChain } from "../model";
import { DiffViewer } from "../../editor/DiffViewer";
import { Split } from "../../ui/Split";
import { Icon } from "../../ui/Icon";
import { showMenu } from "../../ui/overlays";
import { openSettings } from "../../settings/SettingsDialog";
import { ChangeMap } from "./ChangeMap";
import { ExplainStatus } from "./ExplainStatus";
import { DetailSwitch, KIND_LABEL, Prose, Sparkle, useDetail } from "./ui";
import { setActive } from "./state";
import { aiSettings, subscribeAiSettings, type StartMode } from "./settings";
import { explain, loadCached, useExplain } from "./store";
import type { Anchor, Explanation } from "./types";

export function ReviewGuide({ d }: { d: PrData }) {
  const st = useExplain(d.key);
  const language = useSyncExternalStore(subscribeAiSettings, () => aiSettings().language);
  useEffect(() => {
    loadCached(d); // also when the language changes: each language has its own explanation
  }, [d.key, d.head, language]);
  if (st.status !== "done") return <ExplainStatus d={d} st={st} />;
  return <Guide d={d} x={st.x} />;
}

interface Note {
  id: string;
  a: Anchor;
  chapter?: number; // index of the chapter for notes on the route
}

const LANG_SHORT: Record<string, string> = { English: "EN", Русский: "RU", Українська: "UK", עברית: "HE", Deutsch: "DE", Español: "ES", Français: "FR", Italiano: "IT", Polski: "PL", Português: "PT", 日本語: "JA", 中文: "ZH", 한국어: "KO" };

function Guide({ d, x }: { d: PrData; x: Explanation }) {
  const detail = useDetail();
  const [mode, setMode] = useState<StartMode>(() => aiSettings().startMode);

  const route: Note[] = useMemo(() => x.chapters.flatMap((c, ci) => c.anchors.map((a, ai) => ({ id: `ai:${c.id}:${ai}`, a, chapter: ci }))), [x]);
  const all: Note[] = useMemo(() => [...route, ...x.extraAnchors.map((a, i) => ({ id: `ai:extra:${i}`, a }))], [route, x]);
  const files = d.files;
  const notesOf = (path: string) => all.filter((n) => n.a.path === path).sort((p, q) => (p.a.side === q.a.side ? p.a.start - q.a.start : p.a.side === "left" ? -1 : 1));

  const [step, setStep] = useState(0);
  const [fileIdx, setFileIdx] = useState(0);
  const [fileNote, setFileNote] = useState(0);
  const [viewed, setViewed] = useState<Set<string>>(() => new Set());

  const current: Note | null = mode === "route" ? route[step] ?? null : mode === "files" ? notesOf(files[fileIdx]?.path ?? "")[fileNote] ?? null : null;
  const shownFile = mode === "route" && current ? Math.max(0, files.findIndex((f) => f.path === current.a.path)) : fileIdx;

  useEffect(() => {
    setActive(current?.id ?? null);
  }, [current?.id]);
  useEffect(() => () => setActive(null), []);
  useEffect(() => {
    document.querySelector(".ai-walk-body .ai-file-row.active, .ai-walk-body .ai-chapter.active")?.scrollIntoView({ block: "nearest" });
  }, [mode, fileIdx, step]);
  // J / K: next / previous step (Route) or file (Files).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || (e.target as HTMLElement)?.closest?.("input,textarea,.monaco-editor")) return;
      const dir = e.key === "j" ? 1 : e.key === "k" ? -1 : 0;
      if (!dir) return;
      if (mode === "route") setStep((s) => Math.max(0, Math.min(route.length - 1, s + dir)));
      else if (mode === "files") {
        setFileIdx((i) => Math.max(0, Math.min(files.length - 1, i + dir)));
        setFileNote(0);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, route.length, files.length]);

  const chain = useMemo(() => diffChain(d, files), [d, files]);
  const lang = x.meta.language;

  const modeSwitch = (
    <span className="ai-mode" role="radiogroup" aria-label="View">
      {(
        [
          ["map", "Map", "The whole pull request on one page: what it does, before → after, what to double-check"],
          ["route", "Route", "Chapter by chapter, in the order the explanation proposes"],
          ["files", "Files", "File by file, in your own order"],
        ] as const
      ).map(([m, label, tip]) => (
        <span key={m} className={"seg" + (mode === m ? " on" : "")} {...clickable(() => setMode(m), "radio")} aria-checked={mode === m} title={tip}>
          {label}
        </span>
      ))}
    </span>
  );
  const tools = (
    <>
      <span className="ai-lang" title={`Explanations in ${lang}, written by ${x.meta.agent}. Change the language in Settings.`} {...clickable(() => openSettings("ai"))}>
        {LANG_SHORT[lang] ?? lang.slice(0, 2).toUpperCase()}
      </span>
      <button
        className="tbtn"
        title="More"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          showMenu(r.left, r.bottom + 2, [
            { text: "Explain Again", action: () => explain(d) },
            { text: "Explanation Settings…", action: () => openSettings("ai") },
          ]);
        }}
      >
        <Icon name="settings" />
      </button>
    </>
  );

  if (mode === "map")
    return (
      <ChangeMap
        d={d}
        x={x}
        embed={{
          head: (
            <div className="ai-map-modebar">
              <Sparkle size={16} />
              <span className="ai-map-title">Review Guide</span>
              {modeSwitch}
              <span className="grow" />
              <DetailSwitch />
              {tools}
              {route.length > 0 && (
                <button className="btn primary" onClick={() => (setStep(0), setMode("route"))}>
                  Start Route →
                </button>
              )}
            </div>
          ),
          openChapter: (ci) => {
            setStep(Math.max(0, route.findIndex((n) => n.chapter === ci)));
            setMode("route");
          },
          openFile: (path, line) => {
            const fi = files.findIndex((f) => f.path === path);
            if (fi < 0) return;
            const ns = notesOf(path);
            const ni = line === undefined ? 0 : ns.findIndex((n) => n.a.start <= line && line <= Math.max(n.a.end, n.a.start + 2));
            setFileIdx(fi);
            setFileNote(Math.max(0, ni));
            setMode("files");
          },
        }}
      />
    );

  const nav =
    mode === "route" ? (
      <>
        <button className="btn" disabled={step === 0} onClick={() => setStep(step - 1)} title="Previous (K)">
          ← Back
        </button>
        <span className="dim">
          Step {Math.min(step + 1, route.length)} of {route.length}
        </span>
        <button className="btn primary" disabled={step >= route.length - 1} onClick={() => setStep(step + 1)} title="Next (J)">
          Next →
        </button>
      </>
    ) : (
      <>
        <button
          className="btn"
          disabled={fileIdx === 0}
          title="Previous file (K)"
          onClick={() => {
            setFileIdx(fileIdx - 1);
            setFileNote(0);
          }}
        >
          ← Previous
        </button>
        <span className="dim">
          File {fileIdx + 1} of {files.length}
        </span>
        <button
          className="btn primary"
          disabled={fileIdx === files.length - 1}
          title="Mark as viewed and go to the next file (J)"
          onClick={() => {
            setViewed(new Set(viewed).add(files[fileIdx].path));
            setFileIdx(fileIdx + 1);
            setFileNote(0);
          }}
        >
          Viewed, Next →
        </button>
      </>
    );

  return (
    <Split dir="h" initial={420} persistKey="ai-guide" min={320}>
      <div className="ai-walk">
        <div className="ai-walk-head">
          <Sparkle />
          <b>Review Guide</b>
          <span className="grow" />
          {tools}
        </div>
        <div className="ai-guide-bar">
          {modeSwitch}
          <span className="grow" />
          <DetailSwitch />
        </div>
        <div className="ai-progress-line">
          {mode === "route" ? (
            <>
              <div className="pr-progress">
                <div style={{ width: `${route.length ? ((step + 1) * 100) / route.length : 0}%`, background: "var(--ai)" }} />
              </div>
              <span className="dim">
                {Math.min(step + 1, route.length)}/{route.length} steps
              </span>
            </>
          ) : (
            <>
              <div className="pr-progress">
                <div style={{ width: `${(viewed.size * 100) / Math.max(1, files.length)}%` }} />
              </div>
              <span className="dim">
                {viewed.size}/{files.length} viewed
              </span>
            </>
          )}
        </div>

        <div className="ai-walk-body">
          <div className="ai-summary">
            <Prose text={x.summary[detail] ?? x.summary[1]} />
          </div>

          {mode === "route" && route.length === 0 && <div className="dim">This explanation has no route. Use Files.</div>}
          {mode === "route"
            ? x.chapters.map((c, ci) => {
                const active = current?.chapter === ci;
                const [kind, color] = KIND_LABEL[c.kind] ?? KIND_LABEL.behavior;
                return (
                  <div key={c.id} className={"ai-chapter" + (active ? " active" : "")} {...clickable(() => !active && c.anchors.length > 0 && setStep(route.findIndex((s) => s.chapter === ci)))} aria-expanded={active}>
                    <div className="ai-chapter-title">
                      <span className="ai-num">{ci + 1}</span>
                      <Prose text={c.title} />
                      <span className="ai-kind" style={{ color, borderColor: color + "77" }}>
                        {kind}
                      </span>
                    </div>
                    {active && (
                      <>
                        <div className="ai-chapter-text">
                          <Prose text={c.text[detail] ?? c.text[1]} />
                        </div>
                        <div className="ai-steps">
                          {route.map((n, si) =>
                            n.chapter !== ci ? null : (
                              <div key={n.id} className={"ai-step" + (si === step ? " on" : "")} {...clickable((e) => (e.stopPropagation(), setStep(si)))}>
                                <div className="ai-step-loc">
                                  {n.a.path.split("/").pop()}:{n.a.start}
                                  {n.a.end !== n.a.start ? `–${n.a.end}` : ""} {n.a.side === "left" ? "(removed)" : ""}
                                </div>
                                <Prose text={n.a.text[detail] ?? n.a.text[1]} />
                              </div>
                            ),
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })
            : files.map((f, fi) => {
                const active = fi === fileIdx;
                const notes = notesOf(f.path);
                const note = x.files[f.path]?.text;
                return (
                  <div
                    key={f.path}
                    className={"ai-file-row" + (active ? " active" : "")}
                    {...clickable(() => {
                      if (active) return;
                      setFileIdx(fi);
                      setFileNote(0);
                    })}
                    aria-expanded={active}
                  >
                    <div className="ai-file-head">
                      <input
                        type="checkbox"
                        checked={viewed.has(f.path)}
                        title="Viewed"
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => {
                          const v = new Set(viewed);
                          if (v.has(f.path)) v.delete(f.path);
                          else v.add(f.path);
                          setViewed(v);
                        }}
                      />
                      <span className={"ai-file-name st-" + f.kind} title={f.path}>
                        {f.path.split("/").pop()}
                      </span>
                      <span className="dim ai-file-dir ellipsis">{f.path.split("/").slice(0, -1).join("/")}</span>
                      <span className="grow" />
                      {notes.length > 0 && (
                        <span className="ai-note-count" title={`${notes.length} note(s)`}>
                          ✦{notes.length}
                        </span>
                      )}
                      <span className="pr-file-stat">
                        {f.additions ? <span className="add">+{f.additions}</span> : null}
                        {f.deletions ? <span className="del">−{f.deletions}</span> : null}
                      </span>
                    </div>
                    {note && (note[1] || note[0]) && (
                      <div className="ai-file-note">
                        <Prose text={(active ? note[detail] : note[0]) ?? note[1]} />
                      </div>
                    )}
                    {active && notes.length > 0 && (
                      <div className="ai-steps">
                        {notes.map((n, ni) => (
                          <div key={n.id} className={"ai-step" + (ni === fileNote ? " on" : "")} {...clickable((e) => (e.stopPropagation(), setFileNote(ni)))}>
                            <div className="ai-step-loc">
                              {n.a.start}
                              {n.a.end !== n.a.start ? `–${n.a.end}` : ""} {n.a.side === "left" ? "(removed)" : ""}
                              {n.chapter !== undefined && <span className="ai-step-chapter"> · chapter {n.chapter + 1}</span>}
                            </div>
                            <Prose text={n.a.text[detail] ?? n.a.text[1]} />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
        </div>
        <div className="ai-walk-nav">{nav}</div>
      </div>
      <div className="col grow" style={{ height: "100%", minWidth: 0 }}>
        <div className="ai-walk-file">
          <span className="dim">{mode === "route" ? "Route →" : "File:"}</span> {files[shownFile]?.path}
        </div>
        <div className="grow" style={{ position: "relative" }}>
          <div style={{ position: "absolute", inset: 0, display: "flex" }}>
            <DiffViewer tabId="ai-guide" chain={chain} index={shownFile} focus={current ? { side: current.a.side, start: current.a.start, end: current.a.end } : null} />
          </div>
        </div>
      </div>
    </Split>
  );
}
