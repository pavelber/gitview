// Everything about one pull request, from the GitHub API only (no local git needed):
// description, reviews, comments, checks, commits, changed files, and file contents for diffs.
import type { ChangeKind } from "../git/types";
import { EMPTY } from "../git/repo";
import type { DiffRequest, DiffSide } from "../workbench";
import {
  type GhRepo,
  type PullRequest,
  type GhReview,
  type GhReviewComment,
  type GhIssueComment,
  type GhCheckSummary,
  type GhCommit,
  type GhFile,
  getPull,
  listReviews,
  listReviewComments,
  listIssueComments,
  listPrCommits,
  listPrFiles,
  getChecks,
  mergeBase,
  fileAtCommit,
} from "../github/api";
import { setAnnotations, type Annotation } from "./annotations";

export interface PrFile {
  path: string;
  orig: string | null;
  status: GhFile["status"];
  kind: ChangeKind;
  blob: string; // blob of the new version: a "viewed" mark survives rebases while it is unchanged
  additions: number;
  deletions: number;
  patch?: string;
}

export interface PrData {
  key: string; // annotations key
  gh: GhRepo;
  pr: PullRequest;
  reviews: GhReview[];
  reviewComments: GhReviewComment[];
  issueComments: GhIssueComment[];
  checks: GhCheckSummary;
  base: string; // merge base (GitHub's "three-dot" diff)
  head: string;
  files: PrFile[];
  commits: GhCommit[];
}

export const prKey = (gh: GhRepo, n: number) => `${gh.host}/${gh.owner}/${gh.name}#${n}`;

function kindOf(status: GhFile["status"]): ChangeKind {
  switch (status) {
    case "added":
      return "added";
    case "removed":
      return "deleted";
    case "renamed":
    case "copied":
      return "renamed";
    default:
      return "modified";
  }
}

export const toPrFiles = (files: GhFile[]): PrFile[] =>
  files
    .map((f) => ({ path: f.filename, orig: f.previous_filename ?? null, status: f.status, kind: kindOf(f.status), blob: f.sha ?? "", additions: f.additions, deletions: f.deletions, patch: f.patch }))
    .sort((a, b) => a.path.localeCompare(b.path));

export async function loadPr(gh: GhRepo, n: number): Promise<PrData> {
  const pr = await getPull(gh, n);
  const [reviews, reviewComments, issueComments, checks, commits, files, base] = await Promise.all([
    listReviews(gh, n),
    listReviewComments(gh, n),
    listIssueComments(gh, n),
    getChecks(gh, pr.head.sha),
    listPrCommits(gh, n),
    listPrFiles(gh, n),
    mergeBase(gh, pr.base.sha, pr.head.sha).catch(() => pr.base.sha),
  ]);
  const data: PrData = { key: prKey(gh, n), gh, pr, reviews, reviewComments, issueComments, checks, base, head: pr.head.sha, files: toPrFiles(files), commits };
  setAnnotations(data.key, "github", threadsToAnnotations(reviewComments));
  return data;
}

/** Group review comments into threads (replies point at the first comment). */
export function threadsToAnnotations(comments: GhReviewComment[]): Annotation[] {
  const roots = new Map<number, Annotation>();
  const sorted = [...comments].sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const c of sorted) {
    const msg = { id: String(c.id), author: { login: c.user.login, avatarUrl: c.user.avatar_url }, createdAt: c.created_at, body: c.body, bodyHtml: c.body_html, url: c.html_url };
    const root = c.in_reply_to_id ? roots.get(c.in_reply_to_id) : undefined;
    if (root) {
      root.messages.push(msg);
      continue;
    }
    roots.set(c.id, {
      id: "gh:" + c.id,
      source: "github",
      kind: "comment",
      path: c.path,
      side: c.side === "LEFT" ? "left" : "right",
      line: c.line ?? c.original_line ?? 1,
      startLine: c.start_line ?? undefined,
      commit: c.commit_id,
      outdated: c.line == null,
      messages: [msg],
    });
  }
  return [...roots.values()];
}

/** Diff chain for PR files: `left` (default: merge base) vs `right` (default: PR head). */
export function diffChain(d: PrData, files: PrFile[], left = d.base, right = d.head): DiffRequest[] {
  const load = (side: DiffSide) => (side.rev === EMPTY ? Promise.resolve({ content: "", binary: false, exists: false }) : fileAtCommit(d.gh, side.rev, side.path));
  const full = left === d.base && right === d.head;
  return files.map((f) => ({
    title: f.path,
    left: { rev: f.kind === "added" ? EMPTY : left, path: f.orig ?? f.path, label: full ? `${d.pr.base.ref} (${left.slice(0, 8)})` : left.slice(0, 8) },
    right: { rev: f.kind === "deleted" ? EMPTY : right, path: f.path, label: full ? `#${d.pr.number} ${d.pr.head.ref} (${right.slice(0, 8)})` : right.slice(0, 8) },
    annotations: full ? d.key : undefined,
    load,
  }));
}

// ------------------------------------------------------------------ viewed files

const viewedKey = (d: PrData) => `pr.viewed:${d.key}`;
/** path -> blob that was viewed. A file counts as viewed only while its blob is unchanged. */
export function loadViewed(d: PrData): Record<string, string> {
  return JSON.parse(localStorage.getItem(viewedKey(d)) || "{}");
}
export function saveViewed(d: PrData, v: Record<string, string>) {
  localStorage.setItem(viewedKey(d), JSON.stringify(v));
}
