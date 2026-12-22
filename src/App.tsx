// Main window: header (project + branch widgets, VCS actions), tool window stripes,
// Project/Commit tool windows on the left, editor in the center, Git tool window at the bottom.
import { withKeys, MAC_UI } from "./system/keys";
import { clickable, tab as tabProps } from "./ui/a11y";
import React, { useEffect, useRef, useSyncExternalStore } from "react";
import "./styles/app.css";
import { OverlayHost, notify } from "./ui/overlays";
import { useApp, openRepository, startPolling, getState, refreshAll } from "./store";
import { useWb, wbState, requestCloseTab, toggleLeft, toggleGitWindow, showGitTab, closeGitTab, openFileRevision, emit, on, type LeftTool } from "./workbench";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { Split } from "./ui/Split";
import { EditorArea } from "./editor/EditorArea";
import { ProjectView } from "./project/ProjectView";
import { CommitToolWindow } from "./commit/CommitToolWindow";
import { LogTab } from "./log/LogTab";
import { ConsoleTab } from "./git/ConsoleTab";
import { Icon } from "./ui/Icon";
import { backend } from "./backend";
import { dispatchShortcut, registerCommand, registerShortcut } from "./actions/registry";
import { openProject } from "./project/openProject";
import { actions } from "./actions/gitActions";
import { initGitActions, showBranchesPopup, showVcsMenu } from "./actions/gitMenus";
import { gitJobs } from "./git/exec";
import { PullRequestsWindow, chooseRepo } from "./pr/PullRequestsWindow";
import { PrIcon } from "./pr/common";
import { parseRepoInput } from "./github/api";
import { checkGit, type GitCheck } from "./system/git";
import { GitMissing } from "./system/GitMissing";
import { openSettings } from "./settings/SettingsDialog";
import { installDetailShortcuts } from "./pr/ai/ui";
import { installMacUi } from "./system/macUi";

export default function App() {
  const r = useApp((s) => s.repo);
  const [prOnly, setPrOnly] = React.useState(false);
  const [git, setGit] = React.useState<GitCheck | null>(null);
  useEffect(() => {
    initGitActions();
    startPolling();
    // JetBrains updates the Commit window right after a save; we refresh status immediately.
    on("file:saved", () => refreshAll());
    on("editor:annotate-revision", (p: { path: string; rev: string }) => {
      openFileRevision(p.path, p.rev);
      setTimeout(() => emit("editor:annotate", p), 50);
    });
    (async () => {
      const g = await checkGit();
      setGit(g);
      if (!g.ok) return;
      // Project windows get their repository in the URL (?repo=); the first window takes the
      // command-line path, else reopens the last project (JetBrains "reopen last project").
      const fromUrl = new URLSearchParams(location.search).get("repo");
      const p = fromUrl || (await backend.startupPath()) || localStorage.getItem("lastRepo");
      if (p) await openRepository(p).catch((e) => notify({ type: "error", title: "Cannot open repository", message: e.message }));
    })();
    const onKey = (e: KeyboardEvent) => {
      if (dispatchShortcut(e)) return;
      // Suppress WebView/browser accelerators that conflict with IDE shortcuts.
      const k = e.key.toLowerCase();
      if (e.key === "F5" || e.key === "F3" || (!MAC_UI && e.ctrlKey && ["p", "r", "u", "j", "g", "h", "o", "n", "l"].includes(k) && !isTextInput(e.target))) e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("contextmenu", (e) => {
      if (!isTextInput(e.target)) e.preventDefault();
    });
    registerShortcut("Alt+1", () => toggleLeft("project"));
    registerShortcut("Alt+0", () => toggleLeft("commit"));
    registerShortcut("Alt+9", () => toggleGitWindow());
    registerShortcut("Ctrl+Alt+S", () => void openSettings());
    registerShortcut("Ctrl+F4", () => {
      const id = wbState().active;
      if (!id || document.querySelector(".modal-backdrop")) return false;
      void requestCloseTab(id);
    });
    registerCommand("pull-requests", () => toggleLeft("pr"));
    installDetailShortcuts();
    if (MAC_UI) installMacUi();
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <div className="app">
      <Header />
      {r ? (
        <Workspace />
      ) : prOnly ? (
        <PrWorkspace />
      ) : git && !git.ok ? (
        <GitMissing
          check={git}
          onRetry={async () => {
            const g = await checkGit();
            setGit(g);
            const p = new URLSearchParams(location.search).get("repo") || localStorage.getItem("lastRepo");
            if (g.ok && p) await openRepository(p).catch(() => {});
          }}
          onPullRequests={async () => {
            const g = await chooseRepo(parseRepoInput(localStorage.getItem("pr.repo:") || ""));
            if (!g) return;
            localStorage.setItem("pr.repo:", `${g.host}/${g.owner}/${g.name}`);
            setPrOnly(true);
          }}
        />
      ) : git ? (
        <NoRepo onPullRequests={() => setPrOnly(true)} />
      ) : (
        <div className="welcome" />
      )}
      <StatusBar />
      <OverlayHost />
      <Progress />
    </div>
  );
}

function isTextInput(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

function Progress() {
  const tasks = useApp((s) => s.tasks);
  return tasks.length ? <div className="progress-line" /> : null;
}

function Header() {
  const r = useApp((s) => s.repo);
  const status = useApp((s) => s.status);
  const branchRef = useRef<HTMLDivElement>(null);
  const op = status?.operation;
  return (
    <div className="header">
      <div className="widget" {...clickable((e) => showVcsMenu(e.currentTarget.getBoundingClientRect()))} aria-haspopup="menu" aria-label="Main Menu" title="Main Menu">
        ☰
      </div>
      <div className="widget" {...clickable((e) => actions.openRepositoryDialog(e.currentTarget.getBoundingClientRect()))} aria-haspopup="menu">
        <span className="proj-icon">{(r?.name || "?").slice(0, 2).toUpperCase()}</span>
        <span>{r?.name || "No project"}</span>
        <span className="chev">▾</span>
      </div>
      {r && (
        <div ref={branchRef} className="widget" title={withKeys("Git Branches (Ctrl+Shift+`)")} {...clickable((e) => showBranchesPopup(e.currentTarget.getBoundingClientRect()))} aria-haspopup="menu">
          <Icon name="branch" />
          <span>{status ? status.branch ?? (status.oid ? status.oid.slice(0, 8) : "No commits") : "…"}</span>
          {status && status.behind > 0 && <span style={{ color: "var(--link)" }} title={`${status.behind} incoming commits`}>↓{status.behind}</span>}
          {status && status.ahead > 0 && <span style={{ color: "var(--success)" }} title={`${status.ahead} outgoing commits`}>↑{status.ahead}</span>}
          <span className="chev">▾</span>
        </div>
      )}
      {op && (
        <div className="op-banner">
          <span>{{ merge: "Merging", rebase: "Rebasing", "cherry-pick": "Cherry-picking", revert: "Reverting" }[op]}</span>
          <button className="btn" style={{ height: 24 }} onClick={() => actions.continueOperation()}>
            Continue
          </button>
          <button className="btn" style={{ height: 24 }} onClick={() => actions.abortOperation()}>
            Abort
          </button>
        </div>
      )}
      <span className="spacer" />
      {r && (
        <>
          <button className="tbtn" title={withKeys("Update Project... (Ctrl+T)")} onClick={() => actions.updateProject()}>
            <Icon name="update" />
          </button>
          <button className="tbtn" title={withKeys("Commit... (Ctrl+K)")} onClick={() => actions.commitDialog()}>
            <Icon name="commit" />
          </button>
          <button className="tbtn" title={withKeys("Push... (Ctrl+Shift+K)")} onClick={() => actions.pushDialog()}>
            <Icon name="push" />
          </button>
          <span className="tsep" />
          <button className="tbtn" title="Fetch" onClick={() => actions.fetch()}>
            <Icon name="fetch" />
          </button>
          <button className="tbtn" title="Show History" disabled={!getState().repo} onClick={() => showGitTab("log")}>
            <Icon name="history" />
          </button>
          <button className="tbtn" title={withKeys("Rollback... (Ctrl+Alt+Z)")} onClick={() => actions.rollbackDialog()}>
            <Icon name="rollback" />
          </button>
        </>
      )}
    </div>
  );
}

function Workspace() {
  const left = useWb((s) => s.left);
  const bottom = useWb((s) => s.bottomVisible);
  return (
    <div className="body">
      <Stripe left={left} bottom={bottom} />
      <div className="workspace">
        <Split dir="v" initial={330} second persistKey="bottom" min={120}>
          <div className="workspace-top">
            <Split dir="h" initial={300} persistKey="left" min={150}>
              {left ? <ErrorBoundary key={left}>{left === "project" ? <ProjectView /> : left === "commit" ? <CommitToolWindow /> : <PullRequestsWindow />}</ErrorBoundary> : null}
              <EditorArea />
            </Split>
          </div>
          {bottom ? (
            <ErrorBoundary>
              <GitToolWindow />
            </ErrorBoundary>
          ) : null}
        </Split>
      </div>
    </div>
  );
}

function Stripe({ left, bottom }: { left: LeftTool; bottom: boolean }) {
  const changes = useApp((s) => s.status?.files.length ?? 0);
  return (
    <div className="stripe" role="toolbar" aria-label="Tool windows" aria-orientation="vertical">
      <div className={"sbtn" + (left === "project" ? " active" : "")} title={withKeys("Project (Alt+1)")} {...clickable(() => toggleLeft("project"))} aria-pressed={left === "project"}>
        <Icon name="toolwindows/project" size={20} />
      </div>
      <div className={"sbtn" + (left === "commit" ? " active" : "")} title={`${withKeys("Commit (Alt+0)")}${changes ? ` — ${changes} changes` : ""}`} {...clickable(() => toggleLeft("commit"))} aria-pressed={left === "commit"}>
        <Icon name="toolwindows/commit" size={20} />
      </div>
      <div className={"sbtn" + (left === "pr" ? " active" : "")} title="Pull Requests" {...clickable(() => toggleLeft("pr"))} aria-pressed={left === "pr"}>
        <PrIcon size={20} color="currentColor" />
      </div>
      <div className="fill" />
      <div className={"sbtn" + (bottom ? " active" : "")} title={withKeys("Git (Alt+9)")} {...clickable(() => toggleGitWindow())} aria-pressed={bottom}>
        <Icon name="toolwindows/vcs" size={20} />
      </div>
    </div>
  );
}

function GitToolWindow() {
  const tabs = useWb((s) => s.gitTabs);
  const active = useWb((s) => s.gitActive);
  const tab = tabs.find((t) => t.id === active) ?? tabs[0];
  return (
    <div className="toolwindow">
      <div className="tw-header" role="tablist" aria-label="Git tool window">
        <span className="tw-title">Git</span>
        {tabs.map((t) => (
          <div key={t.id} className={"tw-tab" + (t.id === tab.id ? " active" : "")} {...tabProps(t.id === tab.id, () => showGitTab(t.id))} onMouseDown={() => showGitTab(t.id)}>
            <span>{t.title}</span>
            {t.closable && (
              <span
                className="close"
                role="button"
                aria-label={`Close ${t.title}`}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  closeGitTab(t.id);
                }}
              >
                ✕
              </span>
            )}
          </div>
        ))}
        <span className="grow" />
        <button className="tbtn" title={withKeys("Hide (Shift+Esc)")} aria-label="Hide" onClick={() => toggleGitWindow()}>
          —
        </button>
      </div>
      <div className="tw-body">
        {/* Log stays mounted to keep its state */}
        <div style={{ display: tab.id === "log" ? "flex" : "none", flex: 1, minWidth: 0 }}>
          <LogTab />
        </div>
        {tab.id === "console" && <ConsoleTab />}
        {tab.render && <div style={{ display: "flex", flex: 1, minWidth: 0 }} key={tab.id}>{tab.render()}</div>}
      </div>
    </div>
  );
}

function StatusBar() {
  const r = useApp((s) => s.repo);
  const status = useApp((s) => s.status);
  const tasks = useApp((s) => s.tasks);
  const jobs = useSyncExternalStore(gitJobs.subscribe, gitJobs.running);
  return (
    <div className="statusbar">
      <span className="item">{r ? r.root : ""}</span>
      <span className="grow" />
      <span className="item" role="status">
        {tasks.length > 0 && `${tasks[0]}…`}
        {jobs.length > 0 && (
          <button className="tbtn" title="Cancel" onClick={() => void gitJobs.cancelAll()}>
            <Icon name="close" />
          </button>
        )}
      </span>
      {r && status && (
        <span className="item clickable" {...clickable((e) => showBranchesPopup(e.currentTarget.getBoundingClientRect(), true))} aria-haspopup="menu">
          <Icon name="branch" size={14} /> {status.branch ?? (status.oid?.slice(0, 8) || "")}
        </span>
      )}
    </div>
  );
}

/** Pull requests without a local repository: everything comes from the GitHub API. */
function PrWorkspace() {
  return (
    <div className="body">
      <div className="workspace">
        <div className="workspace-top">
          <Split dir="h" initial={380} persistKey="left-pr" min={250}>
            <ErrorBoundary>
              <PullRequestsWindow />
            </ErrorBoundary>
            <EditorArea />
          </Split>
        </div>
      </div>
    </div>
  );
}

function NoRepo({ onPullRequests }: { onPullRequests: () => void }) {
  const recent = useApp((s) => s.recent);
  return (
    <div className="welcome" style={{ flex: 1 }}>
      <div className="col" style={{ gap: 12, alignItems: "stretch", minWidth: 420 }}>
        <div style={{ fontSize: "var(--fs-xl)", color: "var(--text)", marginBottom: 8 }}>Welcome to GitViewer</div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary" onClick={() => actions.openRepositoryDialog()}>
            Open...
          </button>
          <button className="btn" onClick={() => actions.cloneDialog()}>
            Get from VCS...
          </button>
          <button
            className="btn"
            onClick={async () => {
              const g = await chooseRepo(parseRepoInput(localStorage.getItem("pr.repo:") || ""));
              if (!g) return;
              localStorage.setItem("pr.repo:", `${g.host}/${g.owner}/${g.name}`);
              onPullRequests();
            }}
          >
            Pull Requests...
          </button>
        </div>
        {recent.length > 0 && <div className="dim" style={{ marginTop: 12 }}>Recent projects</div>}
        {recent.map((p) => (
          <div key={p} className="trow" style={{ cursor: "pointer", borderRadius: 4 }} {...clickable(() => void openProject(p))}>
            <span className="label" style={{ color: "var(--text)" }}>{p.split("/").pop()}</span>
            <span className="hint">{p}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
