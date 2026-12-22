// Coding agents installed on this machine that can write explanations: Claude Code, Codex CLI,
// Grok Build (formerly Cursor Agent), or any custom command. GitViewer never calls an LLM API itself: it runs the agent
// the user already has (and is signed in to), without tools / read-only, in an empty folder.
import { backend } from "../../backend";
import { findProgram, sysEnv, clearProgramCache, homeDir, tempDir, join, IS_WIN, type Env, type ExtraDir, type Found } from "../../system/programs";
import { aiSettings, type AgentId, type AiSettings } from "./settings";

export type ConcreteAgent = Exclude<AgentId, "auto">;

export interface Step {
  text: string;
  cmd?: string;
  url?: string;
}

export interface AgentStatus {
  agent: ConcreteAgent;
  name: string;
  found: Found | null;
  ready: boolean;
  /** what is wrong, in one line */
  problem?: string;
  /** raw output of the check, for the details box */
  output?: string;
  fix: Step[];
}

export interface RunCtx {
  path: string;
  prompt: string;
  dir: string; // empty working folder for this run
  s: AiSettings;
  /** JSON Schema of the answer; null = plain text */
  schema: object | null;
  jobId: string;
  timeoutMs: number;
}

interface AgentDef {
  id: ConcreteAgent;
  name: string;
  exe: string[];
  dirs: (e: Env) => ExtraDir[];
  install: Step[];
  login: (path: string) => Step[];
  /** null = ready; otherwise the problem and raw output */
  check: (path: string, cwd: string) => Promise<{ problem: string; output: string } | null>;
  /** does the agent enforce the JSON schema itself (else the schema goes into the prompt) */
  nativeSchema: boolean;
  run: (c: RunCtx) => Promise<string>;
}

export class AgentError extends Error {
  constructor(message: string, public output = "", public fix: Step[] = []) {
    super(message);
  }
}

/** A program path as typed in the user's shell (PowerShell on Windows, a POSIX shell elsewhere). */
const q = (p: string) => (!/[\s'"]/.test(p) ? p : IS_WIN ? `& "${p}"` : `'${p.replace(/'/g, "'\\''")}'`);
const IN_TERMINAL = IS_WIN ? "in PowerShell or Windows Terminal" : "in Terminal";
const SHELL = IS_WIN ? "PowerShell" : "Terminal";
const tail = (s: string, n = 4000) => (s.length > n ? "…" + s.slice(-n) : s);

async function exec(c: RunCtx, args: string[], input?: string) {
  const r = await backend.procRun(c.path, args, { cwd: c.dir, input, timeoutMs: c.timeoutMs, jobId: c.jobId });
  if (r.killed) throw new AgentError("Stopped.");
  if (r.timedOut) throw new AgentError(`The agent did not finish in ${Math.round(c.timeoutMs / 60000)} min. Try again, choose a faster model in Settings, or raise the time limit there.`, tail(r.stderr + "\n" + r.stdout));
  return r;
}

/** Pull the JSON object out of an agent's text answer (tolerates ```json fences and prose). */
export function extractJson(text: string): unknown {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {}
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(t);
  if (fence) {
    try {
      return JSON.parse(fence[1]);
    } catch {}
  }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error("no JSON object in the answer");
}

/** Where npm / Homebrew put globally installed command-line tools. */
const nodeDirs = (e: Env): ExtraDir[] => [
  { dir: join(e.APPDATA, "npm"), where: "npm global", os: "win" },
  { dir: "/opt/homebrew/bin", where: "Homebrew", os: "mac" },
  { dir: "/usr/local/bin", where: "/usr/local/bin", os: "unix" },
  { dir: join(homeDir(e), ".npm-global", "bin"), where: "npm global", os: "unix" },
  { dir: join(homeDir(e), ".nvm", "versions", "node", "*", "bin"), where: "npm global (nvm)", os: "unix" },
  { dir: join(homeDir(e), ".bun", "bin"), where: "bun global", os: "unix" },
];

const CLAUDE: AgentDef = {
  id: "claude",
  name: "Claude Code",
  exe: ["claude"],
  dirs: (e) => [
    { dir: join(homeDir(e), ".local", "bin"), where: "Claude Code installer" },
    { dir: join(homeDir(e), ".claude", "local"), where: "Claude Code (local install)" },
    ...nodeDirs(e),
    { dir: join(e.LOCALAPPDATA, "Claude-Data", "claude_*", "claude-code", "*", "*"), where: "bundled with the Claude desktop app", os: "win" },
  ],
  install: [
    { text: `Install Claude Code (${SHELL}):`, cmd: IS_WIN ? "irm https://claude.ai/install.ps1 | iex" : "curl -fsSL https://claude.ai/install.sh | bash" },
    { text: "Sign in once:", cmd: "claude auth login" },
  ],
  login: (p) => [{ text: `Sign in to Claude Code once, ${IN_TERMINAL}:`, cmd: `${q(p)} auth login` }],
  async check(path, cwd) {
    const r = await backend.procRun(path, ["auth", "status", "--json"], { cwd, timeoutMs: 30000 });
    if (r.code === -1) return { problem: "Cannot start the program.", output: r.stderr };
    try {
      const j = JSON.parse(r.stdout);
      return j.loggedIn ? null : { problem: "Claude Code is installed but not signed in.", output: r.stdout };
    } catch {
      return r.code === 0 ? null : { problem: "`claude auth status` failed.", output: tail(r.stderr || r.stdout) };
    }
  },
  nativeSchema: true,
  async run(c) {
    const args = ["-p", "--output-format", "json", ...(c.schema ? ["--json-schema", JSON.stringify(c.schema)] : []), "--tools", "", "--no-session-persistence", "--strict-mcp-config"];
    if (c.s.model) args.push("--model", c.s.model);
    const r = await exec(c, args, c.prompt);
    let j: any;
    try {
      j = JSON.parse(r.stdout);
    } catch {
      throw new AgentError("Claude Code did not return JSON.", tail(r.stderr + "\n" + r.stdout));
    }
    if (j.is_error) {
      const msg = String(j.result || j.api_error || "error");
      const fix = /log ?in|credential|auth/i.test(msg) ? CLAUDE.login(c.path) : [];
      throw new AgentError("Claude Code: " + msg, tail(r.stdout), fix);
    }
    return j.structured_output ? JSON.stringify(j.structured_output) : String(j.result ?? "");
  },
};

const CODEX: AgentDef = {
  id: "codex",
  name: "Codex CLI",
  exe: ["codex"],
  dirs: (e) => [...nodeDirs(e), { dir: join(homeDir(e), ".local", "bin"), where: "user bin" }],
  install: [
    IS_WIN ? { text: "Install Codex CLI (needs Node.js):", cmd: "npm install -g @openai/codex" } : { text: "Install Codex CLI (Homebrew, or npm install -g @openai/codex):", cmd: "brew install codex" },
    { text: "Sign in once:", cmd: "codex login" },
  ],
  login: (p) => [{ text: `Sign in to Codex once, ${IN_TERMINAL}:`, cmd: `${q(p)} login` }],
  async check(path, cwd) {
    const r = await backend.procRun(path, ["login", "status"], { cwd, timeoutMs: 30000 });
    if (r.code === -1) return { problem: "Cannot start the program.", output: r.stderr };
    return r.code === 0 ? null : { problem: "Codex is installed but not signed in.", output: tail(r.stderr || r.stdout) };
  },
  nativeSchema: true,
  async run(c) {
    const schema = join(c.dir, "schema.json"), out = join(c.dir, "answer.txt");
    if (c.schema) await backend.writeTextFile(schema, JSON.stringify(c.schema));
    const args = ["exec", "--skip-git-repo-check", "--sandbox", "read-only", "--color", "never", ...(c.schema ? ["--output-schema", schema] : []), "--output-last-message", out];
    if (c.s.model) args.push("-m", c.s.model);
    args.push("-");
    const r = await exec(c, args, c.prompt);
    const f = await backend.readTextFile(out);
    if (!f.exists || !f.content.trim()) throw new AgentError(`Codex returned no answer (exit code ${r.code}).`, tail(r.stderr + "\n" + r.stdout));
    return f.content;
  },
};

/**
 * Grok Build CLI (`grok`), which replaced Cursor's command-line agent (cursor-agent).
 * Checked with grok 2.0.25. `--json-schema` is refused for Cursor-managed sign-ins, so the schema
 * goes into the prompt; the prompt is passed as a file (too long for a Windows command line).
 */
const GROK: AgentDef = {
  id: "grok",
  name: "Grok Build",
  exe: ["grok"],
  dirs: (e) => [{ dir: join(homeDir(e), ".grok", "bin"), where: "Grok Build installer" }, ...nodeDirs(e)],
  install: [
    IS_WIN
      ? {
          text: "Install Grok Build, the successor of Cursor's command-line agent (PowerShell; if it fails with \"The property 'Platform' cannot be found\", run Set-StrictMode -Off first):",
          cmd: "irm https://x.ai/cli/unified/install.ps1 | iex",
        }
      : { text: "Install Grok Build, the successor of Cursor's command-line agent (Terminal):", cmd: "curl -fsSL https://x.ai/cli/unified/install.sh | bash" },
    { text: "Open a new terminal and sign in once:", cmd: "grok login" },
  ],
  login: (p) => [{ text: `Sign in to Grok Build once, ${IN_TERMINAL}:`, cmd: `${q(p)} login` }],
  async check(path, cwd) {
    const r = await backend.procRun(path, ["whoami", "--format", "json"], { cwd, timeoutMs: 60000 });
    if (r.code === -1) return { problem: "Cannot start the program.", output: r.stderr };
    try {
      const j: any = extractJson(r.stdout); // tolerate a banner or update notice before the JSON
      return j.isAuthenticated ? null : { problem: "Grok Build is installed but not signed in.", output: tail(r.stdout) };
    } catch {
      return { problem: /not logged in/i.test(r.stdout + r.stderr) ? "Grok Build is installed but not signed in." : "`grok whoami` failed.", output: tail(r.stderr || r.stdout) };
    }
  },
  nativeSchema: false,
  async run(c) {
    const file = join(c.dir, "prompt.md");
    await backend.writeTextFile(file, c.prompt);
    const args = [
      "--prompt-file", file,
      "--output-format", "json",
      "--cwd", c.dir,
      "--tools", "", // no built-in tools: everything it needs is in the prompt
      "--permission-mode", "dontAsk",
      "--no-subagents", "--no-memory", "--disable-web-search", "--no-plan",
      "--max-turns", "3",
    ];
    if (c.s.model) args.push("--model", c.s.model);
    const r = await exec(c, args);
    let j: any;
    try {
      j = JSON.parse(r.stdout);
    } catch {
      const all = r.stderr + "\n" + r.stdout;
      const auth = /not logged in|log ?in|sign ?in|unauthori|credential/i.test(all);
      throw new AgentError(auth ? "Grok Build is not signed in." : `Grok Build did not return JSON (exit code ${r.code}).`, tail(all), auth ? GROK.login(c.path) : []);
    }
    if (j.is_error || j.type === "error") {
      const msg = String(j.message || j.result || j.subtype || "error");
      const auth = /not logged in|log ?in|sign ?in|unauthori|credential/i.test(msg);
      throw new AgentError("Grok Build: " + msg, tail(r.stdout + "\n" + r.stderr), auth ? GROK.login(c.path) : []);
    }
    return String(j.result ?? j.text ?? "");
  },
};

/** A text answer; a Claude-style envelope is accepted too. */
export function plainText(out: string): string {
  try {
    const j = JSON.parse(out);
    if (typeof j?.result === "string") return j.result;
  } catch {}
  return out;
}

/** Split a command line into arguments ("quoted parts" keep their spaces). */
export const splitArgs = (s: string) => [...s.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);

const CUSTOM: AgentDef = {
  id: "custom",
  name: "Custom command",
  exe: [],
  dirs: () => [],
  install: [{ text: "Set the program and its arguments in Settings › Tools › AI Explanations. The prompt is sent to its standard input; it must print the answer: JSON for explanations, text for questions." }],
  login: () => [],
  check: async () => null,
  nativeSchema: false,
  async run(c) {
    const r = await exec({ ...c, path: c.s.customProgram }, splitArgs(c.s.customArgs), c.prompt);
    if (r.code !== 0) throw new AgentError(`The custom command failed (exit code ${r.code}).`, tail(r.stderr + "\n" + r.stdout));
    if (!c.schema) return plainText(r.stdout);
    const j: any = extractJson(r.stdout);
    // Accept a Claude-style envelope too.
    if (j && typeof j === "object" && "structured_output" in j) return JSON.stringify(j.structured_output);
    return JSON.stringify(j);
  },
};

export const AGENTS: Record<ConcreteAgent, AgentDef> = { claude: CLAUDE, codex: CODEX, grok: GROK, custom: CUSTOM };
/** Name for the UI, e.g. in the list of the settings. */
export const agentTitle = (id: AgentId) => (id === "auto" ? "Detect automatically" : id === "grok" ? `${GROK.name} (formerly Cursor Agent)` : AGENTS[id].name);
export const AUTO_ORDER: ConcreteAgent[] = ["claude", "codex", "grok"];

/** Every installation of `id` (explicit path from Settings first). */
export async function locate(id: ConcreteAgent, s = aiSettings()): Promise<Found[]> {
  const def = AGENTS[id];
  if (id === "custom") return s.customProgram ? [{ path: s.customProgram, where: "Settings" }] : [];
  const found = await findProgram(def.exe, def.dirs(await sysEnv()));
  if (s.agent === id && s.agentPath) return [{ path: s.agentPath, where: "Settings" }, ...found.filter((f) => f.path.toLowerCase() !== s.agentPath.toLowerCase())];
  return found;
}

/** Status of one agent: found? signed in? and how to fix it. Tries every installation found. */
export async function agentStatus(id: ConcreteAgent, s = aiSettings()): Promise<AgentStatus> {
  const def = AGENTS[id];
  const cwd = tempDir(await sysEnv());
  const found = await locate(id, s);
  if (!found.length)
    return {
      agent: id,
      name: def.name,
      found: null,
      ready: false,
      problem:
        id === "custom"
          ? "No custom command is set."
          : id === "grok" && (await findProgram(["cursor"])).length
            ? "The Cursor editor is installed, but its command-line agent is a separate install: Grok Build (grok), formerly Cursor Agent."
            : `${def.name} is not installed (not on PATH and not in its usual install folders).`,
      fix: def.install,
    };
  let first: AgentStatus | null = null;
  for (const f of found) {
    const p = await def.check(f.path, cwd).catch((e) => ({ problem: String(e?.message || e), output: "" }));
    if (!p) return { agent: id, name: def.name, found: f, ready: true, fix: [] };
    // A copy bundled inside another app (the Claude desktop app) moves on every update of that app:
    // recommend a standalone install rather than signing in to the bundled copy.
    const bundled = f.where.startsWith("bundled");
    first ??= {
      agent: id,
      name: def.name,
      found: f,
      ready: false,
      problem: bundled ? `Only the copy of ${def.name} bundled with the Claude desktop app was found, and it is not signed in for use outside that app.` : p.problem,
      output: p.output,
      fix: p.problem.startsWith("Cannot start") || bundled ? def.install : def.login(f.path),
    };
  }
  return first!;
}

/** The agent to use: the one chosen in Settings, or the first ready one ("auto"). */
export async function pickAgent(s = aiSettings()): Promise<{ ready: AgentStatus | null; all: AgentStatus[] }> {
  clearProgramCache();
  if (s.agent !== "auto") {
    const st = await agentStatus(s.agent, s);
    return { ready: st.ready ? st : null, all: [st] };
  }
  const all: AgentStatus[] = [];
  for (const id of AUTO_ORDER) {
    const st = await agentStatus(id, s);
    all.push(st);
    if (st.ready) return { ready: st, all };
  }
  return { ready: null, all };
}
