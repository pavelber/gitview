// Annotations: anything attached to lines of a file in a diff — GitHub review threads today,
// local review drafts and AI explanations later. Diff viewers render every source the same way,
// so a new source (e.g. an AI reviewer) only has to call setAnnotations(key, "ai", [...]).
//
// Anchors use the same coordinates as GitHub review comments: a file path, a side
// (left = base version, right = head version) and a line range on that side. `hunkHash` lets
// a source re-anchor its notes when the PR is rebased and line numbers move.

export type AnnotationSource = "github" | "draft" | "ai";
export type AnnotationKind = "comment" | "summary" | "explanation" | "risk" | "question";

export interface AnnotationAuthor {
  login: string;
  avatarUrl?: string;
}

export interface AnnotationMessage {
  id: string;
  author: AnnotationAuthor;
  createdAt: string;
  body: string; // markdown source
  bodyHtml?: string; // rendered HTML when the source provides it (GitHub does)
  url?: string;
}

export interface Annotation {
  id: string;
  source: AnnotationSource;
  kind: AnnotationKind;
  path: string;
  side: "left" | "right";
  line: number; // last line of the range; the note is shown below it
  startLine?: number;
  commit?: string;
  hunkHash?: string;
  outdated?: boolean; // anchored to an older revision of the PR
  resolved?: boolean;
  messages: AnnotationMessage[]; // a thread: first message + replies
  /** explanations: text per detail level (brief, normal, detailed); null = hidden at that level */
  levels?: (string | null)[];
  /** explanations: the intent/chapter this range belongs to */
  chapter?: { n: number; title: string };
}

type Key = string; // e.g. "github.com/owner/repo#12"

const store = new Map<Key, Map<AnnotationSource, Annotation[]>>();
const listeners = new Set<() => void>();
let version = 0;

export function setAnnotations(key: Key, source: AnnotationSource, list: Annotation[]) {
  if (!store.has(key)) store.set(key, new Map());
  store.get(key)!.set(source, list);
  version++;
  listeners.forEach((l) => l());
}

export function getAnnotations(key: Key, path?: string): Annotation[] {
  const all = [...(store.get(key)?.values() ?? [])].flat();
  return path === undefined ? all : all.filter((a) => a.path === path);
}

export function subscribeAnnotations(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export const annotationsVersion = () => version;
