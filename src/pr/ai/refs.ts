// Places in the diff named by an answer: `src/a.ts:R12`, `src/a.ts:L3-L8`, `a.ts:12` or just `src/a.ts`.
import type { PrFile } from "../model";
import type { Side } from "./types";

export interface CodeRef {
  file: number; // index in the files of the pull request
  range?: { side: Side; start: number; end: number };
}

export function parseRef(code: string, files: Pick<PrFile, "path" | "orig">[]): CodeRef | null {
  const m = /^(.+?):([LR])?(\d+)(?:\s*[-–]\s*[LR]?(\d+))?$/.exec(code.trim());
  const path = (m ? m[1] : code).trim();
  const exact = files.findIndex((f) => f.path === path || f.orig === path);
  let file = exact;
  if (file < 0 && m) {
    // a short name is good enough when only one file has it
    const hits = files.flatMap((f, i) => (f.path.endsWith("/" + path) ? [i] : []));
    if (hits.length === 1) file = hits[0];
  }
  if (file < 0) return null;
  if (!m) return { file };
  const start = Math.max(1, Number(m[3]));
  return { file, range: { side: m[2] === "L" ? "left" : "right", start, end: Math.max(start, Number(m[4] ?? start)) } };
}
