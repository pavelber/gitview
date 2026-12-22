// "Ask" tab of an open pull request: questions to the coding agent, next to the diff they are about.
import { useEffect, useRef } from "react";
import { nextFocusSeq, openDiff, useWb } from "../../workbench";
import { clickable } from "../../ui/a11y";
import { Icon } from "../../ui/Icon";
import { Markdown } from "../../ui/Markdown";
import { confirmDialog } from "../../ui/overlays";
import { openSettings } from "../../settings/SettingsDialog";
import { diffChain, type PrData } from "../model";
import { ask, askAgain, clearChat, isRunning, loadChat, setContext, setDraft, stopAsking, useChat, viewedFile, type AskContext, type Qa } from "./ask";
import { Elapsed, ProblemView } from "./ProblemView";
import { parseRef, type CodeRef } from "./refs";
import { Sparkle } from "./ui";

const EXAMPLES = ["What can break for existing users?", "Which part needs the closest review?", "What is not covered by tests?"];

const lines = (path: string, r?: { start: number; end: number }) => path.split("/").pop() + (r ? `:${r.start}${r.end > r.start ? `–${r.end}` : ""}` : "");
const place = (c: AskContext) => `${lines(c.path, c)}${c.inPr ? (c.side === "left" ? " (old)" : "") : ` @ ${c.rev.slice(0, 7)}`}`;

function openRef(d: PrData, r: CodeRef) {
  openDiff(diffChain(d, d.files), r.file, `prdiff:${d.key}`, r.range && { ...r.range, seq: nextFocusSeq() });
}

export function AskPanel({ d }: { d: PrData }) {
  const c = useChat(d.key);
  const viewed = useWb(() => viewedFile(d));
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const running = isRunning(c);
  const last = c.items[c.items.length - 1];

  useEffect(() => void loadChat(d), [d.key]);
  useEffect(() => input.current?.focus(), [c.context]);
  // Show the start of a new answer, but the end of the list while waiting for it.
  useEffect(() => {
    const el = log.current?.querySelector(".ask-item:last-of-type");
    el?.scrollIntoView({ block: last?.status === "running" ? "end" : "start" });
  }, [c.loaded, c.items.length, last?.status]);
  useEffect(() => {
    const t = input.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = Math.min(160, t.scrollHeight + 2) + "px";
  }, [c.draft]);

  const send = () => void ask(d, c.draft);
  return (
    <div className="ask">
      <div className="ask-log" ref={log} role="log" aria-label="Questions and answers">
        {c.loaded && !c.items.length && (
          <div className="ask-empty">
            <p>Ask anything about this pull request. To ask about particular code, select it in the diff and choose <b>Ask About Selected Lines…</b> in its context menu.</p>
            {EXAMPLES.map((q) => (
              <button key={q} className="btn" onClick={() => void ask(d, q)}>
                {q}
              </button>
            ))}
            <p className="dim">
              Your coding agent answers from the pull request and the file you are looking at. It cannot see the rest of the repository.{" "}
              <button className="link" onClick={() => openSettings("ai")}>
                Settings…
              </button>
            </p>
          </div>
        )}
        {c.items.map((x) => (
          <Item key={x.id} d={d} x={x} busy={running} />
        ))}
      </div>
      <div className="ask-form">
        {c.context ? (
          <div className="ask-context">
            <span className="ellipsis" title={`${c.context.path}\n\n${c.context.text}`}>
              About <span className="ask-place">{place(c.context)}</span>
            </span>
            <button className="tbtn" title="Ask Without This Code" onClick={() => setContext(d.key)}>
              <Icon name="close" />
            </button>
          </div>
        ) : (
          viewed && (
            <div className="ask-context dim">
              <span className="ellipsis" title={`${viewed}\nThe agent gets the whole file, not only its changes`}>
                Viewing {viewed.split("/").pop()}
              </span>
            </div>
          )
        )}
        <textarea
          ref={input}
          className="input"
          rows={2}
          aria-label="Question"
          placeholder={c.items.length ? "Ask a follow-up question" : "Ask about this pull request"}
          value={c.draft}
          onChange={(e) => setDraft(d.key, e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
        />
        <div className="row" style={{ gap: 8 }}>
          {running ? (
            <button className="btn" onClick={() => void stopAsking(d)}>
              Stop
            </button>
          ) : (
            <button className="btn primary" disabled={!c.draft.trim()} title="Enter; Shift+Enter starts a new line" onClick={send}>
              Ask
            </button>
          )}
          <span className="grow" />
          <button
            className="tbtn"
            title="Delete Conversation"
            disabled={!c.items.length}
            onClick={async () => {
              if (await confirmDialog("Delete Conversation", `Delete all questions and answers about #${d.pr.number}?`, "Delete")) await clearChat(d);
            }}
          >
            <Icon name="delete" />
          </button>
        </div>
      </div>
    </div>
  );
}

function Item({ d, x, busy }: { d: PrData; x: Qa; busy: boolean }) {
  const current = x.head === d.head; // line numbers of an older version would lead to the wrong place
  const code = (text: string) => {
    const r = current ? parseRef(text, d.files) : null;
    return r ? (
      <span className="ai-file ask-ref" title={`Show ${d.files[r.file].path}`} {...clickable(() => openRef(d, r), "link")}>
        {lines(d.files[r.file].path, r.range)}
        {r.range?.side === "left" && " (old)"}
      </span>
    ) : undefined;
  };
  return (
    <div className="ask-item">
      <div className="ask-q">
        {x.context && (
          <div className="ask-place ellipsis" title={`${x.context.path}\n\n${x.context.text}`}>
            {place(x.context)}
          </div>
        )}
        {x.question}
      </div>
      {x.status === "running" && (
        <div className="ask-wait">
          <span className="ai-spinner" /> {x.agent}… <Elapsed since={Date.parse(x.at)} />
        </div>
      )}
      {x.status === "error" && (
        <div className="sys-card ask-problem">
          <ProblemView p={x.problem} />
          <div className="row" style={{ gap: 8, marginTop: 10 }}>
            <button className="btn" disabled={busy} onClick={() => askAgain(d, x)}>
              Try Again
            </button>
            <button className="btn" onClick={() => openSettings("ai")}>
              Settings…
            </button>
          </div>
        </div>
      )}
      {x.status === "done" && (
        <div className="ask-a">
          <Markdown text={x.answer} code={code} />
          <div className="ask-meta">
            <Sparkle size={12} />
            <span className="ellipsis" title={new Date(x.at).toLocaleString()}>
              {x.agent}
              {!current && ` · about an earlier version (${x.head.slice(0, 7)})`}
            </span>
            <span className="grow" />
            <button className="tbtn" title="Copy Answer" onClick={() => void navigator.clipboard.writeText(x.answer)}>
              <Icon name="copy" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
