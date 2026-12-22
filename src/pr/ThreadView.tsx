// Rendering of annotation threads and GitHub-rendered Markdown, shared by the PR overview
// and the diff viewer (where threads sit between code lines).
import React from "react";
import { clickable } from "../ui/a11y";
import { backend } from "../backend";
import type { Annotation, AnnotationMessage } from "./annotations";
import { ExplainBlock } from "./ai/ExplainBlock";

/** GitHub's rendered Markdown (already sanitized by GitHub). Links open in the system browser. */
export function GhHtml({ html, text, className }: { html?: string; text?: string; className?: string }) {
  const onClick = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href") || "";
    if (/^https?:/i.test(href)) backend.openUrl(href);
  };
  if (!html) return <div className={"md " + (className || "")} style={{ whiteSpace: "pre-wrap" }}>{text || ""}</div>;
  return <div className={"md " + (className || "")} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Avatar({ url, login, size = 20 }: { url?: string; login: string; size?: number }) {
  return url ? (
    <img className="avatar" src={`${url}${url.includes("?") ? "&" : "?"}s=${size * 2}`} width={size} height={size} alt={login} title={login} />
  ) : (
    <span className="avatar ph" style={{ width: size, height: size, fontSize: size * 0.5 }}>{login.slice(0, 1).toUpperCase()}</span>
  );
}

export function relTime(iso: string) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

const SOURCE_LABEL: Record<Annotation["source"], string> = { github: "", draft: "Draft", ai: "AI" };

export function MessageView({ m }: { m: AnnotationMessage }) {
  return (
    <div className="thread-msg">
      <div className="thread-meta">
        <Avatar url={m.author.avatarUrl} login={m.author.login} />
        <b>{m.author.login}</b>
        <span className="dim" title={new Date(m.createdAt).toLocaleString()}>{relTime(m.createdAt)}</span>
        {m.url && (
          <a className="dim link-ext" aria-label="Open on GitHub" href={m.url} onClick={(e) => (e.preventDefault(), backend.openUrl(m.url!))}>
            ↗
          </a>
        )}
      </div>
      <GhHtml html={m.bodyHtml} text={m.body} />
    </div>
  );
}

export function ThreadView({ a, showPath, onOpen }: { a: Annotation; showPath?: boolean; onOpen?: () => void }) {
  if (a.kind === "explanation" && a.levels) return <ExplainBlock a={a} />;
  return (
    <div className={`thread src-${a.source} kind-${a.kind}` + (a.outdated ? " outdated" : "")}>
      {(showPath || SOURCE_LABEL[a.source] || a.outdated) && (
        <div className="thread-head">
          {SOURCE_LABEL[a.source] && <span className={"badge src-" + a.source}>{SOURCE_LABEL[a.source]}</span>}
          {showPath && (
            <span className={onOpen ? "link" : ""} {...(onOpen && clickable(onOpen))}>
              {a.path}:{a.startLine && a.startLine !== a.line ? `${a.startLine}-` : ""}
              {a.line}
            </span>
          )}
          {a.outdated && <span className="badge">Outdated</span>}
        </div>
      )}
      {a.messages.map((m) => (
        <MessageView key={m.id} m={m} />
      ))}
    </div>
  );
}
