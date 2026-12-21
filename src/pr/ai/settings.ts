// Settings › Tools › AI Explanations.
import type { Detail } from "./types";

export type AgentId = "auto" | "claude" | "codex" | "grok" | "custom";
export type StartMode = "map" | "route" | "files";

export interface AiSettings {
  agent: AgentId;
  /** explicit program path for the chosen agent (empty = detect) */
  agentPath: string;
  /** "custom" agent: program + arguments; the prompt goes to stdin, JSON is expected on stdout */
  customProgram: string;
  customArgs: string;
  /** model name passed to the agent (empty = the agent's default) */
  model: string;
  /** language of the explanations ("English", "Русский", …) */
  language: string;
  defaultDetail: Detail;
  startMode: StartMode;
  inDiff: boolean;
  /** minutes before a run is stopped */
  timeoutMin: number;
}

export const LANGUAGES = ["English", "Русский", "Українська", "עברית", "Deutsch", "Español", "Français", "Italiano", "Polski", "Português", "日本語", "中文", "한국어"];

const DEFAULTS: AiSettings = {
  agent: "auto",
  agentPath: "",
  customProgram: "",
  customArgs: "",
  model: "",
  language: "English",
  defaultDetail: 1,
  startMode: "map",
  inDiff: true,
  timeoutMin: 10,
};

const subs = new Set<() => void>();
let cached: AiSettings | null = null;

export function aiSettings(): AiSettings {
  if (!cached) {
    try {
      cached = { ...DEFAULTS, ...JSON.parse(localStorage.getItem("ai.settings") || "{}") };
    } catch {
      cached = { ...DEFAULTS };
    }
  }
  if (!cached!.language.trim()) cached!.language = "English";
  if ((cached!.agent as string) === "cursor") {
    // Cursor Agent became Grok Build: its program path and model names do not carry over.
    cached = { ...cached!, agent: "grok", agentPath: "", model: "" };
    localStorage.setItem("ai.settings", JSON.stringify(cached));
  }
  return cached!;
}
export function saveAiSettings(s: AiSettings) {
  cached = { ...s, language: s.language.trim() || "English" };
  localStorage.setItem("ai.settings", JSON.stringify(cached));
  subs.forEach((f) => f());
}
export const subscribeAiSettings = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
