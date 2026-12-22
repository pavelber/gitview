// Pull request Overview editor tab: description, timeline (commits, comments, reviews with their
// code threads), and a sidebar with reviewers, checks, labels and changed files.
import React from "react";
import { clickable } from "../ui/a11y";
import type { GhRepo, GhReview } from "../github/api";
import { usePr, StateBadge, LabelChip, PrIcon } from "./common";
import { Avatar, GhHtml, ThreadView, relTime } from "./ThreadView";
import { getAnnotations, type Annotation } from "./annotations";
import { diffChain, type PrData } from "./model";
import { openDiff } from "../workbench";
import { backend } from "../backend";

type Item =
  | { t: "comment"; at: string; id: number; d: PrData["issueComments"][0] }
  | { t: "review"; at: string; id: number; d: GhReview; threads: Annotation[] }
  | { t: "commits"; at: string; id: string; list: PrData["commits"] }
  | { t: "event"; at: string; id: string; text: React.ReactNode; color: string };

/** Your own review that is not submitted yet has no date: it goes to the end. */
const LAST = "9999";

export function timeline(d: PrData): Item[] {
  const threads = getAnnotations(d.key).filter((a) => a.source === "github");
  const byReview = new Map<number, Annotation[]>();
  for (const c of d.reviewComments) {
    if (c.in_reply_to_id || c.pull_request_review_id == null) continue;
    const a = threads.find((x) => x.id === "gh:" + c.id);
    if (a) byReview.set(c.pull_request_review_id, [...(byReview.get(c.pull_request_review_id) ?? []), a]);
  }
  const items: Item[] = [];
  for (const c of d.issueComments) items.push({ t: "comment", at: c.created_at, id: c.id, d: c });
  for (const r of d.reviews) {
    const th = byReview.get(r.id) ?? [];
    // replies-only reviews (empty body, no new threads) are folded into their threads
    if (r.state === "COMMENTED" && !r.body && !th.length) continue;
    items.push({ t: "review", at: r.submitted_at ?? LAST, id: r.id, d: r, threads: th });
  }
  // commits between two other events are grouped, like on GitHub
  const others = items.sort((x, y) => x.at.localeCompare(y.at));
  const commits = [...d.commits].sort((x, y) => x.commit.author.date.localeCompare(y.commit.author.date));
  const out: Item[] = [];
  let group: PrData["commits"] = [];
  const flush = () => {
    if (group.length) out.push({ t: "commits", at: group[0].commit.author.date, id: group[0].sha, list: group });
    group = [];
  };
  let oi = 0;
  for (const c of commits) {
    while (oi < others.length && others[oi].at <= c.commit.author.date) {
      flush();
      out.push(others[oi++]);
    }
    group.push(c);
  }
  flush();
  out.push(...others.slice(oi));
  if (d.pr.merged_at) out.push({ t: "event", at: d.pr.merged_at, id: "merged", text: <>merged by <b>{d.pr.merged_by?.login ?? "ghost"}</b> into <span className="pr-branch">{d.pr.base.ref}</span></>, color: "var(--ai)" });
  else if (d.pr.closed_at) out.push({ t: "event", at: d.pr.closed_at, id: "closed", text: <>closed</>, color: "#db5c5c" });
  return out;
}

const REVIEW_TEXT: Record<GhReview["state"], [string, string]> = {
  APPROVED: ["approved these changes", "var(--success)"],
  CHANGES_REQUESTED: ["requested changes", "var(--error)"],
  COMMENTED: ["reviewed", "var(--text-2)"],
  DISMISSED: ["review dismissed", "var(--text-dim)"],
  PENDING: ["started a review, not submitted yet", "var(--text-dim)"],
};

export function PrOverview({ gh, n }: { gh: GhRepo; n: number }) {
  const e = usePr(gh, n);
  const d = e.data;
  if (!d) return <div className="welcome">{e.error ? String((e.error as any)?.message || e.error) : "Loading…"}</div>;
  const pr = d.pr;
  const openThread = (a: Annotation) => {
    const chain = diffChain(d, d.files);
    const i = d.files.findIndex((f) => f.path === a.path);
    if (i >= 0) openDiff(chain, i, `prdiff:${d.key}`);
  };

  // reviewer status: latest decisive review per user, plus pending requests
  const latest = new Map<string, GhReview>();
  for (const r of d.reviews) if (r.state !== "PENDING") if (r.state !== "COMMENTED" || !latest.has(r.user.login)) latest.set(r.user.login, r);

  return (
    <div className="pr-overview">
      <div className="pr-ov-main">
        <div className="pr-ov-title">
          {pr.title} <span className="dim">#{pr.number}</span>
        </div>
        <div className="row pr-ov-sub">
          <StateBadge state={pr.state} />
          <span>
            <b>{pr.state === "merged" ? pr.merged_by?.login ?? "ghost" : pr.user.login}</b> {pr.state === "merged" ? "merged" : "wants to merge"} {pr.commits} commit{pr.commits === 1 ? "" : "s"} into <span className="pr-branch">{pr.base.ref}</span> from{" "}
            <span className="pr-branch">{pr.head.ref}</span>
          </span>
          <span className="grow" />
          <button className="link" onClick={() => backend.openUrl(pr.html_url)}>
            Open on GitHub ↗
          </button>
        </div>

        <div className="tl">
          <div className="tl-item">
            <Avatar url={pr.user.avatar_url} login={pr.user.login} size={28} />
            <div className="tl-card">
              <div className="tl-card-head">
                <b>{pr.user.login}</b> <span className="dim">opened {relTime(pr.created_at)}</span>
              </div>
              <div className="tl-card-body">{pr.body_html || pr.body ? <GhHtml html={pr.body_html} text={pr.body ?? ""} /> : <i className="dim">No description provided.</i>}</div>
            </div>
          </div>

          {timeline(d).map((it) => {
            if (it.t === "comment")
              return (
                <div className="tl-item" key={"c" + it.id}>
                  <Avatar url={it.d.user.avatar_url} login={it.d.user.login} size={28} />
                  <div className="tl-card">
                    <div className="tl-card-head">
                      <b>{it.d.user.login}</b> <span className="dim">commented {relTime(it.at)}</span>
                    </div>
                    <div className="tl-card-body">
                      <GhHtml html={it.d.body_html} text={it.d.body} />
                    </div>
                  </div>
                </div>
              );
            if (it.t === "review") {
              const [text, color] = REVIEW_TEXT[it.d.state];
              return (
                <div className="tl-item" key={"r" + it.id}>
                  <Avatar url={it.d.user.avatar_url} login={it.d.user.login} size={28} />
                  <div className="tl-card" style={{ borderColor: color === "var(--text-2)" ? undefined : color }}>
                    <div className="tl-card-head">
                      <b>{it.d.user.login}</b> <span style={{ color }}>{text}</span> {it.at !== LAST && <span className="dim">{relTime(it.at)}</span>}
                    </div>
                    {(it.d.body || it.threads.length > 0) && (
                      <div className="tl-card-body">
                        {it.d.body && <GhHtml html={it.d.body_html} text={it.d.body} />}
                        {it.threads.map((a) => (
                          <ThreadView key={a.id} a={a} showPath onOpen={() => openThread(a)} />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            }
            if (it.t === "commits")
              return (
                <div className="tl-commits" key={"k" + it.id}>
                  {it.list.map((c) => (
                    <div className="tl-commit" key={c.sha}>
                      <span className="tl-dot" />
                      <Avatar url={c.author?.avatar_url} login={c.author?.login ?? c.commit.author.name} size={16} />
                      <span className="ellipsis grow">{c.commit.message.split("\n")[0]}</span>
                      <span className="dim mono">{c.sha.slice(0, 7)}</span>
                    </div>
                  ))}
                </div>
              );
            return (
              <div className="tl-event" key={"e" + it.id}>
                <PrIcon state={it.id === "merged" ? "merged" : "closed"} />
                <span>{it.text}</span>
                <span className="dim">{relTime(it.at)}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="pr-ov-side">
        <Section title="Reviewers">
          {latest.size === 0 && pr.requested_reviewers.length === 0 && <span className="dim">No reviews</span>}
          {[...latest.values()].map((r) => (
            <div className="row side-row" key={r.user.login}>
              <Avatar url={r.user.avatar_url} login={r.user.login} size={18} />
              <span className="grow">{r.user.login}</span>
              <span style={{ color: REVIEW_TEXT[r.state][1] }}>{r.state === "APPROVED" ? "✓" : r.state === "CHANGES_REQUESTED" ? "±" : "💬"}</span>
            </div>
          ))}
          {pr.requested_reviewers.map((u) => (
            <div className="row side-row" key={u.login}>
              <Avatar url={u.avatar_url} login={u.login} size={18} />
              <span className="grow">{u.login}</span>
              <span className="dim">pending</span>
            </div>
          ))}
        </Section>
        {d.checks.total > 0 && (
          <Section title="Checks">
            {d.checks.runs.map((r) => (
              <div className="row side-row link-row" key={r.name + r.html_url} {...clickable(() => backend.openUrl(r.html_url), "link")}>
                <span style={{ color: r.status !== "completed" ? "var(--warning)" : r.conclusion === "success" ? "var(--success)" : r.conclusion === "skipped" || r.conclusion === "neutral" ? "var(--text-dim)" : "var(--error)" }}>●</span>
                <span className="grow ellipsis">{r.name}</span>
              </div>
            ))}
          </Section>
        )}
        {pr.labels.length > 0 && (
          <Section title="Labels">
            <div className="row" style={{ gap: 4, flexWrap: "wrap" }}>
              {pr.labels.map((l) => (
                <LabelChip key={l.name} {...l} />
              ))}
            </div>
          </Section>
        )}
        <Section title={`Files changed ${d.files.length}`}>
          <div className="dim" style={{ marginBottom: 4 }}>
            <span className="add">+{pr.additions}</span> <span className="del">−{pr.deletions}</span>
          </div>
          {d.files.map((f, i) => (
            <div className="row side-row link-row" key={f.path} title={f.path} {...clickable(() => openDiff(diffChain(d, d.files), i, `prdiff:${d.key}`))}>
              <span className={"ellipsis grow st-" + f.kind}>{f.path.split("/").pop()}</span>
              <span className="pr-file-stat">
                {f.additions ? <span className="add">+{f.additions}</span> : null}
                {f.deletions ? <span className="del">−{f.deletions}</span> : null}
              </span>
            </div>
          ))}
        </Section>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="side-sec">
      <div className="side-title">{title}</div>
      {children}
    </div>
  );
}
