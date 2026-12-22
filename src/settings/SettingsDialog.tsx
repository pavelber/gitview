// Settings (Ctrl+Alt+S), JetBrains-style: a tree of pages on the left. Only real pages:
// Version Control › Git (which git is used), Version Control › GitHub (sign-in), Tools › AI Explanations.
import { GIT_SIGN_IN } from "../github/auth";
import { DialogFooter } from "../ui/DialogFooter";
import { tab } from "../ui/a11y";
import { IS_WIN, IS_MAC } from "../system/programs";
import { useEffect, useState, useSyncExternalStore } from "react";
import { confirmDialog, notify, showDialog } from "../ui/overlays";
import { gitStatus, checkGit, type GitCheck } from "../system/git";
import { authVersion, currentAuth, onAuthChange, ensureAuth } from "../github/auth";
import { gitLogin, logOut, tokenDialog } from "../pr/common";
import { makeGhRepo } from "../github/api";
import { aiSettings, saveAiSettings, LANGUAGES, type AiSettings, type AgentId } from "../pr/ai/settings";
import { AGENTS, agentStatus, agentTitle, AUTO_ORDER, type AgentStatus, type ConcreteAgent } from "../pr/ai/agents";
import { deleteAiData } from "../pr/ai/data";
import { refreshInline } from "../pr/ai/store";
import { setDetail } from "../pr/ai/state";
import { DETAIL_NAMES, type Detail } from "../pr/ai/types";
import { Steps } from "../pr/ai/Steps";

export type SettingsPage = "git" | "github" | "ai";

const PAGES: { id: SettingsPage | null; name: string; level: number }[] = [
  { id: null, name: "Version Control", level: 0 },
  { id: "git", name: "Git", level: 1 },
  { id: "github", name: "GitHub", level: 1 },
  { id: null, name: "Tools", level: 0 },
  { id: "ai", name: "AI Explanations", level: 1 },
];

export function openSettings(page: SettingsPage = "ai") {
  return showDialog<void>("Settings", (close) => <Body close={close} initial={page} />, { width: 880, height: 600 });
}

function Body({ close, initial }: { close: () => void; initial: SettingsPage }) {
  const [page, setPage] = useState<SettingsPage>(initial);
  const [ai, setAi] = useState<AiSettings>(() => ({ ...aiSettings() }));
  const apply = () => {
    const prev = aiSettings();
    saveAiSettings(ai);
    if (prev.defaultDetail !== ai.defaultDetail) setDetail(ai.defaultDetail);
    refreshInline();
  };
  const title = PAGES.find((p) => p.id === page)!;
  const parent = PAGES.slice(0, PAGES.indexOf(title)).reverse().find((p) => p.level === 0)!;
  return (
    <>
      <div className="dbody set-body">
        <div className="set-tree" role="tablist" aria-label="Settings pages" aria-orientation="vertical">
          {PAGES.map((p) => (
            <div key={p.name} className={"set-node" + (p.id === page ? " sel" : "") + (p.id ? "" : " group")} style={{ paddingLeft: 8 + p.level * 16 }} {...(p.id && tab(p.id === page, () => setPage(p.id!)))} onClick={() => p.id && setPage(p.id)}>
              {p.id ? "" : "▾ "}
              {p.name}
            </div>
          ))}
        </div>
        <div className="set-page">
          <div className="set-crumb">
            {parent.name} <span className="dim">›</span> {title.name}
          </div>
          {page === "git" && <GitPage />}
          {page === "github" && <GitHubPage />}
          {page === "ai" && <AiPage s={ai} set={(p) => setAi({ ...ai, ...p })} />}
        </div>
      </div>
      <DialogFooter
        onOk={() => {
          apply();
          close();
        }}
        onCancel={() => close()}
      >
        <button className="btn" onClick={apply}>
          Apply
        </button>
      </DialogFooter>
    </>
  );
}

// ------------------------------------------------------------------ Version Control › Git

function GitPage() {
  const [g, setG] = useState<GitCheck | null>(gitStatus());
  const [busy, setBusy] = useState(false);
  return (
    <>
      <div className="set-row">
        <span className="set-label">Path to Git executable:</span>
        <span className="set-value">{g?.ok ? g.path : "not found"}</span>
      </div>
      {g?.ok && (
        <div className="set-hint">
          Git {g.version}, found {g.where === "PATH" ? "on PATH" : `in the ${g.where} install folder`}. GitViewer uses the git installed on this computer, with its configuration and credentials.
        </div>
      )}
      {g && !g.ok && <div className="set-hint error">No working Git was found. {IS_WIN ? "Install Git for Windows (winget install --id Git.Git -e)" : IS_MAC ? "Install it (xcode-select --install, or brew install git)" : "Install git with your package manager"} and click Test.</div>}
      <div className="set-row">
        <span className="set-label" />
        <button
          className="btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setG(await checkGit());
            setBusy(false);
          }}
        >
          {busy ? "Testing…" : "Test"}
        </button>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Version Control › GitHub

function GitHubPage() {
  useSyncExternalStore(onAuthChange, authVersion);
  const gh = makeGhRepo("github.com", "", "");
  useEffect(() => {
    ensureAuth(gh.host);
  }, []);
  const a = currentAuth(gh.host);
  return (
    <>
      <div className="set-group">github.com</div>
      <div className="set-row">
        <span className="set-label">Signed in:</span>
        <span className="set-value">{a ? (a.source === "git" ? `with ${GIT_SIGN_IN} (the same sign-in git uses)` : "with a personal access token") : "no (anonymous access: public repositories, 60 requests/hour)"}</span>
      </div>
      <div className="set-hint">
        GitViewer first uses the GitHub sign-in that git already has, so nothing needs to be set up if <code>git push</code> to GitHub works on this computer. A token entered here takes precedence.
      </div>
      <div className="set-row">
        <span className="set-label" />
        <div className="row" style={{ gap: 8 }}>
          <button className="btn" onClick={() => gitLogin(gh)}>
            Log In with Git…
          </button>
          <button className="btn" onClick={() => tokenDialog(gh)}>
            Log In with Token…
          </button>
          <button className="btn" disabled={!a} onClick={() => void logOut(gh)}>
            Log Out
          </button>
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Tools › AI Explanations

const AGENT_IDS: AgentId[] = ["auto", ...(Object.keys(AGENTS) as ConcreteAgent[])];

async function askToDelete() {
  if (!(await confirmDialog("Delete Saved Data", "Delete the saved explanations and conversations of all pull requests?", "Delete"))) return;
  await deleteAiData().then(
    () => notify({ type: "info", title: "Explanations and conversations deleted" }),
    (e) => notify({ type: "error", title: "Cannot delete the saved data", message: String(e?.message || e) }),
  );
}

function AiPage({ s, set }: { s: AiSettings; set: (p: Partial<AiSettings>) => void }) {
  const [status, setStatus] = useState<AgentStatus[] | null>(null);
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    const ids: ConcreteAgent[] = s.agent === "auto" ? AUTO_ORDER : [s.agent];
    const out: AgentStatus[] = [];
    for (const id of ids) out.push(await agentStatus(id, s));
    setStatus(out);
    setChecking(false);
  };
  // Re-check when the agent changes; paths are checked when the field loses focus (not per keystroke).
  useEffect(() => {
    check();
  }, [s.agent]);
  const ready = status?.find((x) => x.ready);
  const broken = status && !ready ? status.find((x) => x.found) ?? status[0] : null;

  return (
    <>
      <div className="set-group">Agent</div>
      <div className="set-hint" style={{ marginLeft: 0 }}>
        Explanations are written by a coding agent installed on this computer, with your own subscription. GitViewer does not call AI services itself. The agent works in an empty folder; Claude Code runs without any tools, Codex CLI and Grok Build run read-only but can still read files on this computer.
      </div>
      <label className="set-row">
        <span className="set-label">Agent:</span>
        <select className="input" value={s.agent} onChange={(e) => set({ agent: e.target.value as AgentId, agentPath: "" })}>
          {AGENT_IDS.map((id) => (
            <option key={id} value={id}>
              {agentTitle(id)}
            </option>
          ))}
        </select>
        <button className="btn" disabled={checking} onClick={check}>
          {checking ? "Checking…" : "Check"}
        </button>
      </label>
      {status && (
        <table className="ai-agents set-indent">
          <tbody>
            {status.map((a) => (
              <tr key={a.agent}>
                <td>
                  <b>{a.name}</b>
                </td>
                <td>
                  <span style={{ color: a.ready ? "var(--success)" : undefined }}>{a.ready ? (a === ready ? "Ready — will be used" : "Ready") : a.problem}</span>
                  {a.found && (
                    <div className="dim ellipsis" title={a.found.path}>
                      {a.found.path} ({a.found.where})
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {broken && (
        <div className="set-indent set-fix">
          <Steps steps={broken.fix} />
        </div>
      )}
      {s.agent !== "auto" && s.agent !== "custom" && (
        <label className="set-row">
          <span className="set-label">Program path:</span>
          <input className="input grow" placeholder="detect automatically" value={s.agentPath} onChange={(e) => set({ agentPath: e.target.value.trim().replace(/^"|"$/g, "") })} onBlur={check} />
        </label>
      )}
      {s.agent === "custom" && (
        <>
          <label className="set-row">
            <span className="set-label">Program:</span>
            <input className="input grow" placeholder={IS_WIN ? "C:\\path\\to\\agent.exe" : "/path/to/agent"} value={s.customProgram} onChange={(e) => set({ customProgram: e.target.value.trim().replace(/^"|"$/g, "") })} onBlur={check} />
          </label>
          <label className="set-row">
            <span className="set-label">Arguments:</span>
            <input className="input grow" value={s.customArgs} onChange={(e) => set({ customArgs: e.target.value })} />
          </label>
          <div className="set-hint">The prompt is sent to standard input; the program must print its answer to standard output: JSON for explanations (the prompt has the schema), text for questions.</div>
        </>
      )}
      {s.agent !== "custom" && (
        <label className="set-row">
          <span className="set-label">Model:</span>
          <input className="input" style={{ width: 240 }} placeholder="agent's default" value={s.model} onChange={(e) => set({ model: e.target.value.trim() })} />
        </label>
      )}
      <label className="set-row">
        <span className="set-label">Time limit:</span>
        <input className="input" type="number" min={1} max={60} style={{ width: 70 }} value={s.timeoutMin} onChange={(e) => set({ timeoutMin: Math.max(1, Math.min(60, Number(e.target.value) || 10)) })} />
        <span className="dim">minutes</span>
      </label>

      <div className="set-group">Language and detail</div>
      <label className="set-row">
        <span className="set-label">Explanation language:</span>
        <select className="input" value={LANGUAGES.includes(s.language) ? s.language : "__other"} onChange={(e) => set({ language: e.target.value === "__other" ? "" : e.target.value })}>
          {LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
          <option value="__other">Other…</option>
        </select>
        {!LANGUAGES.includes(s.language) && <input className="input" style={{ width: 160 }} placeholder="Language name" value={s.language} onChange={(e) => set({ language: e.target.value })} />}
      </label>
      <div className="set-hint">Code, names, flags and quotes from the pull request are kept as they are. Explanations are cached per language.</div>
      <div className="set-row top">
        <span className="set-label">Default detail:</span>
        <div className="col" style={{ gap: 4 }}>
          {DETAIL_NAMES.map((n, i) => (
            <label key={n} className="set-radio">
              <input type="radio" checked={s.defaultDetail === i} onChange={() => set({ defaultDetail: i as Detail })} />
              <b>{n}</b> <span className="dim">— {["one phrase per change", "what changed and why", "how it works, subtleties, links between files"][i]}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="set-group">Review guide</div>
      <div className="set-row top">
        <span className="set-label">Open in:</span>
        <div className="col" style={{ gap: 4 }}>
          {(
            [
              ["map", "Map", "the whole pull request on one page"],
              ["route", "Route", "chapter by chapter"],
              ["files", "Files", "file by file"],
            ] as const
          ).map(([m, n, hint]) => (
            <label key={m} className="set-radio">
              <input type="radio" checked={s.startMode === m} onChange={() => set({ startMode: m })} />
              {n} <span className="dim">— {hint}</span>
            </label>
          ))}
        </div>
      </div>
      <label className="set-radio set-indent">
        <input type="checkbox" checked={s.inDiff} onChange={(e) => set({ inDiff: e.target.checked })} />
        Show explanations inside pull request diffs
      </label>

      <div className="set-group">Saved data</div>
      <div className="set-row">
        <span className="set-label">On this computer:</span>
        <button className="btn" onClick={() => void askToDelete()}>
          Delete Explanations and Conversations…
        </button>
      </div>
      <div className="set-hint">Explanations are kept for the last version of each pull request, conversations until you delete them.</div>
    </>
  );
}
