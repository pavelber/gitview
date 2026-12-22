// Questions about a pull request, answered by the coding agent on this computer. One conversation per
// pull request, kept on disk next to the explanations.
import { useSyncExternalStore } from "react";
import { backend } from "../../backend";
import { fileAtCommit } from "../../github/api";
import type { MenuItem } from "../../ui/overlays";
import { observable } from "../../util/observable";
import { wbState, type DiffSelection } from "../../workbench";
import type { PrData } from "../model";
import { showPr } from "../nav";
import { AgentError } from "./agents";
import { buildAskPrompt, type AskFile } from "./prompt";
import { newJobId, prFile, runAgent, toProblem, type Problem } from "./run";

/** Code the question is about, selected in a diff. */
export interface AskContext extends DiffSelection {
  /** the lines are those of the pull request's diff (not of a single commit) */
  inPr: boolean;
}
interface Base {
  id: string; // also the job id of the run
  question: string;
  context?: AskContext;
  at: string;
  head: string; // the version the question was asked about
}
export type Answered = Base & { status: "done"; agent: string; answer: string };
export type Qa = Answered | (Base & { status: "running"; agent: string }) | (Base & { status: "error"; problem: Problem });

interface Chat {
  loaded: boolean;
  items: Qa[];
  draft: string;
  context?: AskContext;
}
const EMPTY: Chat = { loaded: false, items: [], draft: "" };
const chats = observable<Record<string, Chat>>({});
const chatOf = (key: string) => chats.get()[key] ?? EMPTY;
const patch = (key: string, p: Partial<Chat>) => chats.set({ ...chats.get(), [key]: { ...chatOf(key), ...p } });
export const useChat = (key: string) => useSyncExternalStore(chats.subscribe, () => chatOf(key));
export const setDraft = (key: string, draft: string) => patch(key, { draft });
export const setContext = (key: string, context?: AskContext) => patch(key, { context });
export const isRunning = (c: Chat) => c.items.some((x) => x.status === "running");

// ------------------------------------------------------------------ disk

const chatFile = (d: PrData) => prFile(d, "ask_v1");
const answered = (items: Qa[]) => items.filter((x): x is Answered => x.status === "done");

export async function loadChat(d: PrData) {
  if (chatOf(d.key).loaded) return;
  let items: Qa[] = [];
  try {
    const f = await backend.readTextFile(await chatFile(d));
    const j = f.exists ? JSON.parse(f.content) : [];
    if (Array.isArray(j)) items = j.filter((x) => x?.status === "done" && typeof x.question === "string" && typeof x.answer === "string");
  } catch {} // a damaged file: start again
  if (!chatOf(d.key).loaded) patch(d.key, { loaded: true, items });
}
const save = async (d: PrData) => backend.writeTextFile(await chatFile(d), JSON.stringify(answered(chatOf(d.key).items))).catch(() => {});

// ------------------------------------------------------------------ asking

/** The file of this pull request in the diff the user is looking at. */
export function viewedFile(d: PrData): string | null {
  const s = wbState();
  const t = s.tabs.find((x) => x.id === s.active);
  const r = t?.kind === "diff" ? t.chain[t.index] : null;
  return r && r.annotations === d.key ? r.title : null;
}

/** The whole file behind the question: the diff alone shows only a few lines around each change. */
async function wholeFile(d: PrData, context: AskContext | undefined, viewed: string | null): Promise<AskFile | null> {
  const f = d.files.find((x) => x.path === viewed);
  const at = context ? { path: context.path, rev: context.rev, side: context.side, inPr: context.inPr } : f && f.kind !== "deleted" ? { path: f.path, rev: d.head, side: "right" as const, inPr: true } : null;
  if (!at) return null;
  try {
    const c = await fileAtCommit(d.gh, at.rev, at.path);
    return c.exists && !c.binary ? { ...at, content: c.content } : null;
  } catch {
    return null; // the diff is still there
  }
}

export async function ask(d: PrData, question: string, context = chatOf(d.key).context) {
  const q = question.trim();
  await loadChat(d);
  if (!q || isRunning(chatOf(d.key))) return;
  const viewed = viewedFile(d);
  const base: Base = { id: newJobId(), question: q, context, at: new Date().toISOString(), head: d.head };
  const history = answered(chatOf(d.key).items);
  const put = (x: Qa) => patch(d.key, { items: chatOf(d.key).items.map((y) => (y.id === x.id ? x : y)) });
  const active = () => chatOf(d.key).items.some((x) => x.id === base.id && x.status === "running");
  const running = (agent: string): Qa => ({ ...base, status: "running", agent });
  patch(d.key, { items: [...chatOf(d.key).items, running("Looking for an agent")], draft: "", context: undefined });
  try {
    const r = await runAgent({
      jobId: base.id,
      schema: null,
      prompt: async () => buildAskPrompt(d, { question: q, context, viewed, file: await wholeFile(d, context, viewed) }, history),
      active,
      onAgent: (name) => put(running(name)),
    });
    if (!r) return;
    const answer = r.text.trim();
    if (!answer) throw new AgentError(`${r.agent} returned an empty answer.`);
    put({ ...base, status: "done", agent: r.agent, answer });
    await save(d);
  } catch (e) {
    if (active()) put({ ...base, status: "error", problem: toProblem(e, "No answer") });
  }
}

const remove = (d: PrData, id: string) => patch(d.key, { items: chatOf(d.key).items.filter((x) => x.id !== id) });

/** Stops the running question and puts it back into the input, unless something new is there. */
export async function stopAsking(d: PrData) {
  const x = chatOf(d.key).items.find((y) => y.status === "running");
  if (!x) return;
  remove(d, x.id);
  const c = chatOf(d.key);
  if (!c.draft.trim()) patch(d.key, { draft: x.question, context: c.context ?? x.context });
  await backend.procKill(x.id).catch(() => false);
}
export function askAgain(d: PrData, x: Qa) {
  if (isRunning(chatOf(d.key))) return;
  remove(d, x.id);
  void ask(d, x.question, x.context);
}
export async function clearChat(d: PrData) {
  const run = chatOf(d.key).items.find((x) => x.status === "running");
  patch(d.key, { items: [] });
  if (run) await backend.procKill(run.id).catch(() => false);
  await backend.removePath(await chatFile(d)).catch(() => {});
}

/** Forget every finished question (their files are deleted by deleteAiData). */
export function forgetChats() {
  for (const [key, c] of Object.entries(chats.get())) patch(key, { items: c.items.filter((x) => x.status === "running") });
}

/** Context menu of the pull request's diffs. */
export function askMenu(d: PrData, sel: DiffSelection, inPr: boolean): MenuItem[] {
  return [
    {
      text: sel.start === sel.end ? "Ask About This Line…" : "Ask About Selected Lines…",
      action: () => {
        setContext(d.key, { ...sel, inPr });
        showPr(d.gh, d.pr.number, "ask");
      },
    },
  ];
}
