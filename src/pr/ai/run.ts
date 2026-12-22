// One run of a coding agent: find a ready one, give it an empty folder, delete the folder afterwards.
// What went wrong is described as a Problem: a text for the user and the steps that fix it.
import { backend } from "../../backend";
import { sysEnv, dataDir, join } from "../../system/programs";
import type { PrData } from "../model";
import { AGENTS, AgentError, pickAgent, type AgentStatus, type Step } from "./agents";
import { aiSettings } from "./settings";

export interface Problem {
  title: string;
  message: string;
  output?: string;
  fix: Step[];
  /** no agent is ready: the state of each */
  agents?: AgentStatus[];
}
class NotReady extends Error {
  constructor(public problem: Problem) {
    super(problem.title);
  }
}
export function toProblem(e: any, title: string): Problem {
  if (e instanceof NotReady) return e.problem;
  const known = e instanceof AgentError;
  return { title, message: String(e?.message || e), output: known ? e.output : undefined, fix: known ? e.fix : [] };
}

let seq = 0;
export const newJobId = () => `ai-${Date.now()}-${++seq}`;

const appDir = async () => dataDir(await sysEnv());
/** Explanations and conversations, one or more files per pull request. */
export const cacheDir = async () => join(await appDir(), "ai-cache");
const prName = (d: PrData) => `${d.gh.host}_${d.gh.owner}_${d.gh.name}_${d.pr.number}`.replace(/[^\w.-]/g, "_");
/** A file about this pull request in the app's own data folder. */
export const prFile = async (d: PrData, suffix: string) => join(await cacheDir(), `${prName(d)}_${suffix}.json`);

/** Delete the explanations of earlier versions of this pull request. */
export async function dropOldVersions(d: PrData) {
  const dir = await cacheDir();
  const prefix = prName(d) + "_";
  for (const f of await backend.listDir(dir)) {
    const head = f.name.startsWith(prefix) ? /^([0-9a-f]{12})_\w+_v\d+\.json$/.exec(f.name.slice(prefix.length))?.[1] : undefined;
    if (head && head !== d.head.slice(0, 12)) await backend.removePath(join(dir, f.name));
  }
}

export interface AgentRun {
  jobId: string;
  /** JSON Schema of the answer; null = the answer is plain text */
  schema: object | null;
  /** `withSchema`: the agent cannot enforce the schema itself, so the prompt has to include it */
  prompt: (withSchema: boolean) => string | Promise<string>;
  /** false once the run was cancelled or replaced */
  active: () => boolean;
  onAgent: (name: string) => void;
}

/** Returns null when the run was cancelled. Stop a running one with backend.procKill(jobId). */
export async function runAgent(r: AgentRun): Promise<{ agent: string; text: string } | null> {
  const s = aiSettings();
  let dir = "";
  try {
    dir = join(await appDir(), "ai-runs", r.jobId);
    const { ready, all } = await pickAgent(s);
    if (!r.active()) return null;
    if (!ready) {
      const one = all.length === 1 ? all[0] : null;
      throw new NotReady({
        title: one ? one.problem ?? `${one.name} is not ready` : "No coding agent is ready",
        message: one
          ? `GitViewer uses ${one.name}${one.found ? ` (${one.found.path})` : ""}.`
          : "GitViewer uses a coding agent installed on this computer: Claude Code, Codex CLI or Grok Build (formerly Cursor Agent). It does not call AI services itself. None of them is ready:",
        output: one?.output,
        fix: one ? one.fix : [],
        agents: one ? undefined : all,
      });
    }
    r.onAgent(ready.name);
    const def = AGENTS[ready.agent];
    const prompt = await r.prompt(!!r.schema && !def.nativeSchema);
    if (!r.active()) return null;
    await backend.writeTextFile(join(dir, "prompt.txt"), prompt); // creates the working folder
    if (!r.active()) return null;
    const text = await def.run({ path: ready.found!.path, prompt, dir, s, schema: r.schema, jobId: r.jobId, timeoutMs: s.timeoutMin * 60000 });
    return r.active() ? { agent: ready.name, text } : null;
  } finally {
    // The folder holds the full diff (possibly of a private repository): never leave it behind.
    if (dir) backend.removePath(dir).catch(() => {});
  }
}
