// Agent answer (RAW_SCHEMA shape) → Explanation. Distrusts the model: unknown files are dropped,
// anchors must fall inside a diff hunk on their side (else they are clamped or dropped), enums
// are checked, and every changed file gets an entry.
import type { PrData } from "../model";
import { numberPatch, type Hunk } from "./prompt";
import { CHAPTER_KINDS, FILE_CATEGORIES, type Anchor, type ChapterKind, type Detail, type Explanation, type FileCategory, type Leveled, type Range, type Side } from "./types";

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);

function lev(v: any): Leveled {
  const brief = str(v?.brief), normal = str(v?.normal), detailed = str(v?.detailed);
  const n = normal || detailed || brief;
  return [brief || null, n, detailed || n];
}

export function normalize(raw: any, d: PrData, meta: Omit<Explanation["meta"], "droppedAnchors">): Explanation {
  if (!raw || typeof raw !== "object") throw new Error("The answer is not a JSON object.");
  const hunks = new Map<string, Hunk[]>(d.files.map((f) => [f.path, f.patch ? numberPatch(f.patch).hunks : []]));
  let dropped = 0;

  const range = (a: any): Range | null => {
    const path = str(a?.path);
    const side: Side = a?.side === "left" ? "left" : "right";
    let start = Math.round(Number(a?.start)), end = Math.round(Number(a?.end ?? a?.start));
    const hs = hunks.get(path);
    if (!hs || !Number.isFinite(start)) return null;
    if (!Number.isFinite(end) || end < start) end = start;
    // Hunks with no lines on this side (e.g. the new side of a pure deletion) cannot hold an anchor.
    const h = hs.find((h) => h[side][1] >= h[side][0] && start <= h[side][1] && end >= h[side][0]);
    if (!h) return null;
    start = Math.max(start, h[side][0]);
    end = Math.min(end, h[side][1]);
    return { path, side, start, end };
  };
  const anchor = (a: any): Anchor | null => {
    const r = range(a);
    if (!r) {
      dropped++;
      return null;
    }
    return { ...r, text: lev(a.text) };
  };
  const anchors = (v: unknown) => arr(v).map(anchor).filter((a): a is Anchor => !!a);

  const ids = new Set<string>();
  const chapters = arr(raw.chapters)
    .map((c, i) => {
      let id = str(c?.id).replace(/[^\w-]/g, "") || `c${i + 1}`;
      while (ids.has(id)) id += "_";
      ids.add(id);
      return {
        id,
        title: str(c?.title) || `Part ${i + 1}`,
        kind: (CHAPTER_KINDS as readonly string[]).includes(c?.kind) ? (c.kind as ChapterKind) : "behavior",
        text: lev(c?.text),
        anchors: anchors(c?.anchors),
      };
    })
    .filter((c) => c.text[1] || c.anchors.length);

  const files: Explanation["files"] = {};
  for (const f of arr(raw.files)) {
    const path = str(f?.path);
    if (!hunks.has(path) || files[path]) continue;
    files[path] = { category: (FILE_CATEGORIES as readonly string[]).includes(f?.category) ? (f.category as FileCategory) : "logic", text: lev(f?.text) };
  }
  for (const f of d.files) files[f.path] ??= { category: /test|spec/i.test(f.path) ? "tests" : "logic", text: [null, "", ""] };

  const importance: Record<string, Detail> = { high: 0, medium: 1, low: 2 };
  const risks = arr(raw.risks)
    .map((r) => ({ text: str(r?.text), level: importance[r?.importance] ?? 1, anchor: r?.anchor ? range(r.anchor) ?? undefined : undefined }))
    .filter((r) => r.text);

  const known = new Set(d.files.map((f) => f.path));
  const readingOrder = arr(raw.readingOrder)
    .map((r) => ({ path: str(r?.path), why: str(r?.why) }))
    .filter((r, i, all) => known.has(r.path) && all.findIndex((x) => x.path === r.path) === i);

  const x: Explanation = {
    summary: lev(raw.summary),
    beforeAfter: arr(raw.beforeAfter)
      .map((r) => ({ aspect: str(r?.aspect), before: str(r?.before), after: str(r?.after) }))
      .filter((r) => r.aspect),
    chapters,
    extraAnchors: anchors(raw.extraAnchors),
    files,
    risks,
    readingOrder,
    meta: { ...meta, droppedAnchors: dropped },
  };
  if (!x.summary[1] && !chapters.length) throw new Error("The answer has no summary and no chapters.");
  return x;
}
