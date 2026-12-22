// Explanation jobs, one per pull request: run the agent, keep progress and problems, cache the
// result on disk per (PR, head commit, language). Views subscribe with useExplain().
import { useEffect, useSyncExternalStore } from "react";
import { backend } from "../../backend";
import { setAnnotations, type Annotation } from "../annotations";
import type { PrData } from "../model";
import { AgentError, extractJson } from "./agents";
import { normalize } from "./normalize";
import { buildPrompt } from "./prompt";
import { dropOldVersions, newJobId, prFile, runAgent, toProblem, type Problem } from "./run";
import { observable } from "../../util/observable";
import { aiSettings, subscribeAiSettings } from "./settings";
import { RAW_SCHEMA, SCHEMA_VERSION, type Explanation } from "./types";

export type ExplainState =
  | { status: "idle" }
  | { status: "running"; agent: string; startedAt: number; jobId: string }
  | { status: "done"; x: Explanation; cached: boolean }
  | ({ status: "error" } & Problem);

const states = observable<Record<string, ExplainState>>({});
const IDLE: ExplainState = { status: "idle" };

export const explainState = (key: string) => states.get()[key] ?? IDLE;
function setState(key: string, s: ExplainState) {
  applyInline(key, s.status === "done" ? s.x : null);
  states.set({ ...states.get(), [key]: s });
}
const set = (d: PrData, s: ExplainState) => setState(d.key, s);

/** The explanation of this version in the language of the settings; loads it if it was written before. */
export function useExplain(d: PrData): ExplainState {
  const st = useSyncExternalStore(states.subscribe, () => explainState(d.key));
  const language = useSyncExternalStore(subscribeAiSettings, () => aiSettings().language);
  // Also when a run ends: the pull request or the language may have changed meanwhile.
  useEffect(() => void loadCached(d), [d.key, d.head, language, st.status]);
  return st;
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
  for (const [key, s] of Object.entries(states.get())) applyInline(key, s.status === "done" ? s.x : null);
}

// ------------------------------------------------------------------ cache

const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};
const cachePath = (d: PrData, language: string) => prFile(d, `${d.head.slice(0, 12)}_${hash(language)}_v${SCHEMA_VERSION}`);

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

export async function explain(d: PrData) {
  if (explainState(d.key).status === "running") return;
  const { language } = aiSettings();
  const jobId = newJobId();
  /** false once this run was cancelled or replaced: it must not touch the state any more */
  const active = () => {
    const st = explainState(d.key);
    return st.status === "running" && st.jobId === jobId;
  };
  const running = (agent: string) => set(d, { status: "running", agent, startedAt: Date.now(), jobId });
  running("Looking for an agent…");
  try {
    const r = await runAgent({ jobId, schema: RAW_SCHEMA, prompt: (withSchema) => buildPrompt(d, language, withSchema), active, onAgent: running });
    if (!r) return;
    let raw: unknown;
    try {
      raw = extractJson(r.text);
    } catch {
      throw new AgentError(`${r.agent} answered, but not with JSON.`, r.text.slice(0, 4000));
    }
    const x = normalize(raw, d, { agent: r.agent, language, head: d.head, generatedAt: new Date().toISOString() });
    // The cache is a convenience: failing to write it must not throw away a finished run.
    await backend.writeTextFile(await cachePath(d, language), JSON.stringify(x)).then(() => dropOldVersions(d)).catch(() => {});
    set(d, { status: "done", x, cached: false });
  } catch (e) {
    if (active()) set(d, { status: "error", ...toProblem(e, "Could not write the explanation") });
  }
}

/** Forget every finished explanation (their files are deleted by deleteAiData). */
export function forgetExplanations() {
  for (const [key, s] of Object.entries(states.get())) if (s.status === "done") setState(key, IDLE);
}

export async function cancelExplain(d: PrData) {
  const s = explainState(d.key);
  if (s.status !== "running") return;
  set(d, IDLE);
  await backend.procKill(s.jobId).catch(() => false);
}
