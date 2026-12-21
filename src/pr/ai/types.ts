// The explanation of a pull request, as produced by a coding agent and shown by the review guide
// (Map / Route / Files) and inside diffs. RAW_SCHEMA is the contract given to the agent; normalize()
// (./normalize.ts) turns its answer into Explanation.

export type Detail = 0 | 1 | 2;
export const DETAIL_NAMES = ["Brief", "Normal", "Detailed"] as const;
/** Text per detail level: [brief, normal, detailed]. null = nothing at that level. */
export type Leveled = [string | null, string, string];

export type Side = "left" | "right";
export interface Range {
  path: string;
  side: Side;
  start: number;
  end: number;
}
export interface Anchor extends Range {
  /** prose shown above this code range in the diff */
  text: Leveled;
}

export const CHAPTER_KINDS = ["behavior", "api", "ux", "refactor", "fix", "perf", "security", "docs", "tests", "build"] as const;
export type ChapterKind = (typeof CHAPTER_KINDS)[number];
export interface Chapter {
  id: string;
  title: string;
  kind: ChapterKind;
  text: Leveled;
  anchors: Anchor[];
}

export const FILE_CATEGORIES = ["logic", "text", "tests", "docs", "config", "generated"] as const;
export type FileCategory = (typeof FILE_CATEGORIES)[number];

export interface Explanation {
  summary: Leveled;
  beforeAfter: { aspect: string; before: string; after: string }[];
  chapters: Chapter[];
  /** notes outside the route: shown in the diff and in Files mode */
  extraAnchors: Anchor[];
  files: Record<string, { category: FileCategory; text: Leveled }>;
  risks: { text: string; level: Detail; anchor?: Range }[];
  readingOrder: { path: string; why: string }[];
  meta: { agent: string; language: string; head: string; generatedAt: string; droppedAnchors: number };
}

export const SCHEMA_VERSION = 1;

const leveled = {
  type: "object",
  additionalProperties: false,
  required: ["brief", "normal", "detailed"],
  properties: {
    brief: { type: "string", description: "One short sentence, or empty string to show nothing at this level" },
    normal: { type: "string", description: "What changed and why, 1-3 sentences" },
    detailed: { type: "string", description: "How it works, subtleties, links to other files" },
  },
};
const range = {
  path: { type: "string" },
  side: { type: "string", enum: ["left", "right"], description: "left = old version (deleted lines), right = new version" },
  start: { type: "integer" },
  end: { type: "integer" },
};
const anchor = { type: "object", additionalProperties: false, required: ["path", "side", "start", "end", "text"], properties: { ...range, text: leveled } };

/** JSON Schema of the agent's answer (Leveled values are objects there, tuples here). */
export const RAW_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "beforeAfter", "chapters", "extraAnchors", "files", "risks", "readingOrder"],
  properties: {
    summary: leveled,
    beforeAfter: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["aspect", "before", "after"], properties: { aspect: { type: "string" }, before: { type: "string" }, after: { type: "string" } } },
    },
    chapters: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "title", "kind", "text", "anchors"],
        properties: { id: { type: "string" }, title: { type: "string" }, kind: { type: "string", enum: [...CHAPTER_KINDS] }, text: leveled, anchors: { type: "array", items: anchor } },
      },
    },
    extraAnchors: { type: "array", items: anchor },
    files: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["path", "category", "text"], properties: { path: { type: "string" }, category: { type: "string", enum: [...FILE_CATEGORIES] }, text: leveled } },
    },
    risks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["text", "importance", "anchor"],
        properties: {
          text: { type: "string" },
          importance: { type: "string", enum: ["high", "medium", "low"] },
          anchor: { anyOf: [{ type: "object", additionalProperties: false, required: ["path", "side", "start", "end"], properties: range }, { type: "null" }] },
        },
      },
    },
    readingOrder: { type: "array", items: { type: "object", additionalProperties: false, required: ["path", "why"], properties: { path: { type: "string" }, why: { type: "string" } } } },
  },
} as const;
