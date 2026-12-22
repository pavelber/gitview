// The two lists of the review guide: chapters with their steps (Route) and files with their notes (Files).
import { clickable } from "../../ui/a11y";
import type { PrData } from "../model";
import { setViewed, useViewed } from "../viewed";
import { notesOf, routeOf } from "./guideState";
import type { Explanation } from "./types";
import { KIND_LABEL, Prose, useDetail } from "./ui";

export function RouteList({ x, step, onStep }: { x: Explanation; step: number; onStep: (step: number) => void }) {
  const detail = useDetail();
  const route = routeOf(x);
  if (!route.length) return <div className="dim">This explanation has no route. Use Files.</div>;
  return (
    <>
      {x.chapters.map((c, ci) => {
        const active = route[step]?.chapter === ci;
        const [kind, color] = KIND_LABEL[c.kind] ?? KIND_LABEL.behavior;
        return (
          <div key={c.id} className={"ai-chapter" + (active ? " active" : "")} {...clickable(() => !active && c.anchors.length > 0 && onStep(route.findIndex((s) => s.chapter === ci)))} aria-expanded={active}>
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
                      <div key={n.id} className={"ai-step" + (si === step ? " on" : "")} {...clickable((e) => (e.stopPropagation(), onStep(si)))}>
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
      })}
    </>
  );
}

export function FilesList({ d, x, file, note, onPlace }: { d: PrData; x: Explanation; file: number; note: number; onPlace: (file: number, note: number) => void }) {
  const detail = useDetail();
  const viewed = useViewed(d);
  return (
    <>
      {d.files.map((f, fi) => {
        const active = fi === file;
        const notes = notesOf(x, f.path);
        const about = x.files[f.path]?.text;
        return (
          <div
            key={f.path}
            className={"ai-file-row" + (active ? " active" : "")}
            {...clickable(() => {
              if (active) return;
              onPlace(fi, 0);
            })}
            aria-expanded={active}
          >
            <div className="ai-file-head">
              <input
                type="checkbox"
                checked={viewed.has(f.path)}
                title="Viewed"
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setViewed(d, [f], e.target.checked)}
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
            {about && (about[1] || about[0]) && (
              <div className="ai-file-note">
                <Prose text={(active ? about[detail] : about[0]) ?? about[1]} />
              </div>
            )}
            {active && notes.length > 0 && (
              <div className="ai-steps">
                {notes.map((n, ni) => (
                  <div key={n.id} className={"ai-step" + (ni === note ? " on" : "")} {...clickable((e) => (e.stopPropagation(), onPlace(fi, ni)))}>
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
    </>
  );
}
