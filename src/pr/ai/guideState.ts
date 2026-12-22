// Where the user is in the review guide of each pull request. Kept outside the view: only the active
// editor tab is mounted, so the view forgets everything when the user looks at another tab.
import { useSyncExternalStore } from "react";
import { observable } from "../../util/observable";
import type { PrData } from "../model";
import { aiSettings, type StartMode } from "./settings";
import type { Anchor, Explanation } from "./types";

export interface GuidePlace {
  mode: StartMode;
  step: number; // Route
  file: number; // Files
  note: number; // note within the file
}
interface Entry extends GuidePlace {
  of: string; // the explanation it belongs to: a new one starts from the beginning
}
const places = observable<Record<string, Entry>>({});

export function placeOf(key: string, x: Explanation): GuidePlace {
  const p = places.get()[key];
  return p?.of === x.meta.generatedAt ? p : { mode: aiSettings().startMode, step: 0, file: 0, note: 0 };
}
export function goTo(key: string, x: Explanation, p: Partial<GuidePlace>) {
  places.set({ ...places.get(), [key]: { ...placeOf(key, x), ...p, of: x.meta.generatedAt } });
}
export function usePlace(key: string, x: Explanation): GuidePlace {
  useSyncExternalStore(places.subscribe, () => places.get()[key]);
  return placeOf(key, x);
}

export interface Note {
  id: string;
  a: Anchor;
  chapter?: number; // index of the chapter for notes on the route
}
export const routeOf = (x: Explanation): Note[] => x.chapters.flatMap((c, ci) => c.anchors.map((a, ai) => ({ id: `ai:${c.id}:${ai}`, a, chapter: ci })));

/** Notes of one file: removed code first, then by line. */
export const notesOf = (x: Explanation, path: string): Note[] =>
  [...routeOf(x), ...x.extraAnchors.map((a, i): Note => ({ id: `ai:extra:${i}`, a }))]
    .filter((n) => n.a.path === path)
    .sort((p, q) => (p.a.side === q.a.side ? p.a.start - q.a.start : p.a.side === "left" ? -1 : 1));

/** The note being discussed and the file to show. */
export function currentOf(d: PrData, x: Explanation, p: GuidePlace): { note: Note | null; file: number } {
  if (p.mode === "route") {
    const note = routeOf(x)[p.step] ?? null;
    return { note, file: note ? Math.max(0, d.files.findIndex((f) => f.path === note.a.path)) : 0 };
  }
  const file = Math.max(0, Math.min(p.file, d.files.length - 1));
  return { note: p.mode === "files" ? notesOf(x, d.files[file]?.path ?? "")[p.note] ?? null : null, file };
}
