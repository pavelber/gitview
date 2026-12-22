// Pull Requests tool window (like the JetBrains GitHub plugin): a list of PRs with quick
// filters and search; selecting one shows its details, files and commits in the same window
// and opens the Overview tab in the editor. Everything comes from the GitHub API.
import { GIT_SIGN_IN } from "../github/auth";
import { clickable, option, tab as tabProps } from "../ui/a11y";
import { useSimpleListNav } from "../ui/listNav";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useApp } from "../store";
import { type GhRepo, type PrQuery, type PrSummary, GhAuthError, detectGithubRepo, parseRepoInput, searchPulls, onAuthChange, authVersion, currentAuth, authKnown, ensureAuth, getCommitFiles } from "../github/api";
import { logOut, PrIcon, StateBadge, LabelChip, LoginPanel, usePr, reloadPr, tokenDialog, gitLogin } from "./common";
import { Avatar, relTime } from "./ThreadView";
import { setViewed, useViewed } from "./viewed";
import { diffChain, toPrFiles, type PrData, type PrFile } from "./model";
import { getAnnotations } from "./annotations";
import { openDiff, openCustomTab, on } from "../workbench";
import { openedPr, prKey, repoKey, setPrTab, takePending, usePrTab, type PrTab } from "./nav";
import { PrOverview } from "./PrOverview";
import { Tree, type TreeNode } from "../ui/Tree";
import { buildChangesNodes } from "../ui/ChangesTree";
import { showMenu, inputDialog } from "../ui/overlays";
import { Icon } from "../ui/Icon";
import { backend } from "../backend";
import { Sparkle } from "./ai/ui";
import { AskPanel } from "./ai/AskPanel";
import { ReviewGuide } from "./ai/ReviewGuide";
import { explain, useExplain } from "./ai/store";

/** The repository whose PRs are shown: chosen by the user, else the open project's GitHub remote. */
function useGhRepo(): [GhRepo | null, (r: GhRepo | null) => void] {
  const remotes = useApp((s) => s.remotes);
  const projectKey = useApp((s) => s.repo?.root ?? "");
  const storeKey = "pr.repo:" + projectKey;
  const [manual, setManual] = useState<string | null>(() => localStorage.getItem(storeKey));
  const detected = useMemo(() => detectGithubRepo(), [remotes]);
  const r = (manual && parseRepoInput(manual)) || detected;
  return [
    r,
    (n) => {
      const v = n ? `${n.host}/${n.owner}/${n.name}` : null;
      if (v) localStorage.setItem(storeKey, v);
      else localStorage.removeItem(storeKey);
      setManual(v);
    },
  ];
}

export async function chooseRepo(current: GhRepo | null): Promise<GhRepo | null> {
  const v = await inputDialog("Pull Requests", "GitHub repository (owner/name or URL):", current ? `${current.owner}/${current.name}` : "", {
    validate: (t) => (t.trim() && !parseRepoInput(t) ? "Enter owner/name or a github.com URL" : null),
    okText: "Show",
  });
  return v ? parseRepoInput(v) : null;
}

export function PullRequestsWindow() {
  const [gh, setGh] = useGhRepo();
  // The open PR survives hiding the tool window (like JetBrains), per repository.
  const selKey = gh ? repoKey(gh) : "";
  const [selected, setSelectedState] = useState<number | null>(() => openedPr.get(selKey) ?? null);
  const setSelected = (n: number | null) => {
    if (n === null) openedPr.delete(selKey);
    else openedPr.set(selKey, n);
    setSelectedState(n);
  };
  useSyncExternalStore(onAuthChange, authVersion);
  useEffect(() => setSelectedState(openedPr.get(selKey) ?? null), [selKey]);
  useEffect(() => {
    const show = () => {
      const p = takePending();
      if (!p) return;
      if (repoKey(p.gh) === selKey) setSelectedState(p.n);
      else setGh(p.gh); // the effect above then opens the pull request
    };
    show();
    return on("pr:show", show);
  }, [selKey]);
  useEffect(() => {
    if (gh) ensureAuth(gh.host);
  }, [gh?.host]);

  const pick = async () => {
    const r = await chooseRepo(gh);
    if (r) setGh(r);
  };

  return (
    <div className="toolwindow pr-window">
      <div className="tw-header">
        <span className="tw-title">Pull Requests</span>
        {gh && (
          <span className="pr-repo" title="Change repository" {...clickable(() => void pick())}>
            {gh.owner}/{gh.name} <span className="chev">▾</span>
          </span>
        )}
        <span className="grow" />
        {gh && (
          <button
            className="tbtn"
            title="Account"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const a = currentAuth(gh.host);
              showMenu(r.left, r.bottom + 2, [
                { text: a ? (a.source === "git" ? `Signed in with ${GIT_SIGN_IN}` : "Signed in with a token") : "Not signed in (anonymous)", disabled: true },
                "-",
                { text: `Log In with ${GIT_SIGN_IN}…`, action: () => gitLogin(gh) },
                { text: a?.source === "manual" ? "Change Token…" : "Log In with Token…", action: () => tokenDialog(gh) },
                { text: "Log Out", disabled: !a, action: () => logOut(gh) },
                "-",
                { text: "Other Repository…", action: pick },
              ]);
            }}
          >
            <Icon name="user" />
          </button>
        )}
      </div>
      {!gh ? (
        <div className="pr-login">
          <PrIcon size={32} color="var(--text-dim)" />
          <div>This project has no GitHub remote.</div>
          <button className="btn primary" onClick={pick}>
            Choose Repository…
          </button>
        </div>
      ) : selected === null ? (
        <PrList gh={gh} onOpen={(n) => openPr(gh, n, setSelected)} />
      ) : (
        <PrDetails key={prKey(gh, selected)} gh={gh} n={selected} onBack={() => setSelected(null)} />
      )}
    </div>
  );
}

export function openPr(gh: GhRepo, n: number, select: (n: number) => void) {
  select(n);
  openOverview(gh, n);
}
export function openOverview(gh: GhRepo, n: number) {
  openCustomTab(`pr:${prKey(gh, n)}`, `#${n}`, () => <PrOverview gh={gh} n={n} />, "vcs");
}

// ------------------------------------------------------------------ list

type QuickFilter = { id: string; text: string; q: Omit<PrQuery, "text"> };
const FILTERS: QuickFilter[] = [
  { id: "open", text: "Open", q: { state: "open" } },
  { id: "mine", text: "Your Pull Requests", q: { state: "open", who: "author" } },
  { id: "assigned", text: "Assigned to You", q: { state: "open", who: "assignee" } },
  { id: "review", text: "Review Requests", q: { state: "open", who: "review-requested" } },
  { id: "merged", text: "Merged", q: { state: "merged" } },
  { id: "closed", text: "Closed", q: { state: "closed" } },
  { id: "all", text: "All", q: { state: "all" } },
];

function PrList({ gh, onOpen }: { gh: GhRepo; onOpen: (n: number) => void }) {
  const [filter, setFilter] = useState(() => localStorage.getItem("pr.filter") || "open");
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<PrSummary[] | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  const authV = useSyncExternalStore(onAuthChange, authVersion);
  const f = FILTERS.find((x) => x.id === filter) ?? FILTERS[0];
  const known = authKnown(gh.host);
  const needsLogin = known && !!f.q.who && !currentAuth(gh.host);

  useEffect(() => {
    localStorage.setItem("pr.filter", filter);
    if (!known || needsLogin) return;
    let cancelled = false;
    setErr(null);
    setItems(null);
    searchPulls(gh, { ...f.q, text: query }).then(
      (r) => !cancelled && setItems(r),
      (e) => !cancelled && setErr(e),
    );
    return () => {
      cancelled = true;
    };
  }, [gh.host, gh.owner, gh.name, filter, query, reload, authV]);

  const nav = useSimpleListNav((items ?? []).map((p) => String(p.number)), sel === null ? [] : [String(sel)], ([n]) => setSel(Number(n)), true);

  if (!known) return <div className="pr-empty dim">Signing in…</div>;
  if (needsLogin) return <LoginPanel gh={gh} message={`"${f.text}" needs to know who you are.`} />;
  if (err instanceof GhAuthError) return <LoginPanel gh={gh} message={err.message} />;

  return (
    <div className="col grow">
      <div className="toolbar" style={{ gap: 4, padding: "4px 6px" }}>
        <div className="search grow">
          <Icon name="search" size={14} />
          <input
            placeholder="Search: label:bug author:octocat …"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") setQuery(text);
              if (e.key === "Escape") (setText(""), setQuery(""));
            }}
          />
        </div>
        <span
          className={"filter-chip" + (filter !== "open" ? " set" : "")}
          {...clickable((e) => {
            const r = e.currentTarget.getBoundingClientRect();
            showMenu(
              r.left,
              r.bottom + 2,
              FILTERS.map((x) => ({ text: x.text, checked: x.id === filter, action: () => setFilter(x.id) })),
            );
          })}
          aria-haspopup="menu"
        >
          {f.text} <span className="chev">▾</span>
        </span>
        <button className="tbtn" title="Refresh" onClick={() => setReload((x) => x + 1)}>
          <Icon name="refresh" />
        </button>
      </div>
      <div className="list pr-list" tabIndex={0} role="listbox" aria-label="Pull requests" onKeyDown={(e) => (e.key === "Enter" && sel !== null ? onOpen(sel) : nav.key(e))}>
        {err ? <div className="pr-empty" style={{ color: "var(--error)" }}>{String((err as any)?.message || err)}</div> : null}
        {!err && !items && <div className="pr-empty">Loading…</div>}
        {items?.length === 0 && <div className="pr-empty">No pull requests</div>}
        {items?.map((p) => (
          <div key={p.number} className={"pr-row" + (sel === p.number ? " sel" : "")} {...option(sel === p.number)} onMouseDown={() => setSel(p.number)} onClick={() => onOpen(p.number)}>
            <PrIcon state={p.state} />
            <div className="pr-row-main">
              <div className="pr-row-title ellipsis" title={p.title}>
                {p.title}
              </div>
              <div className="pr-row-sub">
                <span className="ellipsis">
                  #{p.number} by {p.user.login} · updated {relTime(p.updated_at)}
                </span>
                {p.labels.map((l) => (
                  <LabelChip key={l.name} {...l} />
                ))}
              </div>
            </div>
            {p.comments > 0 && <span className="pr-comments" title={`${p.comments} comments`}><Icon name="general/balloon" size={12} /> {p.comments}</span>}
            <Avatar url={p.user.avatar_url} login={p.user.login} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ details

function PrDetails({ gh, n, onBack }: { gh: GhRepo; n: number; onBack: () => void }) {
  const e = usePr(gh, n);
  const d = e.data;
  const tab = usePrTab(prKey(gh, n));
  const setTab = (t: PrTab) => setPrTab(prKey(gh, n), t);
  const [commit, setCommit] = useState<string | null>(null);

  return (
    <div className="col grow pr-details">
      <div className="toolbar" style={{ padding: "4px 6px", gap: 6 }}>
        <button className="tbtn" title="Back to List" onClick={onBack}>
          <Icon name="back" />
        </button>
        {d ? <PrIcon state={d.pr.state} /> : null}
        <span className="ellipsis grow pr-details-title" title={d?.pr.title}>
          {d ? d.pr.title : `#${n}`}
        </span>
        <button className="tbtn" title="Refresh" onClick={() => reloadPr(gh, n)}>
          <Icon name="refresh" />
        </button>
      </div>
      {e.error && !d ? <div className="pr-empty" style={{ color: "var(--error)" }}>{String((e.error as any)?.message || e.error)}</div> : null}
      {!d ? (
        !e.error && <div className="pr-empty">Loading…</div>
      ) : (
        <>
          <div className="pr-details-meta">
            <div className="row pr-details-line">
              <StateBadge state={d.pr.state} />
              <span className="dim">#{d.pr.number}</span>
              <Avatar url={d.pr.user.avatar_url} login={d.pr.user.login} size={16} />
              <span className="ellipsis">{d.pr.user.login}</span>
              <span className="grow" />
              <Checks d={d} />
            </div>
            <div className="row pr-details-line" title={`${d.pr.base.ref} ← ${d.pr.head.label}`}>
              <span className="pr-branch pr-base">{d.pr.base.ref}</span>
              <span className="dim">←</span>
              <span className="pr-branch ellipsis">{d.pr.head.label.includes(":") && d.pr.head.repo?.full_name !== `${gh.owner}/${gh.name}` ? d.pr.head.label : d.pr.head.ref}</span>
            </div>
            <div className="row pr-details-line">
              <ExplainMenu d={d} />
              <span className="grow" />
              <button className="link" onClick={() => openOverview(gh, n)}>
                Overview
              </button>
              <button className="link" title="Open on GitHub" onClick={() => backend.openUrl(d.pr.html_url)}>
                GitHub ↗
              </button>
            </div>
          </div>
          <div className="tw-header" role="tablist" aria-label="Pull request" style={{ height: 30 }}>
            <div className={"tw-tab" + (tab === "files" ? " active" : "")} {...tabProps(tab === "files", () => setTab("files"))} onMouseDown={() => setTab("files")}>
              Files {d.files.length}
            </div>
            <div className={"tw-tab" + (tab === "commits" ? " active" : "")} {...tabProps(tab === "commits", () => setTab("commits"))} onMouseDown={() => setTab("commits")}>
              Commits {d.commits.length}
            </div>
            <div className={"tw-tab" + (tab === "ask" ? " active" : "")} title="Ask the coding agent on this computer about this pull request" {...tabProps(tab === "ask", () => setTab("ask"))} onMouseDown={() => setTab("ask")}>
              Ask
            </div>
          </div>
          {tab === "ask" ? (
            <AskPanel d={d} />
          ) : tab === "files" ? (
            <PrFiles d={d} commit={commit} clearCommit={() => setCommit(null)} />
          ) : (
            <PrCommits
              d={d}
              commit={commit}
              onPick={(sha) => {
                setCommit(sha);
                setTab("files");
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

function Checks({ d }: { d: PrData }) {
  const c = d.checks;
  if (!c.total) return null;
  const color = c.failure ? "var(--error)" : c.pending ? "var(--warning)" : "var(--success)";
  const text = c.failure ? `${c.failure} failing` : c.pending ? `${c.pending} pending` : "Passed";
  return (
    <span style={{ color, flex: "none" }} title={"Checks\n" + c.runs.map((r) => `${r.name}: ${r.conclusion ?? r.status}`).join("\n")}>
      ● {text}
    </span>
  );
}

type FileItem = PrFile & { orig: string | null };

function PrFiles({ d, commit, clearCommit }: { d: PrData; commit: string | null; clearCommit: () => void }) {
  const viewed = useViewed(d);
  const [commitFiles, setCommitFiles] = useState<{ sha: string; files: PrFile[]; error?: string } | null>(null);
  useEffect(() => {
    if (!commit) return setCommitFiles(null);
    let cancelled = false;
    getCommitFiles(d.gh, commit).then(
      (f) => !cancelled && setCommitFiles({ sha: commit, files: toPrFiles(f) }),
      (e) => !cancelled && setCommitFiles({ sha: commit, files: [], error: String(e?.message || e) }),
    );
    return () => {
      cancelled = true;
    };
  }, [commit, d]);

  const c = commit ? d.commits.find((x) => x.sha === commit) : null;
  const files = commit ? (commitFiles?.sha === commit ? commitFiles.files : []) : d.files;
  const threads = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of getAnnotations(d.key)) if (a.source === "github" && !a.outdated) m.set(a.path, (m.get(a.path) ?? 0) + 1);
    return m;
  }, [d]);

  const nodes = useMemo(() => {
    const ns = buildChangesNodes<FileItem>(files, "f:");
    const decorate = (list: TreeNode<FileItem>[]) => {
      for (const node of list) {
        if (node.children) decorate(node.children);
        else if (node.data) {
          const f = node.data;
          const t = threads.get(f.path);
          node.right = (
            <span className="pr-file-stat">
              {!commit && t ? <span className="pr-file-threads" title={`${t} review threads`}>💬{t}</span> : null}
              {f.additions ? <span className="add">+{f.additions}</span> : null}
              {f.deletions ? <span className="del">−{f.deletions}</span> : null}
            </span>
          );
        }
      }
    };
    decorate(ns);
    return ns;
  }, [files, threads, commit]);

  const checked = new Set([...viewed].map((path) => "f:" + path));

  const open = (f: PrFile) => {
    const chain = commit && c ? diffChain(d, files, c.parents[0]?.sha ?? d.base, commit) : diffChain(d, files);
    openDiff(chain, files.indexOf(f), `prdiff:${d.key}`);
  };

  return (
    <div className="col grow">
      {commit ? (
        <div className="pr-commit-filter">
          <span className="ellipsis">
            Changes in <b>{commit.slice(0, 8)}</b> {c?.commit.message.split("\n")[0]}
          </span>
          <button className="link" onClick={clearCommit}>
            All changes
          </button>
        </div>
      ) : (
        <div className="pr-viewed-bar">
          <div className="pr-progress">
            <div style={{ width: `${d.files.length ? (viewed.size * 100) / d.files.length : 0}%` }} />
          </div>
          <span className="dim">
            {viewed.size} / {d.files.length} viewed
          </span>
        </div>
      )}
      <Tree<FileItem>
        nodes={nodes}
        stateKey={"prfiles:" + d.key}
        checked={commit ? undefined : checked}
        onCheckedChange={(next) => {
          const [on, off] = [d.files.filter((f) => next.has("f:" + f.path)), d.files.filter((f) => !next.has("f:" + f.path))];
          setViewed(d, on, true);
          setViewed(d, off, false);
        }}
        onOpen={(node) => node.data && open(node.data)}
        emptyText={commit && commitFiles?.sha !== commit ? "Loading…" : commitFiles?.error ? `Cannot load the files: ${commitFiles.error}` : "No changes"}
      />
    </div>
  );
}

function PrCommits({ d, commit, onPick }: { d: PrData; commit: string | null; onPick: (sha: string) => void }) {
  return (
    <div className="list">
      {[...d.commits].reverse().map((c) => (
        <div key={c.sha} className={"pr-commit" + (c.sha === commit ? " sel" : "")} {...clickable(() => onPick(c.sha))} aria-pressed={c.sha === commit} title={c.commit.message}>
          <div className="ellipsis">{c.commit.message.split("\n")[0]}</div>
          <div className="dim pr-row-sub">
            {c.sha.slice(0, 8)} · {c.author?.login ?? c.commit.author.name} · {relTime(c.commit.author.date)}
          </div>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ AI explanations

/** Opens the review guide tab of the PR (where the explanation is generated and shown). */
export function openGuide(d: PrData) {
  openCustomTab(`ai-guide:${d.key}`, `Explain #${d.pr.number}`, () => <ReviewGuide gh={d.gh} n={d.pr.number} />, "vcs");
}

function ExplainMenu({ d }: { d: PrData }) {
  const st = useExplain(d);
  return (
    <div className="ai-entry">
      <Sparkle />
      <button
        className="link"
        style={{ fontWeight: 600 }}
        onClick={() => {
          openGuide(d);
          if (st.status === "idle") explain(d);
        }}
        title="A guided explanation of this pull request, written by the coding agent on this computer"
      >
        Explain
      </button>
      <span className="dim ellipsis" style={{ fontSize: "var(--fs-md)" }} title={st.status === "error" ? st.title : undefined}>
        {st.status === "running" && (
          <>
            <span className="ai-spinner" style={{ width: 9, height: 9, verticalAlign: -1 }} /> {st.agent}…
          </>
        )}
        {st.status === "done" && (st.cached ? "ready" : "ready — new")}
        {st.status === "error" && <span style={{ color: "var(--error)" }}>{st.title}</span>}
      </span>
    </div>
  );
}
