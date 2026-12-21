// Explanation jobs, one per pull request: run the agent, keep progress and problems, cache the
// result on disk per (PR, head commit, language). Views subscribe with useExplain().
import { useSyncExternalStore } from "react";
import { backend } from "../../backend";
import { sysEnv } from "../../system/programs";
import { setAnnotations, type Annotation } from "../annotations";
import type { PrData } from "../model";
import { AGENTS, AgentError, extractJson, pickAgent, type AgentStatus, type Step } from "./agents";
import { normalize } from "./normalize";
import { buildPrompt } from "./prompt";
import { aiSettings } from "./settings";
import { SCHEMA_VERSION, type Explanation } from "./types";

export type ExplainState =
  | { status: "idle" }
  | { status: "running"; agent: string; startedAt: number; jobId: string }
  | { status: "done"; x: Explanation; cached: boolean }
  | { status: "error"; title: string; message: string; output?: string; fix: Step[]; agents?: AgentStatus[] };

const states = new Map<string, ExplainState>();
const subs = new Set<() => void>();
const IDLE: ExplainState = { status: "idle" };

export const explainState = (key: string) => states.get(key) ?? IDLE;
function set(d: PrData, s: ExplainState) {
  states.set(d.key, s);
  applyInline(d.key, s.status === "done" ? s.x : null);
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
export function useExplain(key: string): ExplainState {
  return useSyncExternalStore(subscribe, () => explainState(key));
}

// ------------------------------------------------------------------ annotations in diffs

/** Explanation notes as "ai" annotations (prose blocks above their code ranges in diffs). */
export function toAnnotations(x: Explanation): Annotation[] {
  const out: Annotation[] = [];
  x.chapters.forEach((c, ci) =>
    c.anchors.forEach((an, ai) =>
      out.push({ id: `ai:${c.id}:${ai}`, source: "ai", kind: "explanation", path: an.path, side: an.side, startLine: an.start, line: an.end, messages: [], levels: an.text, chapter: { n: ci + 1, title: c.title } }),
    ),
  );
  x.extraAnchors.forEach((an, i) =>
    out.push({ id: `ai:extra:${i}`, source: "ai", kind: "explanation", path: an.path, side: an.side, startLine: an.start, line: an.end, messages: [], levels: an.text, chapter: { n: 0, title: "" } }),
  );
  return out;
}
function applyInline(key: string, x: Explanation | null) {
  setAnnotations(key, "ai", x && aiSettings().inDiff ? toAnnotations(x) : []);
}
/** Re-apply after the "show in diff" setting changed. */
export function refreshInline() {
  for (const [key, s] of states) applyInline(key, s.status === "done" ? s.x : null);
}

// ------------------------------------------------------------------ cache

const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};
async function appDir() {
  const e = await sysEnv();
  return `${e.LOCALAPPDATA || e.TEMP}\\GitViewer`;
}
async function cachePath(d: PrData, language: string) {
  const name = `${d.gh.host}_${d.gh.owner}_${d.gh.name}_${d.pr.number}`.replace(/[^\w.-]/g, "_");
  return `${await appDir()}\\ai-cache\\${name}_${d.head.slice(0, 12)}_${hash(language)}_v${SCHEMA_VERSION}.json`;
}

/** Load a cached explanation for the current head + language (no agent run). */
export async function loadCached(d: PrData) {
  const cur = explainState(d.key);
  if (cur.status === "running" || (cur.status === "done" && cur.x.meta.head === d.head && cur.x.meta.language === aiSettings().language)) return;
  const f = await backend.readTextFile(await cachePath(d, aiSettings().language)).catch(() => null);
  if (explainState(d.key).status === "running") return; // a run started while we were reading
  if (f?.exists) {
    try {
      const x = JSON.parse(f.content) as Explanation;
      if (x?.meta && Array.isArray(x.chapters) && Array.isArray(x.extraAnchors) && x.files && Array.isArray(x.summary)) {
        set(d, { status: "done", x, cached: true });
        return;
      }
    } catch {}
  }
  if (explainState(d.key).status === "done") set(d, IDLE); // explanation of an older head or another language
}

// ------------------------------------------------------------------ run

let seq = 0;
export async function explain(d: PrData) {
  if (explainState(d.key).status === "running") return;
  const s = aiSettings();
  const jobId = `ai-${Date.now()}-${++seq}`;
  /** false once this run was cancelled or replaced: it must not touch the state any more */
  const current = () => {
    const st = explainState(d.key);
    return st.status === "running" && st.jobId === jobId;
  };
  set(d, { status: "running", agent: "Looking for an agent…", startedAt: Date.now(), jobId });
  let dir = "";
  try {
    dir = `${await appDir()}\\ai-runs\\${jobId}`;
    const { ready, all } = await pickAgent(s);
    if (!current()) return;
    if (!ready) {
      const one = all.length === 1 ? all[0] : null;
      set(d, {
        status: "error",
        title: one ? one.problem ?? `${one.name} is not ready` : "No coding agent is ready",
        message: one
          ? `GitViewer writes explanations with ${one.name}${one.found ? ` (${one.found.path})` : ""}.`
          : "GitViewer writes explanations with a coding agent installed on this computer: Claude Code, Codex CLI or Grok Build (formerly Cursor Agent). It does not call AI services itself. None of them is ready:",
        output: one?.output,
        fix: one ? one.fix : [],
        agents: one ? undefined : all,
      });
      return;
    }
    set(d, { status: "running", agent: ready.name, startedAt: Date.now(), jobId });
    const def = AGENTS[ready.agent];
    const prompt = buildPrompt(d, s.language, !def.nativeSchema);
    await backend.writeTextFile(dir + "\\prompt.txt", prompt); // creates the working folder
    if (!current()) return;
    const text = await def.run({ path: ready.found!.path, prompt, dir, s, jobId, timeoutMs: s.timeoutMin * 60000 });
    if (!current()) return;
    let raw: unknown;
    try {
      raw = extractJson(text);
    } catch {
      throw new AgentError(`${ready.name} answered, but not with JSON.`, text.slice(0, 4000));
    }
    const x = normalize(raw, d, { agent: ready.name, language: s.language, head: d.head, generatedAt: new Date().toISOString() });
    // The cache is a convenience: failing to write it must not throw away a finished run.
    await backend.writeTextFile(await cachePath(d, s.language), JSON.stringify(x)).catch(() => {});
    set(d, { status: "done", x, cached: false });
  } catch (e: any) {
    if (!current()) return;
    set(d, {
      status: "error",
      title: "Could not write the explanation",
      message: String(e?.message || e),
      output: e instanceof AgentError ? e.output : undefined,
      fix: e instanceof AgentError ? e.fix : [],
    });
  } finally {
    // The folder holds the full diff (possibly of a private repository): never leave it behind.
    if (dir) backend.removePath(dir).catch(() => {});
  }
}

export async function cancelExplain(d: PrData) {
  const s = explainState(d.key);
  if (s.status !== "running") return;
  set(d, IDLE);
  await backend.procKill(s.jobId).catch(() => false);
}
