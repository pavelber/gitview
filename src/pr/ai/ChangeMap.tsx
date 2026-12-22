// "Map" mode of the review guide: the whole PR on one page — what it does, behaviour before → after,
// intents (each linking to its code), what the lines are, risks, reading order.
import React from "react";
import { clickable } from "../../ui/a11y";
import type { PrData } from "../model";
import { DetailSwitch, KIND_LABEL, Prose, Sparkle, useDetail } from "./ui";
import type { Explanation, FileCategory } from "./types";

const CATEGORY: Record<FileCategory, [string, string]> = {
  logic: ["Logic", "#6c9fe3"],
  text: ["User-facing text", "#d6ae58"],
  tests: ["Tests", "#5fb865"],
  docs: ["Docs", "#b48ae0"],
  config: ["Config & build", "#d07a5e"],
  generated: ["Generated", "#8c8c8c"],
};

export interface MapEmbed {
  /** replaces the title row (the mode switch of the review guide) */
  head: React.ReactNode;
  openFile: (path: string, line?: number) => void;
  openChapter: (ci: number) => void;
}

export function ChangeMap({ d, x, embed }: { d: PrData; x: Explanation; embed?: MapEmbed }) {
  const detail = useDetail();
  const open = (path: string, line?: number) => embed?.openFile(path, line);

  // What the lines are: changed lines per file category (real numbers, not the model's).
  const lines = new Map<FileCategory, number>();
  for (const f of d.files) {
    const c = x.files[f.path]?.category ?? "logic";
    lines.set(c, (lines.get(c) ?? 0) + f.additions + f.deletions);
  }
  const comp = [...lines.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const total = comp.reduce((s, [, n]) => s + n, 0) || 1;
  const risks = x.risks.filter((r) => r.level <= detail);

  return (
    <div className="ai-map">
      {embed?.head ?? (
        <div className="ai-map-head">
          <Sparkle size={16} />
          <span className="ai-map-title">Change Map</span>
          <span className="dim">
            #{d.pr.number} · {d.pr.title}
          </span>
          <span className="grow" />
          <DetailSwitch />
        </div>
      )}

      <div className="ai-map-lead">
        <Prose text={x.summary[detail] ?? x.summary[1]} />
      </div>

      <div className="ai-map-grid">
        {x.beforeAfter.length > 0 && (
          <section className="ai-card wide">
            <h3>Behaviour: before → after</h3>
            <table className="ai-ba">
              <tbody>
                {x.beforeAfter.slice(0, detail === 0 ? 3 : undefined).map((r, i) => (
                  <tr key={i}>
                    <td className="aspect">
                      <Prose text={r.aspect} />
                    </td>
                    <td className="before">
                      <Prose text={r.before} />
                    </td>
                    <td className="arrow">→</td>
                    <td className="after">
                      <Prose text={r.after} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <section className="ai-card">
          <h3>What the changed lines are</h3>
          <div className="ai-bar">
            {comp.map(([c, n]) => (
              <div key={c} style={{ flex: n, background: CATEGORY[c][1] }} title={`${CATEGORY[c][0]}: ${n} lines`} />
            ))}
          </div>
          {comp.map(([c, n]) => (
            <div key={c} className="ai-legend">
              <span style={{ background: CATEGORY[c][1] }} />
              {CATEGORY[c][0]}
              <span className="grow" />
              <span className="dim">{Math.round((n * 100) / total)}%</span>
            </div>
          ))}
        </section>

        <section className="ai-card wide">
          <h3>What the PR does, by intent</h3>
          <div className="ai-intents">
            {x.chapters.map((c, ci) => {
              const [kind, color] = KIND_LABEL[c.kind] ?? KIND_LABEL.behavior;
              const files = [...new Set(c.anchors.map((a) => a.path))];
              return (
                <div
                  key={c.id}
                  className={"ai-intent" + (embed ? " clickable" : "")}
                  style={{ borderTopColor: color }}
                  {...(embed && clickable(() => embed.openChapter(ci)))}
                  title={embed ? "Start the route at this chapter" : undefined}
                >
                  <div className="ai-intent-title">
                    <span className="ai-num">{ci + 1}</span>
                    <Prose text={c.title} />
                  </div>
                  <div className="ai-kind" style={{ color, borderColor: color + "77" }}>
                    {kind}
                  </div>
                  {detail > 0 && (
                    <div className="ai-intent-text">
                      <Prose text={c.text[detail] ?? c.text[1]} />
                    </div>
                  )}
                  <div className="ai-files">
                    {files.map((f) => (
                      <span key={f} className="ai-file" {...clickable((e) => (e.stopPropagation(), open(f)))} title={f}>
                        {f.split("/").pop()}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="ai-card">
          <h3>Worth a closer look</h3>
          {risks.length === 0 && <div className="dim">{x.risks.length ? "Nothing at this detail level." : "Nothing special."}</div>}
          {risks.map((r, i) => (
            <div key={i} className="ai-risk">
              <span className="ai-risk-dot">!</span>
              <div>
                <Prose text={r.text} />
                {r.anchor && (
                  <div className="ai-file inline" {...clickable(() => open(r.anchor!.path, r.anchor!.start))}>
                    {r.anchor.path.split("/").pop()}:{r.anchor.start}
                  </div>
                )}
              </div>
            </div>
          ))}
        </section>

        {detail > 0 && x.readingOrder.length > 0 && (
          <section className="ai-card">
            <h3>Reading order</h3>
            {x.readingOrder.map((r, i) => (
              <div key={r.path} className="ai-order" {...clickable(() => open(r.path))} title={r.path}>
                <span className="ai-num small">{i + 1}</span>
                <span className="ai-order-file">{r.path.split("/").pop()}</span>
                <span className="dim ellipsis">
                  <Prose text={r.why} />
                </span>
              </div>
            ))}
          </section>
        )}
      </div>
      <div className="ai-meta dim">
        Written by {x.meta.agent} · {x.meta.language} · {new Date(x.meta.generatedAt).toLocaleString()} · for commit {x.meta.head.slice(0, 8)}
        {x.meta.droppedAnchors ? ` · ${x.meta.droppedAnchors} note(s) pointing outside the diff were dropped` : ""}
      </div>
    </div>
  );
}
