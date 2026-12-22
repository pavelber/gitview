// The review guide tab of a pull request. Three ways through the same explanation:
//   Map    — the whole PR on one page (ChangeMap);
//   Route  — chapter by chapter in the order the agent proposes;
//   Files  — file by file in your own order, each file with its own short explanation.
// In Route and Files the diff shows the explanation notes above the code; the current one is highlighted.
import { useEffect, useMemo } from "react";
import type { GhRepo } from "../../github/api";
import { clickable } from "../../ui/a11y";
import type { PrData } from "../model";
import { diffChain } from "../model";
import { usePr } from "../common";
import { setViewed, useViewed } from "../viewed";
import { DiffViewer } from "../../editor/DiffViewer";
import { Split } from "../../ui/Split";
import { Icon } from "../../ui/Icon";
import { showMenu } from "../../ui/overlays";
import { openSettings } from "../../settings/SettingsDialog";
import { ChangeMap } from "./ChangeMap";
import { ExplainStatus } from "./ExplainStatus";
import { FilesList, RouteList } from "./GuideLists";
import { currentOf, goTo, notesOf, routeOf, usePlace, type GuidePlace } from "./guideState";
import { DetailSwitch, Prose, Sparkle, useDetail } from "./ui";
import { setActive } from "./state";
import { explain, useExplain } from "./store";
import type { Explanation } from "./types";

export function ReviewGuide({ gh, n }: { gh: GhRepo; n: number }) {
  const e = usePr(gh, n); // the tab stays open while the pull request is refreshed
  if (!e.data) return <div className="welcome">{e.error ? String((e.error as any)?.message || e.error) : "Loading…"}</div>;
  return <Explained d={e.data} />;
}

function Explained({ d }: { d: PrData }) {
  const st = useExplain(d);
  return st.status === "done" ? <Guide d={d} x={st.x} /> : <ExplainStatus d={d} st={st} />;
}

const LANG_SHORT: Record<string, string> = { English: "EN", Русский: "RU", Українська: "UK", עברית: "HE", Deutsch: "DE", Español: "ES", Français: "FR", Italiano: "IT", Polski: "PL", Português: "PT", 日本語: "JA", 中文: "ZH", 한국어: "KO" };

function Guide({ d, x }: { d: PrData; x: Explanation }) {
  const detail = useDetail();
  const place = usePlace(d.key, x);
  const viewed = useViewed(d);
  const go = (p: Partial<GuidePlace>) => goTo(d.key, x, p);
  const { mode, step } = place;
  const files = d.files;
  const route = useMemo(() => routeOf(x), [x]);
  const { note: current, file: shownFile } = currentOf(d, x, place);
  const showFile = (file: number, note = 0) => go({ mode: "files", file, note });

  useEffect(() => {
    setActive(current?.id ?? null);
  }, [current?.id]);
  useEffect(() => () => setActive(null), []);
  useEffect(() => {
    document.querySelector(".ai-walk-body .ai-file-row.active, .ai-walk-body .ai-chapter.active")?.scrollIntoView({ block: "nearest" });
  }, [mode, shownFile, step]);
  // J / K: next / previous step (Route) or file (Files).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || (e.target as HTMLElement)?.closest?.("input,textarea,.monaco-editor")) return;
      const dir = e.key === "j" ? 1 : e.key === "k" ? -1 : 0;
      if (!dir) return;
      if (mode === "route") go({ step: Math.max(0, Math.min(route.length - 1, step + dir)) });
      else if (mode === "files") go({ file: Math.max(0, Math.min(files.length - 1, shownFile + dir)), note: 0 });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, step, shownFile, route, files]);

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
        <span key={m} className={"seg" + (mode === m ? " on" : "")} {...clickable(() => go({ mode: m }), "radio")} aria-checked={mode === m} title={tip}>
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
                <button className="btn primary" onClick={() => go({ mode: "route", step: 0 })}>
                  Start Route →
                </button>
              )}
            </div>
          ),
          openChapter: (ci) => {
            go({ mode: "route", step: Math.max(0, route.findIndex((n) => n.chapter === ci)) });
          },
          openFile: (path, line) => {
            const fi = files.findIndex((f) => f.path === path);
            if (fi < 0) return;
            const ns = notesOf(x, path);
            const ni = line === undefined ? 0 : ns.findIndex((n) => n.a.start <= line && line <= Math.max(n.a.end, n.a.start + 2));
            showFile(fi, Math.max(0, ni));
          },
        }}
      />
    );

  const lastFile = shownFile === files.length - 1;
  const nav =
    mode === "route" ? (
      <>
        <button className="btn" disabled={step === 0} onClick={() => go({ step: step - 1 })} title="Previous (K)">
          ← Back
        </button>
        <span className="dim">
          Step {Math.min(step + 1, route.length)} of {route.length}
        </span>
        <button className="btn primary" disabled={step >= route.length - 1} onClick={() => go({ step: step + 1 })} title="Next (J)">
          Next →
        </button>
      </>
    ) : (
      <>
        <button className="btn" disabled={shownFile === 0} title="Previous file (K)" onClick={() => showFile(shownFile - 1)}>
          ← Previous
        </button>
        <span className="dim">
          File {shownFile + 1} of {files.length}
        </span>
        <button
          className="btn primary"
          disabled={!files.length || (lastFile && viewed.has(files[shownFile].path))}
          title={lastFile ? "Mark as viewed" : "Mark as viewed and go to the next file (J: go without marking)"}
          onClick={() => {
            setViewed(d, [files[shownFile]], true);
            if (!lastFile) showFile(shownFile + 1);
          }}
        >
          {lastFile ? "Viewed" : "Viewed, Next →"}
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

          {mode === "route" ? <RouteList x={x} step={step} onStep={(s) => go({ step: s })} /> : <FilesList d={d} x={x} file={shownFile} note={place.note} onPlace={showFile} />}
        </div>
        <div className="ai-walk-nav">{nav}</div>
      </div>
      <div className="col grow" style={{ height: "100%", minWidth: 0 }}>
        <div className="ai-walk-file">
          <span className="dim">{mode === "route" ? "Route →" : "File:"}</span> {files[shownFile]?.path}
        </div>
        <div className="grow" style={{ position: "relative" }}>
          <div style={{ position: "absolute", inset: 0, display: "flex" }}>
            <DiffViewer onIndex={showFile} chain={chain} index={shownFile} focus={current ? { side: current.a.side, start: current.a.start, end: current.a.end } : null} />
          </div>
        </div>
      </div>
    </Split>
  );
}
